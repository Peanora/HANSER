import { randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { runProcess } from './managed-process.mjs';
import { editorEnvironment, editorForProject } from './unity-candidate.mjs';
import { probePatterns } from './unity-probe-filter.mjs';

// The mailbox lives next to the host's disposable checkout, never in the Worker copy.
// A unique id binds each result to one request across editor domain reloads.
async function readReply(file) {
  const entry = await lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!entry) return null;
  if (!entry.isFile() || entry.size > 16 * 1024 * 1024) throw Error('Invalid Unity probe reply');
  return readFile(file, 'utf8');
}

async function install(project) {
  const target = path.join(project,'Assets','HanserProbe_' + randomUUID().replaceAll('-',''));
  await mkdir(target);
  await copyFile(new URL('./templates/HanserProbe.cs',import.meta.url),path.join(target,'HanserProbe.cs'));
  await writeFile(path.join(target,'HanserProbe.asmdef'),JSON.stringify({
    name:'Hanser.Diagnostics.Editor', includePlatforms:['Editor'], autoReferenced:false,
    references:['UnityEditor.TestRunner','UnityEngine.TestRunner'],
  }),{flag:'wx'});
}

export async function startProbeEditor({project,dir,parseResult}) {
  const {exe} = await editorForProject(project);
  await install(project);
  const log = path.join(dir,'probe.log');
  const controller = new AbortController();
  let ended = false;
  const env = {...editorEnvironment(project), HANSER_PROBE_CHANNEL:dir};
  const child = runProcess(exe,['-batchmode','-projectPath',project,'-logFile',log],
    {cwd:dir,env,signal:controller.signal,timeoutMs:Infinity})
    .catch(error=>({error,terminationConfirmed:true})).finally(()=>{ ended = true; });

  async function wait(name, signal) {
    for (;;) {
      signal.throwIfAborted();
      if (ended) throw Error('Unity probe editor stopped');
      const reply = await readReply(path.join(dir,name));
      if (reply) return reply;
      await sleep(100,undefined,{signal});
    }
  }
  async function readTestResult(id) {
    const xml = await readReply(path.join(dir,id+'.xml'));
    const result = parseResult({terminationConfirmed:true,exitCode:0,stdout:'',stderr:''},xml || '','');
    if ((!result.ok && !result.cleanTestFailure && !result.noMatches) ||
        (result.ok && result.passedCases.length !== result.total)) throw Error('Incomplete Unity hot result');
    return result;
  }
  async function run({action,timeoutMs,testFilter,signal}) {
    const deadline = AbortSignal.timeout(timeoutMs);
    const active = signal ? AbortSignal.any([signal,deadline]) : deadline;
    try {
      await wait('ready',active);
      const id = randomUUID().replaceAll('-','');
      const temp = path.join(dir,id+'.request');
      const groups = action === 'refresh' ? '-' : probePatterns(testFilter).join(';');
      await writeFile(temp,[id,action,groups].join('\n'),{flag:'wx'});
      await rename(temp,path.join(dir,'request'));
      const state = await wait(id+'.done',active);
      if (state === 'compile-error') {
        const text = await readReply(log).catch(()=>null);
        const errors = text?.split('\n').filter(line=>/error CS\d+/u.test(line)).slice(-8) || [];
        return {ok:false,compileError:true,failures:errors.length ? errors : ['Unity script compilation failed']};
      }
      if (action === 'refresh' && state === 'refreshed') return {ok:true};
      if (state !== 'complete') throw Error('Unity hot test unavailable');
      return await readTestResult(id);
    } catch (error) {
      active.throwIfAborted();
      throw error;
    }
  }
  async function dispose() {
    if (!ended) {
      await writeFile(path.join(dir,'stop'),'stop',{flag:'wx'}).catch(()=>{ /* force on timeout */ });
      const timer = setTimeout(()=>controller.abort(),15000);
      try { await child; } finally { clearTimeout(timer); }
    }
    if (!(await child).terminationConfirmed) throw Error('Unity probe termination unconfirmed');
  }
  return {run,dispose};
}
