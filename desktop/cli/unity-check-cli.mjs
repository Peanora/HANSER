import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';

const helper = '.hanser-tmp/unity-check.cjs';
const unavailable = 'Unity diagnostics unavailable. Report this to the host. Never start Unity or the runner yourself.';
const reject = error => ({ok:false, diagnosticOnly:true, error});

// Only the disposable workspace gets this caller. Its argv, files and output
// are untrusted. Never put the private endpoint in prompts or CLI arguments.
function clientSource(endpoint, token) {
  return [
    'const socket = require("node:net").connect('+JSON.stringify(endpoint)+');',
    'const args = ['+JSON.stringify(token)+', ...process.argv.slice(2)];',
    'let output = "";',
    'process.exitCode = 1;',
    'socket.setEncoding("utf8");',
    'socket.on("connect", () => socket.write(JSON.stringify(args)+"\\n"));',
    'socket.on("data", part => { output += part; });',
    'socket.on("error", () => socket.destroy());',
    'socket.on("close", () => {',
    '  let reply = null;',
    '  try { reply = JSON.parse(output); } catch {}',
    '  if (!reply?.diagnosticOnly) reply = {ok:false, diagnosticOnly:true, error:"Host unavailable"};',
    '  if (reply.ok === true && !reply.skipped) process.exitCode = 0;',
    '  console.log(JSON.stringify(reply));',
    '});',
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

function connectionHandler(session, bridge, token) {
  return socket => {
    const ac = new AbortController();
    session.sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      session.sockets.delete(socket);
      ac.abort();
    });
    socket.setTimeout(5000, () => socket.destroy());
    socket.setEncoding('utf8');
    let input = '';
    const reply = result => {
      if (!socket.destroyed) socket.end(JSON.stringify(result));
    };
    function receive(part) {
      input += part;
      if (input.length > 1024) return socket.destroy();
      if (!input.includes('\n')) return;
      socket.off('data',receive);
      const args = parseRequest(input,token,bridge.compileOnly);
      if (!args) return reply(reject('Invalid diagnostic. Use compile or one named test.'));
      if (session.pending) return reply(reject('A diagnostic is already running.'));
      socket.setTimeout(0);
      session.pending = Promise.resolve()
        .then(() => bridge.invoke(args,{signal:ac.signal}))
        .then(result => reply(summary(result)))
        .catch(() => reply(reject('Host rejected the diagnostic. Check the assigned write scope.')))
        .finally(() => { session.pending = null; });
    }
    socket.on('data',receive);
  };
}

function usage(compileOnly) {
  return [
    'Unity host diagnostics only. Never start Unity or the full runner yourself.',
    'For changed C# run node '+helper+' compile.',
    compileOnly ? '' : 'For a focused repair with a known failing case, use node '+helper+
      ' test EditMode Namespace.Class.Method (or PlayMode). Fix reported failures locally. Do not run unrelated tests.',
    'If blocked, unavailable or skipped, report it as unverified. The host checks the integrated commit.',
  ].filter(Boolean).join(' ');
}

// Scope the socket and the in-flight diagnostic to exactly one worker turn.
// No network listener, provider credentials, environment overrides or shell.
export async function withUnityCheckCli(cwd, bridge, signal, invoke) {
  const endpoint = process.platform === 'win32'
    ? '\\\\.\\pipe\\hanser-unity-'+randomUUID()
    : path.join(cwd,'.hanser-tmp','unity.sock');
  const token = randomUUID();
  const session = {sockets:new Set(), pending:null};
  const server = createServer(connectionHandler(session,bridge,token));
  server.maxConnections = 4;
  function stop() {
    server.close();
    for (const socket of session.sockets) socket.destroy();
  }
  let instructions = unavailable;
  try {
    signal?.throwIfAborted();
    signal?.addEventListener('abort',stop,{once:true});
    try {
      server.listen(endpoint);
      await once(server,'listening',{signal});
      await writeFile(path.join(cwd,helper),clientSource(endpoint,token),{flag:'wx',mode:0o600});
      instructions = usage(bridge.compileOnly);
    } catch {
      // A CLI whose isolation policy blocks local IPC must still be able to edit.
      signal?.throwIfAborted();
      stop();
    }
    return await invoke(instructions);
  } finally {
    signal?.removeEventListener('abort',stop);
    stop();
    await session.pending;
  }
}
