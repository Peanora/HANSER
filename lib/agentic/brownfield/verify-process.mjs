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

const VERIFY_ENV_ALLOWLIST = new Set([
  'PATH', 'PATHEXT', 'COMSPEC', 'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE',
  'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH',
  'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432',
  'PROGRAMDATA', 'COMMONPROGRAMFILES', 'COMMONPROGRAMFILES(X86)', 'COMMONPROGRAMW6432',
  'OS', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER',
  'COMPUTERNAME', 'USERNAME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'TERM', 'CI', 'NO_COLOR', 'FORCE_COLOR', 'TZ', 'DISPLAY',
  'XDG_RUNTIME_DIR', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME',
  'NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'GIT_EXEC_PATH', 'UE_EDITOR_PATH', 'BLENDER_PATH', 'UNITY_PATH', 'UNITY_EDITOR_PATH',
  'UNITY_HUB_PATH', 'GODOT_PATH', 'GODOT4_PATH', 'DOTNET_ROOT', 'DOTNET_CLI_HOME',
  'DOTNET_SKIP_FIRST_TIME_EXPERIENCE', 'DOTNET_NOLOGO', 'NUGET_PACKAGES',
  'NUGET_HTTP_CACHE_PATH', 'MSBUILDDISABLENODEREUSE', 'PYTHONHOME', 'PYTHONPATH',
  'PYTHONIOENCODING', 'PYTHONUTF8', 'VIRTUAL_ENV', 'CONDA_PREFIX', 'UV_CACHE_DIR',
  'PIP_CACHE_DIR', 'CARGO_HOME', 'RUSTUP_HOME', 'GOPATH', 'GOCACHE', 'GOROOT',
  'JAVA_HOME', 'MAVEN_HOME', 'M2_HOME', 'GRADLE_USER_HOME', 'PLAYWRIGHT_BROWSERS_PATH',
  'EXECUTION_SANDBOX_EXE', 'ELECTRON_RUN_AS_NODE',
]);

const VERIFY_ENV_SENSITIVE_RE = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE|AUTH|BEARER|PRIVATE|SESSION|SIGNING)/iu;
const VERIFY_ENV_STRIPPED_UNITY_RE = /^(?:HANSER|TASKFLOW)_UNITY_(?:TEST_(FILTER|PLATFORM)|ISOLATED_PROJECT)$/iu;

function isAllowedVerifyEnvKey(key) {
  if (!key || VERIFY_ENV_SENSITIVE_RE.test(key) || VERIFY_ENV_STRIPPED_UNITY_RE.test(key)) return false;
  const upper = key.toUpperCase();
  if (VERIFY_ENV_ALLOWLIST.has(upper)) return true;
  return /^(?:HANSER|TASKFLOW)_UNITY_/iu.test(key);
}

export function buildVerifyChildEnv(sourceEnv = process.env) {
  const env = {};
  for (const [key, value] of Object.entries(sourceEnv || {})) {
    if (typeof value === 'string' && isAllowedVerifyEnvKey(key)) {
      env[key] = value;
    }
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
    process.kill(-pid, 'SIGKILL');
  } catch { /* process already exited */ }
}

// execFile drops the detached option. On POSIX the verifier must lead its
// own process group so abort and timeout also reach children with closed stdio.
function execPosixVerify(exe, args, { cwd, env, shell, timeout, maxBuffer }) {
  const child = spawn(exe, args, { cwd, env, shell, detached: true });
  const execution = new Promise((resolve, reject) => {
    const output = { stdout: '', stderr: '' };
    let failure;
    const stop = (code) => {
      if (failure) return;
      failure = Object.assign(new Error(code), { code });
      killVerifyProcessTree(child.pid);
    };
    const timer = timeout ? setTimeout(() => stop('ETIMEDOUT'), timeout) : null;
    for (const key of ['stdout', 'stderr']) {
      let bytes = 0;
      child[key].setEncoding('utf8').on('data', chunk => {
        bytes += Buffer.byteLength(chunk);
        if (bytes > maxBuffer) stop('ERR_CHILD_PROCESS_STDIO_MAXBUFFER');
        else output[key] += chunk;
      });
    }
    child.once('error', error => { failure = error; });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (!failure && code === 0) return resolve(output);
      const error = failure || Object.assign(new Error('Verification failed'), { code, signal });
      reject(Object.assign(error, output));
    });
  });
  return Object.assign(execution, { child });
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
  if (process.platform === 'win32' && (signal?.aborted || failure.timedOut)) killVerifyProcessTree(childPid);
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
    signal?.throwIfAborted();
    const execute = process.platform === 'win32' ? execFileAsync : execPosixVerify;
    const execution = execute(exe, parsed.args, {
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
