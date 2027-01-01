import { readFile } from 'node:fs/promises';
import { resolveInsideWorktree } from '../../runtime/git-worktree.mjs';
import { applyWorktreeDeleteFile, applyWorktreeEditFile, applyWorktreeWriteFile, grepWorktreeFiles, listWorktreeFiles, sliceWorktreeFileContent } from './files.mjs';
import { compactBrownfieldMessages, recordCodingPrompt } from './messages.mjs';
import { applyNativeChanges } from './native.mjs';
import { runRepoVerifyCommand } from './verification.mjs';
import { createUnityQuickCheckBridge } from '../../runtime/unity-quick-check.mjs';

const BROWNFIELD_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files inside a subdirectory of the isolated Git worktree.',
      parameters: {
        type: 'object',
        properties: { dir: { type: 'string', description: 'Relative directory path (default ".")' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep_search',
      description: 'Search UTF-8 source files inside the isolated Git worktree for a text substring or regex pattern.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Literal substring or regex pattern to search for.' },
          dir: { type: 'string', description: 'Optional relative subdirectory (default ".")' },
          maxMatches: { type: 'number', description: 'Maximum matches to return (default 40, max 100).' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a bounded line range of a UTF-8 source file inside the isolated Git worktree.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          startLine: { type: 'integer', description: 'Optional 1-based inclusive start line (default 1).' },
          endLine: { type: 'integer', description: 'Optional 1-based inclusive end line.' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a source file inside the isolated Git worktree.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Replace either an exact `target` snippet OR a 1-based inclusive line range (`startLine`..`endLine`) inside an existing file in the worktree.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          target: { type: 'string', description: 'Exact existing snippet to replace (optional if startLine & endLine are provided).' },
          startLine: { type: 'number', description: '1-based inclusive starting line number for line-range replacement.' },
          endLine: { type: 'number', description: '1-based inclusive ending line number for line-range replacement.' },
          replacement: { type: 'string' },
        },
        required: ['path', 'replacement'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_file',
      description: 'Delete an obsolete or unused file inside the isolated Git worktree (respecting allowedWritePaths and protectedPaths).',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path of the file to delete inside the worktree.' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_tests',
      description: 'Execute the target repository test command inside the isolated Git worktree.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'finish',
      description: 'Declare incremental implementation complete after run_tests passes.',
      parameters: {
        type: 'object',
        properties: { summary: { type: 'string' } },
        required: ['summary'],
      },
    },
  },
];

function parseToolCallArguments(tc) {
  try {
    if (typeof tc.function?.arguments === 'string') return JSON.parse(tc.function.arguments);
    return tc.arguments || tc.function?.arguments || {};
  } catch {
    return {};
  }
}

async function executeBrownfieldToolCall(name, args, state) {
  if (Object.hasOwn(state, 'unityCheck') && (name === 'unity_quick_check' || name === 'run_tests')) {
    // Older conversations may still ask for run_tests. Never start an entire
    // editor sweep here or promote a draft diagnostic to lastTestResult.
    if (!state.unityCheck || name === 'run_tests') {
      const error = state.unityCheck ? 'Use the advertised unity_quick_check modes.' : 'Worker checks unavailable. The host verifies after integration.';
      return {payload:{ok:false, diagnosticOnly:true, error}, done:false};
    }
    const payload = await state.unityCheck.invoke(args);
    return {payload,done:false};
  }
  return executeRepositoryTool(name,args,state);
}

async function executeRepositoryTool(name, args, state) {
  const { worktreePath, resolvedVerify, allowedWritePaths, exactWrites, filesModified, tracer } = state;
  if (name === 'list_files') {
    return { payload: { ok: true, entries: await listWorktreeFiles(worktreePath, args.dir || '.') }, done: false };
  }
  if (name === 'grep_search') {
    return { payload: await grepWorktreeFiles(worktreePath, { pattern: args.pattern, dir: args.dir || '.', maxMatches: args.maxMatches }), done: false };
  }
  if (name === 'read_file') {
    const abs = resolveInsideWorktree(worktreePath, args.path);
    const text = await readFile(abs, 'utf8');
    return {
      payload: { ok: true, path: args.path, ...sliceWorktreeFileContent(text, args.startLine, args.endLine) },
      done: false,
    };
  }
  if (name === 'write_file') {
    return { payload: await applyWorktreeWriteFile(worktreePath, args, { allowedWritePaths, exactWrites, filesModified, tracer }), done: false };
  }
  if (name === 'edit_file') {
    return { payload: await applyWorktreeEditFile(worktreePath, args, { allowedWritePaths, exactWrites, filesModified, tracer }), done: false };
  }
  if (name === 'delete_file') {
    return { payload: await applyWorktreeDeleteFile(worktreePath, args, { allowedWritePaths, exactWrites, protectedPaths: state.protectedPaths, filesModified, tracer }), done: false };
  }
  if (name === 'run_tests') {
    const testRes = await runRepoVerifyCommand(worktreePath, resolvedVerify, {
      baseCommitSha: state.baseCommitSha,
      runSource: 'coding',
      signal: state.signal,
    });
    state.lastTestResult = testRes;
    tracer?.log(
      'coding',
      testRes.ok ? 'success' : 'warn',
      'brownfield_test',
      `目标仓库测试（${resolvedVerify}）${testRes.ok ? '通过' : `失败 (exit ${testRes.exitCode})`} · ${testRes.durationMs}ms`,
      `${testRes.stdout}\n${testRes.stderr}`.trim().slice(0, 3000),
    );
    return { payload: testRes, done: false };
  }
  if (name === 'finish') {
    state.finishedSummary = String(args.summary || '增量开发完成。');
    return { payload: { ok: true, summary: state.finishedSummary }, done: true };
  }
  return { payload: { ok: false, error: `未知工具：${name}` }, done: false };
}

export const BROWNFIELD_TOOL_POLICIES = Object.freeze({
  list_files: Object.freeze({ readonly: true, sideEffect: false, exclusiveResource: null }),
  grep_search: Object.freeze({ readonly: true, sideEffect: false, exclusiveResource: null }),
  read_file: Object.freeze({ readonly: true, sideEffect: false, exclusiveResource: null }),
  write_file: Object.freeze({ readonly: false, sideEffect: true, exclusiveResource: 'worktree_write' }),
  edit_file: Object.freeze({ readonly: false, sideEffect: true, exclusiveResource: 'worktree_write' }),
  delete_file: Object.freeze({ readonly: false, sideEffect: true, exclusiveResource: 'worktree_write' }),
  run_tests: Object.freeze({ readonly: false, sideEffect: true, exclusiveResource: 'worktree_verify' }),
  finish: Object.freeze({ readonly: false, sideEffect: true, exclusiveResource: 'worktree_write' }),
});

function brownfieldToolPolicy(name) {
  return BROWNFIELD_TOOL_POLICIES[name] || { readonly: false, sideEffect: true, exclusiveResource: 'unknown_tool' };
}

function isReadonlyBrownfieldTool(name) {
  const policy = BROWNFIELD_TOOL_POLICIES[name];
  return Boolean(policy && policy.readonly === true && policy.sideEffect !== true && !policy.exclusiveResource);
}

async function invokeBrownfieldTool(name, args, toolState, executor, semaphore, policy) {
  if (semaphore && policy.exclusiveResource) {
    const locked = await semaphore.runExclusive(policy.exclusiveResource, () => executor(name, args, toolState), toolState?.signal);
    return { out: locked.value, waitMs: locked.waitMs };
  }
  return { out: await executor(name, args, toolState), waitMs: 0 };
}

function makeToolTrace(name, policy, startedAt, waitMs, ok, error = null) {
  return {
    name,
    ok,
    ...(error ? { error } : {}),
    durationMs: Date.now() - startedAt,
    waitMs,
    readonly: isReadonlyBrownfieldTool(name),
    resourceClass: policy.exclusiveResource || 'readonly_diag',
  };
}

async function runSingleToolCall(tc, turn, toolState, executor, semaphore = null) {
  const name = tc.function?.name || tc.name;
  const callId = tc.id || `call_${turn}_${name}`;
  const args = parseToolCallArguments(tc);
  const policy = brownfieldToolPolicy(name);
  const startedAt = Date.now();
  try {
    const { out, waitMs } = await invokeBrownfieldTool(name, args, toolState, executor, semaphore, policy);
    const ok = out?.payload?.ok !== false;
    return {
      done: Boolean(out?.done),
      message: { role: 'tool', tool_call_id: callId, name, content: JSON.stringify(out?.payload) },
      trace: makeToolTrace(name, policy, startedAt, waitMs, ok),
    };
  } catch (error) {
    if (toolState?.signal?.aborted) throw error;
    const errText = error?.message || String(error);
    return {
      done: false,
      message: { role: 'tool', tool_call_id: callId, name, content: JSON.stringify({ ok: false, error: errText }) },
      trace: makeToolTrace(name, policy, startedAt, 0, false, errText),
    };
  }
}

async function runConcurrentReadonlyCalls(batch, turn, toolState, executor, maxConcurrency) {
  const limit = Math.max(1, Math.min(8, Number(maxConcurrency) || 4));
  const settled = new Array(batch.length);
  let cursor = 0;
  let abortError = null;
  const worker = async () => {
    while (cursor < batch.length) {
      if (toolState?.signal?.aborted) {
        abortError = toolState.signal.reason || new Error('brownfield_aborted');
        return;
      }
      const idx = cursor;
      cursor += 1;
      try {
        settled[idx] = await runSingleToolCall(batch[idx], turn, toolState, executor, null);
      } catch (error) {
        if (!abortError) abortError = error;
      }
    }
  };
  await Promise.allSettled(Array.from({ length: Math.min(limit, batch.length) }, worker));
  if (abortError) throw abortError;
  return settled;
}

export async function runToolBatch(toolCalls, turn, messages, toolState, options = {}) {
  const executor = options.executeToolCall || executeBrownfieldToolCall;
  const semaphore = options.resourceSemaphore ?? toolState?.resourceSemaphore ?? null;
  const maxConcurrency = options.maxConcurrency ?? 4;
  let done = false;
  let readonlyChunk = [];
  const traces = [];
  const flushReadonly = async () => {
    if (!readonlyChunk.length) return;
    const batch = readonlyChunk;
    readonlyChunk = [];
    const results = await runConcurrentReadonlyCalls(batch, turn, toolState, executor, maxConcurrency);
    for (const item of results) {
      messages.push(item.message);
      traces.push(item.trace);
      if (item.done) done = true;
    }
  };
  for (const tc of toolCalls) {
    const name = tc.function?.name || tc.name;
    if (isReadonlyBrownfieldTool(name)) {
      readonlyChunk.push(tc);
      continue;
    }
    await flushReadonly();
    const item = await runSingleToolCall(tc, turn, toolState, executor, semaphore);
    messages.push(item.message);
    traces.push(item.trace);
    if (item.done) done = true;
  }
  await flushReadonly();
  if (toolState && typeof toolState === 'object') {
    toolState.lastBatchTraces = traces;
  }
  return done;
}

// Some tool providers finish a scoped repair in one structured response.
// Accept only text replacements for the exact assigned files, after validating the whole batch.
function textRepairChanges(changes,allowedWritePaths) {
  const seen=new Set();
  return changes.map(file=>{
    const key=String(file?.path).normalize('NFC').toLowerCase();
    if (!allowedWritePaths.includes(file?.path) || typeof file?.content!=='string' || file.deleted || file.encoding || seen.has(key)) {
      throw Error('修复响应包含非文本、重复文件或未获授权的写入路径。');
    }
    seen.add(key);
    return {path:file.path,content:file.content};
  });
}

async function applyRepairResponse(res,toolState,tracer) {
  const {allowedWritePaths,worktreePath}=toolState;
  if (!toolState.requireChanges || toolState.filesModified.size || !allowedWritePaths?.length) return;
  if (res.error || res.ok===false || ['length','error','content_filter'].includes(res.receipt?.finishReason)) return;
  let patch;
  try { patch=JSON.parse(res.content); } catch { return; }
  if (!Array.isArray(patch?.changes) || !patch.changes.length) return;
  const changes=textRepairChanges(patch.changes,allowedWritePaths);
  await applyNativeChanges(worktreePath,changes,allowedWritePaths,toolState,tracer);
}

export async function runBrownfieldToolLoop(options) {
  const { toolState, signal } = options;
  const standard = toolState.resolvedVerify === 'node scripts/run-unity-tests.mjs';
  if (!standard && !toolState.unityProject) return runTurns(options, BROWNFIELD_TOOLS);
  const bridge = standard && process.env.HANSER_UNITY_QUICK_CHECK !== '0' ? createUnityQuickCheckBridge({
    cwd:toolState.worktreePath, repoPath:toolState.repoPath, signal,
    repairCard:toolState.repairCard, compileOnly:toolState.minimalPrototype === true,
  }) : null;
  const available = bridge ? BROWNFIELD_TOOLS : BROWNFIELD_TOOLS.filter(tool => tool.function.name !== 'run_tests');
  const tools = available.map(tool => {
    if (bridge && tool.function.name === 'run_tests') {
      const { name, description, inputSchema } = bridge.tool;
      return {type:'function',function:{name, description, parameters:inputSchema}};
    }
    if (tool.function.name === 'finish') return {...tool,function:{...tool.function,description:'Return work for integration and host verification. Report unchecked behavior.'}};
    return tool;
  });
  toolState.unityCheck = bridge;
  try {
    return await runTurns(options, tools);
  } finally {
    delete toolState.unityCheck;
    await bridge?.dispose?.();
  }
}

async function runTurns({ llm, messages, maxTurns, signal, tracer, receipts, toolState }, tools) {
  for (let turn = 1; turn <= maxTurns; turn += 1) {
    if (signal?.aborted) throw new Error('brownfield_aborted');
    const requestMessages = compactBrownfieldMessages(messages);
    const compacted = requestMessages !== messages;
    const res = await llm.chat({
      signal,
      role: 'coding',
      purpose: `brownfield_turn_${turn}`,
      tools,
      maxOutputTokens: 4096,
      messages: requestMessages,
      _compacted: compacted,
    });
    if (res.receipt) receipts.push(res.receipt);
    recordCodingPrompt(tracer, turn, requestMessages, res);

    const toolCalls = Array.isArray(res.toolCalls) ? res.toolCalls : [];
    messages.push({ role: 'assistant', content: res.content || '', ...(toolCalls.length ? { tool_calls: toolCalls } : {}) });
    if (!toolCalls.length) {
      await applyRepairResponse(res,toolState,tracer);
      toolState.finishedSummary = res.content || 'Coding agent concluded without additional tool calls.';
      break;
    }
    if (await runToolBatch(toolCalls, turn, messages, toolState)) break;
  }
}
