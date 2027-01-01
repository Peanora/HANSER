import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { detectLocalBlender } from '../../runtime/blender-asset-pipeline.mjs';
import { verifyBindings as compatibleBindings } from '../../runtime/project-compat.mjs';
import { installedPython } from '../../runtime/python-installation.mjs';
import { detectLocalUnreal } from '../../runtime/unreal-discovery.mjs';
import { inspectUnityFailure, unityDiagnostics, unityReportCases, unityTimeoutDiagnostics } from '../workflow/unity-diagnostics.mjs';
import { clippedFailure } from '../workflow/unity-failure-context.mjs';

const execFileAsync = promisify(execFile);

function classifyVerifyExecError(error) {
  const timedOut = Boolean(error?.killed || error?.signal === 'SIGTERM' || error?.code === 'ETIMEDOUT');
  const rawCode = error?.code;
  const exitCode = Number.isInteger(rawCode) ? rawCode : 1;
  let errorCode = null;
  if (timedOut) {
    errorCode = 'ETIMEDOUT';
  } else if (typeof rawCode === 'string' && rawCode) {
    errorCode = rawCode;
  } else if (error?.signal) {
    errorCode = `SIGNAL_${error.signal}`;
  }
  return { timedOut, exitCode, errorCode };
}

function buildVerifyChildEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(?:HANSER|TASKFLOW)_UNITY_(?:TEST_(FILTER|PLATFORM)|ISOLATED_PROJECT)$/iu.test(key)) delete env[key];
  }
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
  if (!env.UE_EDITOR_PATH) {
    const ue = detectLocalUnreal(env);
    if (ue.found && ue.editorCmdExe) env.UE_EDITOR_PATH = ue.editorCmdExe;
  }
  if (!env.BLENDER_PATH) {
    const blender = detectLocalBlender(env);
    if (blender.found && blender.path) env.BLENDER_PATH = blender.path;
  }
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_TEST_NAME_PATTERN;
  return env;
}

async function resolveVerifyExecutable(executable) {
  if (!/^python3?(?:\.exe)?$/iu.test(executable)) return executable;
  return (await installedPython().catch(() => null)) || executable;
}

function failureOutput(value, limit) {
  const text = String(value ?? '');
  return clippedFailure(text,limit);
}

function killVerifyProcessTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    const killer = spawn(taskkill, ['/PID', String(pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => { /* ignore fallback kill error */ });
    return;
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch { /* process already exited */ }
}

function attachVerifyAbortKiller(child, signal) {
  if (!signal || !child?.pid) return () => {};
  const onAbort = () => killVerifyProcessTree(child.pid);
  if (signal.aborted) {
    onAbort();
    return () => {};
  }
  signal.addEventListener('abort', onAbort, { once: true });
  return () => signal.removeEventListener('abort', onAbort);
}

async function collectEngineFailure(isUnityRunner, failure, error, cwd, childPid, startedAt, signal) {
  // spawnSync in the repository wrapper may time out while Node itself exits 1.
  const timedOut = failure.timedOut || (isUnityRunner && /spawnSync[^\r\n]*Unity(?:\.exe)?\s+ETIMEDOUT\b/iu.test(error.stderr));
  const errorCode = timedOut ? 'ETIMEDOUT' : failure.errorCode;
  const tail = isUnityRunner && timedOut ? await unityTimeoutDiagnostics(cwd,childPid,startedAt,signal) : '';
  const diagnostics = isUnityRunner ? [tail, await unityDiagnostics(childPid, startedAt, undefined, signal, cwd)].filter(Boolean).join('\n') : '';
  return {timedOut,errorCode,tail,diagnostics};
}

async function buildVerifyFailurePayload({ parsed, cwd, resolvedCommand, startedAt, childPid, error, signal }) {
  const failure = classifyVerifyExecError(error);
  const { exitCode } = failure;
  if (signal?.aborted || failure.timedOut) killVerifyProcessTree(childPid);
  signal?.throwIfAborted();
  const isUnityRunner = parsed.args.some(arg => /(?:^|[\\/])run-unity-tests\.mjs$/iu.test(arg));
  const {timedOut,errorCode,tail,diagnostics}=await collectEngineFailure(isUnityRunner,failure,error,cwd,childPid,startedAt,signal);
  return {
    ...(isUnityRunner && await inspectUnityFailure(childPid,startedAt,cwd,error,signal)
      .catch(()=>({cleanTestFailure:false,skipSaveReason:'unreadable_test_report'}))),
    ...(diagnostics ? { diagnostics } : {}),
    ok: false,
    exitCode,
    command: parsed.command,
    resolvedCommand,
    durationMs: Date.now() - startedAt,
    stdout: failureOutput(error?.stdout, 12_000),
    stderr: failureOutput([error?.stderr ?? error?.message ?? 'test command failed',tail].filter(Boolean).join('\n'), 4000),
    errorCode,
    timedOut,
    actualExecuted: true,
  };
}

export async function execParsedVerifyCommand(parsed, cwd, timeoutMs, signal, bindings = {}) {
  const startedAt = Date.now();
  const exe = await resolveVerifyExecutable(parsed.executable);
  const resolvedCommand = `${exe} ${parsed.args.join(' ')}`.trim();
  let child;
  let detachAbort = () => {};
  try {
    const execution = execFileAsync(exe, parsed.args, {
      cwd,
      signal,
      env: { ...buildVerifyChildEnv(), ...compatibleBindings(bindings) },
      encoding: 'utf8',
      windowsHide: true,
      shell: parsed.useShell,
      timeout: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 0,
      maxBuffer: 8 * 1024 * 1024,
    });
    child = execution.child;
    detachAbort = attachVerifyAbortKiller(child, signal);
    const { stdout, stderr } = await execution;
    detachAbort();
    const unityPassedCases = parsed.command === 'node scripts/run-unity-tests.mjs' &&
      completeUnitySuites(stdout) && !/error CS\d+|Compilation failed|- FAIL /iu.test(stdout+'\n'+stderr) &&
      await unityReportCases(child.pid,startedAt,cwd,signal,stdout).catch(()=>null);
    signal?.throwIfAborted();
    return {
      ok: true,
      exitCode: 0,
      command: parsed.command,
      resolvedCommand,
      ...(unityPassedCases && {fullUnity:true,unityPassedCases}),
      durationMs: Date.now() - startedAt,
      stdout: String(stdout ?? '').slice(0, 12_000),
      stderr: String(stderr ?? '').slice(0, 4000),
      errorCode: null,
      timedOut: false,
      actualExecuted: true,
    };
  } catch (error) {
    detachAbort();
    return buildVerifyFailurePayload({
      parsed, cwd, resolvedCommand, startedAt, childPid: child?.pid, error, signal,
    });
  }
}

function completeUnitySuites(stdout) {
  const lines = stdout.split(/\r?\n/u).filter(line=>/^\[unity-tests\] (EditMode|PlayMode)\b/u.test(line));
  return lines.length === 2 && ['EditMode','PlayMode'].every(name=>lines.some(line=>{
    const match = /^\[unity-tests\] (\w+) total=([1-9]\d*) passed=(\d+) failed=0 skipped=0\s*$/u.exec(line);
    return match && match[1] === name && match[2] === match[3];
  }));
}
