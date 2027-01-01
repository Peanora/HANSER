import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { resolveInsideWorktree } from '../../runtime/git-worktree.mjs';
import { fastCheckUnityCSharp } from '../../runtime/unity-fast-compile.mjs';
import { applyWorktreeWriteFile, isPathAllowed } from './files.mjs';
import { recordCodingPrompt } from './messages.mjs';
import { traceCompileSkip } from './unity-precheck.mjs';

const NATIVE_WORKER_PROMPT = [
  'Work on this assigned card in the isolated snapshot. Inspect only relevant files, edit source and tests directly, preserve existing assertions and unrelated work.',
  'Do not ask for confirmation. Do not start Unity, build a player, or run the full suite. The host verifies the integrated commit.',
  'Use a focused local check if available. Limit output to failures and relevant lines. Report changes and any unverified behavior briefly.',
].join(' ');

const NATIVE_BROWNFIELD_SYSTEM_PROMPT = [
  'Inspect this existing project and implement the incremental requirements directly in the current workspace.',
  'Preserve unrelated code and existing tests. HANSER verifies imported UTF-8 source changes in a separate Git worktree.',
  'Execution rules: this is a non-interactive automated coding turn — NEVER stop to ask clarifying questions or wait for confirmation.',
  'Keep implementations concise, clean, and directly scoped to the specification: avoid bloated boilerplate, redundant wrapper classes, and lengthy comments.',
  'Edit source and tests directly. In Unity use only the host-provided focused diagnostics if available. Never launch the Editor or full suite yourself. For other stacks use the existing verification script. Do not create project clones or leave compiled binaries in source directories.',
].join(' ');

async function invokeNativeBrownfieldAttempt({ llm, request, repoPath, worktreePath, allowedWritePaths, exactWrites, allowBinaryAssets = false, repairCard, taskId, owner, sessionScope, signal, tracer, receipts, attempt }) {
  const response = await llm.chat({
    role: 'coding',
    purpose: attempt === 1 ? 'brownfield_native_coding' : `brownfield_native_coding_retry_${attempt}`,
    messages: request,
    signal,
    nativeTask: {
      workspace: worktreePath, repoPath,
      writePaths: allowedWritePaths,
      allowBinaryAssets,
      taskId, owner, repairCard, sessionScope:sessionScope || null, reuseSession:llm.reuseSession===true,
      canWrite: file => isPathAllowed(file, allowedWritePaths, exactWrites),
      onActivity: ({ commands, files, type, phase, lastActivityAt, lastFileActivityAt }) => {
        if (type === 'contextCheckpoint') {
          tracer?.log('coding', 'info', 'native_context_checkpoint', '原生 Agent 上下文达到轮换阈值，正在收尾');
          return;
        }
        if (type === 'heartbeat') {
          const label = phase === 'tool' ? '工具执行中' : phase === 'file' ? '文件活动中' : '模型推理中';
          tracer?.log('coding', 'info', 'native_heartbeat',
            `原生 Agent 心跳：${label}，已执行 ${commands} 条命令，涉及 ${files.length} 个文件（最近活动 ${new Date(lastActivityAt || Date.now()).toISOString()}，最近文件活动 ${lastFileActivityAt ? new Date(lastFileActivityAt).toISOString() : '暂无'}）`);
          return;
        }
        const category = phase === 'tool' ? 'native_tool_activity' : phase === 'file' ? 'native_file_activity' : 'native_model_activity';
        tracer?.log('coding', 'info', category,
          '原生 Agent ' + (phase === 'tool' ? '正在执行工具' : phase === 'file' ? '正在处理文件' : '正在推理')
          + '，已执行 ' + commands + ' 条命令，涉及 ' + files.length + ' 个文件');
      },
    },
  });
  if (response.receipt) receipts.push(response.receipt);
  recordCodingPrompt(tracer, attempt, request, response);
  signal?.throwIfAborted();
  return response;
}

export function nativeTaskIdentity(plan) {
  if (plan?.tasks?.length !== 1) return { taskId: 'coding', owner: null };
  const [task] = plan.tasks;
  return { taskId: task.id, owner: task.owner };
}

function checkSplitRequest(response) {
  if (!response.changes?.length && /^HANSER_SPLIT\s/u.test(response.content))
    throw Object.assign(Error(response.content.slice(0,900)), { code:'hanser_split' });
}

function validateNativeChangePaths(worktreePath, changes, allowedWritePaths, exact) {
  for (const file of changes) {
    const allowed = typeof exact === 'object' && exact ? exact.isAllowed(file.path,{action:file.deleted?'delete':'create'}) : isPathAllowed(file.path, allowedWritePaths, exact);
    if (!allowed) {
      throw new Error(file.deleted ? '原生删除超出当前任务写入范围。' : '原生变更超出当前任务写入范围。');
    }
    resolveInsideWorktree(worktreePath, file.path);
  }
}

export async function applyNativeChanges(worktreePath, changes, allowedWritePaths, toolState, tracer) {
  validateNativeChangePaths(worktreePath, changes, allowedWritePaths,toolState.exactWrites);
  for (const file of changes) {
    if (file.deleted) {
      const abs = resolveInsideWorktree(worktreePath, file.path);
      if (existsSync(abs)) {
        await rm(abs, { force: true });
        toolState.filesModified.add(file.path);
        tracer?.log('coding', 'info', 'tool_delete', `Worktree 迁移清理旧文件：${file.path}`);
      }
      continue;
    }
    const output = await applyWorktreeWriteFile(worktreePath, file, toolState);
    if (!output.ok) throw new Error(output.error);
  }
}

export function shouldSkipZeroDiffRetry(response) {
  if (typeof response.content === 'string' && /^\[\s*\]$/u.test(response.content.trim())) return false;
  return response.receipt?.commands >= 2 || response.toolCommandsCount >= 2 || response.commandCount >= 2 ||
    (Array.isArray(response.commands) && response.commands.length >= 2) ||
    /(?:超出|不在).*写入范围|outside.*allowed.*write|writePaths|只读|无法修改目标文件/iu.test(response.content);
}

function cleanRepairExit(response) {
  const text = String(response?.content || '').trim();
  if (!text || /^\[\s*\]$/u.test(text)) return false;
  const reason = response.finishReason ?? response.receipt?.finishReason;
  return Array.isArray(response.changes) && !response.error && response.ok !== false
    && !['error','length','cancelled','aborted','timeout'].includes(reason);
}

function checkZeroDiffRetry(response, tracer) {
  if (!shouldSkipZeroDiffRetry(response)) return;
  const message = '原生 Agent 首轮探查后未在允许写入范围内产生变更，转交主管重新调度。';
  tracer?.log('coding', 'warn', 'native_zero_diff_skip_retry', message);
  throw new Error(message);
}

export async function maybeHealUnityCompileErrors({ llm, baseRequest, worktreePath, allowedWritePaths, toolState, taskId, owner, signal, tracer, receipts }, compile = fastCheckUnityCSharp) {
  const changed = () => [...toolState.filesModified].filter(f => /\.(?:cs|asmdef)$/iu.test(f));
  if (!changed().length) return;
  async function inspect(phase) {
    signal?.throwIfAborted();
    const result = await compile({
      worktreePath, repoPath: toolState.repoPath || worktreePath, changedFiles: changed(), signal,
    });
    traceCompileSkip(result,tracer);
    if (result.reason !== 'not_unity_project') {
      const status = result.skipped ? 'skipped' : result.ok ? 'passed' : 'failed';
      tracer?.log?.('coding', 'info', 'unity_worker_compile', JSON.stringify({
        taskId, phase, status, reason: result.reason, durationMs: result.durationMs, assemblies: result.checkedAssemblies,
      }));
    }
    return result;
  }
  const check = await inspect('import');
  if (check.skipped || check.ok) return;
  tracer?.log(
    'coding',
    'warn',
    'unity_fast_compile_heal',
    `Roslyn 离线预检在 ${(check.durationMs / 1000).toFixed(1)}s 内捕获 ${check.errors.length} 处 C# 编译错误，立即触发 1 轮极速自愈（免等 Unity 批处理）。`,
  );
  const healRequest = [
    baseRequest[0],
    {
      role: 'user',
      content: `${String(baseRequest[1]?.content || '')}\n\n[Roslyn 编译预检自愈] 刚提交的 C# 改动在离线 Roslyn 编译检查中报以下错误，请在允许的 writePaths 内立即定点修复：\n${check.errorsText}`,
    },
  ];
  const healed = await invokeNativeBrownfieldAttempt({
    repoPath: toolState.repoPath, llm, request: healRequest, worktreePath, allowedWritePaths,
    exactWrites: toolState.exactWrites, allowBinaryAssets: Boolean(toolState.allowBinaryAssets),
    taskId, owner, sessionScope:toolState.sessionScope, repairCard:toolState.repairCard, signal, tracer, receipts, attempt: 3,
  });
  if (healed.changes?.length) {
    await applyNativeChanges(worktreePath, healed.changes, allowedWritePaths, toolState, tracer);
    toolState.finishedSummary = healed.content || toolState.finishedSummary;
  }
  const final = healed.changes?.length ? await inspect('repair') : check;
  if (!final.skipped && !final.ok) {
    throw Object.assign(new Error('修复后仍有 C# 编译错误：' + final.errorsText), { code: 'unity_fast_compile_error' });
  }
}

export async function runNativeBrownfield({ llm, messages, signal, tracer, receipts, toolState, taskId, owner }) {
  const { worktreePath, allowedWritePaths } = toolState;
  const baseRequest = [
    { role: 'system', content: toolState.hostVerification ? NATIVE_WORKER_PROMPT : NATIVE_BROWNFIELD_SYSTEM_PROMPT },
    messages[1],
  ];
  tracer?.log('coding', 'info', 'native_start', '启动原生 Agent · 独立工作区');
  let response = await invokeNativeBrownfieldAttempt({
    repoPath: toolState.repoPath, llm, request: baseRequest, worktreePath, allowedWritePaths, exactWrites:toolState.exactWrites, allowBinaryAssets: Boolean(toolState.allowBinaryAssets), repairCard:toolState.repairCard, taskId, owner, sessionScope:toolState.sessionScope, signal, tracer, receipts, attempt: 1,
  });
  checkSplitRequest(response);
  if (!response.changes?.length) {
    if (toolState.allowUnchanged && cleanRepairExit(response)) {
      toolState.finishedSummary = response.content;
      return;
    }
    checkZeroDiffRetry(response, tracer);
    tracer?.log('coding', 'warn', 'native_zero_diff_retry', '原生 Agent 首轮未产生文件变更，正在以强执行指令自动重试 1 次。');
    const retryRequest = [
      baseRequest[0],
      {
        role: 'user',
        content: `${String(messages[1]?.content || '')}\n\n[重要纠偏] 上一轮执行未产出任何工作区文件改动。请不要提问、不要等待确认、不要仅做只读探查，请立即在当前工作目录创建或修改目标代码与测试文件，按本轮系统指令验证。`,
      },
    ];
    response = await invokeNativeBrownfieldAttempt({
      repoPath: toolState.repoPath, llm, request: retryRequest, worktreePath, allowedWritePaths, exactWrites:toolState.exactWrites, allowBinaryAssets: Boolean(toolState.allowBinaryAssets), repairCard:toolState.repairCard, taskId, owner, sessionScope:toolState.sessionScope, signal, tracer, receipts, attempt: 2,
    });
  }
  checkSplitRequest(response);
  if (!response.changes?.length) throw new Error('原生 Agent 未产生可导入的文件变更。');
  await applyNativeChanges(worktreePath, response.changes, allowedWritePaths, toolState, tracer);
  toolState.finishedSummary = response.content;
  await maybeHealUnityCompileErrors({ llm, baseRequest, worktreePath, allowedWritePaths, toolState, taskId, owner, signal, tracer, receipts });
}
