import path from 'node:path';
import {access} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';

const fallback = () => ({mode:'batchmode_fallback',warm:false});

// The bridge owns its editor. Never delete another editor's lock or kill an unverified PID.
async function awaitUnlock(projectPath) {
  const lock = path.join(projectPath,'Temp','UnityLockfile');
  for (let attempt=0; attempt<50; attempt++) {
    try { await access(lock); }
    catch (error) { if (error.code==='ENOENT') return; throw error; }
    await sleep(100);
  }
  throw Error('UnityLockfile still held after shutdown');
}

/** @param {{projectPath:string,unityEditorPath?:string,bridgePort?:number,idleTimeoutMs?:number,bridgeEnabled?:boolean,execCommand?:Function,fetchImpl?:Function, ownedBridge?:any}} options */
export function createUnityHotRunner({projectPath,unityEditorPath,bridgePort=8787,idleTimeoutMs=60000,
  bridgeEnabled=false,execCommand,ownedBridge,fetchImpl=globalThis.fetch}) {
  const base = 'http://127.0.0.1:'+Number(bridgePort);
  let active=Boolean(ownedBridge), timer, closing;
  async function request(endpoint,timeoutMs,body=undefined) {
    const response = await fetchImpl(base+endpoint,{method:body?'POST':'GET',redirect:'error',
      signal:AbortSignal.timeout(timeoutMs),headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    if (!response.ok) throw Error('Unity bridge '+endpoint+' failed');
    return response;
  }
  function idle() {
    clearTimeout(timer);
    timer=setTimeout(()=>dispose().catch(()=>{ /* release retries failed shutdown */ }),idleTimeoutMs);
    timer.unref();
  }
  async function shutdown() {
    if (ownedBridge) await ownedBridge.dispose();
    else {
      await request('/shutdown',5000,{projectPath});
      await awaitUnlock(projectPath);
    }
    active=false;
  }
  async function dispose() {
    clearTimeout(timer);
    if (!active) return;
    closing ??= shutdown().finally(()=>{closing=undefined;});
    return closing;
  }
  async function ensureWarm() {
    if (closing) await closing;
    if (ownedBridge) {
      if (!active) return fallback();
      idle();
      return {mode:'bridge',warm:true};
    }
    if (!bridgeEnabled) return fallback();
    try {
      const response = await request('/health',2000);
      const info = response.json ? await response.json() : {};
      if (!info.projectPath || path.resolve(info.projectPath)!==path.resolve(projectPath)) {
        active=false;
        clearTimeout(timer);
        return fallback();
      }
      if (info.ok===false || info.warm===false) return fallback();
      active=true;
      idle();
      return {mode:'bridge',warm:true};
    } catch {
      await dispose();
      return fallback();
    }
  }
  async function runIncremental({action,timeoutMs=480000,testFilter=undefined,signal=undefined}) {
    if (!/^(?:refresh|editmode|playmode)$/iu.test(action)) throw Error('Invalid Unity bridge action');
    if ((await ensureWarm()).warm) {
      clearTimeout(timer);
      try {
        const result = ownedBridge
          ? await ownedBridge.run({action,timeoutMs,testFilter,signal})
          : await (await request('/run',timeoutMs,{action,projectPath,timeoutMs,testFilter})).json();
        if (result.ok===false && !result.cleanTestFailure) await dispose();
        else idle();
        return {...result,mode:'bridge'};
      } catch (error) {
        await dispose();
        if (ownedBridge || signal?.aborted) throw error;
      }
    }
    await dispose();
    if (!execCommand) return fallback();
    const result = await execCommand({action,timeoutMs,testFilter,projectPath,unityEditorPath});
    return {...result,...fallback()};
  }
  return {ensureWarm,runIncremental,dispose,get retired(){ return Boolean(ownedBridge && (!active || closing)); }};
}
