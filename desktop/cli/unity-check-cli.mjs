import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

const helper = '.hanser-tmp/unity-check.cjs';
const mailbox = 'unity-check';
const pollMs = 200;
const maxRequests = 200;
const unavailable = 'Unity diagnostics unavailable. Report this to the host. Never start Unity or the runner yourself.';
const reject = error => ({ok:false, diagnosticOnly:true, error});

// Only the disposable workspace gets this caller. Its argv, files and output
// are untrusted. Requests travel as files because CLI sandboxes (agy on macOS
// and Windows) refuse local sockets but always allow workspace writes.
function clientSource(token) {
  return [
    'const fs = require("node:fs"), path = require("node:path");',
    'const dir = path.join(__dirname,'+JSON.stringify(mailbox)+');',
    'const base = path.join(dir,require("node:crypto").randomUUID());',
    'const read = file => { try { return fs.readFileSync(file,"utf8"); } catch { return null; } };',
    'const open = () => read(path.join(dir,"ready")) === '+JSON.stringify(token)+';',
    'function finish(output) {',
    '  let reply = null;',
    '  try { reply = JSON.parse(output); } catch {}',
    '  if (!reply?.diagnosticOnly) reply = {ok:false, diagnosticOnly:true, error:"Host unavailable"};',
    '  process.exitCode = reply.ok === true && !reply.skipped ? 0 : 1;',
    '  console.log(JSON.stringify(reply));',
    '}',
    'let beat = Date.now();',
    'function wait() {',
    '  const output = read(base+".reply");',
    '  if (output !== null || !open()) return finish(output);',
    '  if (Date.now()-beat > 2000) {',
    '    beat = Date.now();',
    '    try { fs.utimesSync(base+".request",new Date(),new Date()); } catch {}',
    '  }',
    '  setTimeout(wait,'+pollMs+');',
    '}',
    'try {',
    '  if (!open()) throw Error("closed");',
    '  fs.writeFileSync(base+".tmp",JSON.stringify(['+JSON.stringify(token)+', ...process.argv.slice(2)])+"\\n",{flag:"wx"});',
    '  fs.renameSync(base+".tmp",base+".request");',
    '  wait();',
    '} catch { finish(null); }',
  ].join('\n');
}

// Deliberately narrower than the runner syntax. A worker may choose a named
// class or method, never a wildcard, command, working directory or log file.
function parseRequest(line, token, compileOnly) {
  let request;
  try { request = JSON.parse(line); } catch { return null; }
  if (!Array.isArray(request) || request[0] !== token) return null;
  const [,mode,testPlatform,testFilter] = request;
  if (mode === 'compile' && request.length === 2) return {mode};
  if (compileOnly || mode !== 'test' || request.length !== 4) return null;
  if (!['EditMode','PlayMode'].includes(testPlatform) || typeof testFilter !== 'string'
    || testFilter.length > 200 || !/^[A-Za-z_]\w*(?:[.+][A-Za-z_]\w*)*$/u.test(testFilter)) return null;
  return {mode,testPlatform,testFilter};
}

function summary(result) {
  const {mode,platform,skipped,reason,errorCount,passed,failed,total,durationMs,timedOut,noMatches} = result;
  const ok = result.ok === true && !skipped && !timedOut && !noMatches;
  const text = result.errorsText || result.failures?.slice(0,5).join('\n') || result.error || '';
  const detail = text.slice(0,5000)
    .replace(/(?:[A-Z]:[\\/]|\/(?:home|Users|var|tmp)\/)[^\n]*?[\\/]Assets[\\/]/giu,'Assets/')
    .replace(/(?:[A-Z]:[\\/]|\/(?:home|Users|var|tmp)\/)\S+/giu,'<host>')
    .replace(/(?:authorization|api[_-]?key|password|secret|token)\s*[:=]\s*[^\n]+/giu,'<redacted>');
  return {ok,diagnosticOnly:true,mode,platform,skipped,reason,errorCount,passed,failed,total,durationMs,timedOut,noMatches,detail};
}

const requestName = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.request$/u;

// The worker owns this directory's contents, so never follow a link it planted.
function readRequest(file) {
  const fd = openSync(file,constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  try {
    const info = fstatSync(fd);
    return info.isFile() && info.size <= 1024 ? readFileSync(fd,'utf8') : null;
  } finally { closeSync(fd); }
}

function openMailbox(dir, bridge, token, staleMs) {
  mkdirSync(dir,{mode:0o700});
  const identity = lstatSync(dir,{bigint:true});
  const seen = new Set();
  let active = null, pending = null, timer = null;
  const intact = () => {
    const now = lstatSync(dir,{bigint:true,throwIfNoEntry:false});
    return Boolean(now?.isDirectory() && now.ino === identity.ino && now.dev === identity.dev);
  };
  function reply(id, result) {
    if (!intact()) return;
    const file = path.join(dir,id+'.reply');
    try {
      writeFileSync(file+'.tmp',JSON.stringify(result),{flag:'wx',mode:0o600});
      renameSync(file+'.tmp',file);
    } catch { /* A broken mailbox only costs the worker its diagnostic. */ }
  }
  function receive(id) {
    let line = null;
    try { line = readRequest(path.join(dir,id+'.request')); } catch { /* treated as invalid */ }
    const args = line === null ? null : parseRequest(line,token,bridge.compileOnly);
    if (!args) return reply(id,reject('Invalid diagnostic. Use compile or one named test.'));
    if (pending) return reply(id,reject('A diagnostic is already running.'));
    const ac = new AbortController();
    active = {id,ac};
    pending = Promise.resolve()
      .then(() => bridge.invoke(args,{signal:ac.signal}))
      .then(result => reply(id,summary(result)))
      .catch(() => reply(id,reject('Host rejected the diagnostic. Check the assigned write scope.')))
      .finally(() => { active = null; pending = null; });
  }
  // A caller that stopped touching its request was killed. Free the host.
  function dropStale() {
    if (!active) return;
    const info = lstatSync(path.join(dir,active.id+'.request'),{throwIfNoEntry:false});
    if (!info || Date.now()-info.mtimeMs > staleMs) active.ac.abort();
  }
  function poll() {
    try {
      if (!intact()) return;
      dropStale();
      for (const name of readdirSync(dir)) {
        const id = requestName.exec(name)?.[1];
        if (!id || seen.has(id) || seen.size >= maxRequests) continue;
        seen.add(id);
        receive(id);
      }
    } catch { /* The worker may be rewriting the directory. Retry next tick. */ }
  }
  writeFileSync(path.join(dir,'ready'),token,{flag:'wx',mode:0o600});
  timer = setInterval(poll,pollMs);
  return {
    stop() {
      clearInterval(timer);
      active?.ac.abort();
      try { if (intact()) rmSync(path.join(dir,'ready'),{force:true}); } catch { /* workspace is disposable */ }
    },
    drained: () => pending,
  };
}

function usage(compileOnly) {
  return [
    'Unity host diagnostics only. Never start Unity or the full runner yourself.',
    'For changed C# run node '+helper+' compile.',
    compileOnly ? '' : 'For a focused repair with a known failing case, use node '+helper+
      ' test EditMode Namespace.Class.Method (or PlayMode). Fix reported failures locally. Do not run unrelated tests.',
    compileOnly ? '' : 'If you add or change a test, run that named test once before finishing. If it only fails because another card is not integrated yet, report it as unverified.',
    'Run it inside the sandbox and wait for its JSON reply. Never request permission to run a command outside the sandbox.',
    'If blocked, unavailable or skipped, report it as unverified. The host checks the integrated commit.',
  ].filter(Boolean).join(' ');
}

// Scope the mailbox and the in-flight diagnostic to exactly one worker turn.
// No listener, provider credentials, environment overrides or shell.
export async function withUnityCheckCli(cwd, bridge, signal, invoke, {staleMs = 30000} = {}) {
  const token = randomUUID();
  let session = null;
  const stop = () => session?.stop();
  let instructions = unavailable;
  try {
    signal?.throwIfAborted();
    signal?.addEventListener('abort',stop,{once:true});
    try {
      session = openMailbox(path.join(cwd,'.hanser-tmp',mailbox),bridge,token,staleMs);
      await writeFile(path.join(cwd,helper),clientSource(token),{flag:'wx',mode:0o600});
      instructions = usage(bridge.compileOnly);
    } catch {
      // Without a writable temp directory the CLI must still be able to edit.
      stop();
    }
    signal?.throwIfAborted();
    return await invoke(instructions);
  } finally {
    signal?.removeEventListener('abort',stop);
    stop();
    await session?.drained();
  }
}
