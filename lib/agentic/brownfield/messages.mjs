import { CONTEXT_BUDGETS, clipTextHeadTail, compactRequirementsPreservingClauses, estimateMessagesTokens } from '../context-budget.mjs';
import { unityNightLighting, unityTestGuidance } from '../prompts/coder.mjs';
import { workerBrief, workerExperience, workerPaths } from '../workflow/worker-context.mjs';

function compactBrownfieldToolCall(tc) {
  const raw = typeof tc?.function?.arguments === 'string' ? tc.function.arguments : '';
  if (raw.length <= 700 || !['write_file', 'edit_file'].includes(tc.function?.name)) return tc;
  let filePath = '';
  try { filePath = JSON.parse(raw).path || ''; } catch { filePath = ''; }
  return {
    ...tc,
    function: {
      ...tc.function,
      arguments: JSON.stringify({ path: filePath, omitted: `Earlier change (${raw.length} chars).` }),
    },
  };
}

function compactBrownfieldToolOutput(message) {
  const raw = typeof message.content === 'string' ? message.content : '';
  if (raw.length <= 900) return message;
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.command) {
      return {
        ...message,
        content: JSON.stringify({
          ok: parsed.ok,
          exitCode: parsed.exitCode,
          command: parsed.command,
          stdout: clipTextHeadTail(String(parsed.stdout || ''), 480, 'test_stdout'),
          stderr: clipTextHeadTail(String(parsed.stderr || ''), 320, 'test_stderr'),
          omitted: `Earlier test log compacted (${raw.length} chars).`,
        }),
      };
    }
    return {
      ...message,
      content: JSON.stringify({
        ok: parsed?.ok,
        path: parsed?.path,
        error: parsed?.error ? String(parsed.error).slice(0, 240) : undefined,
        omitted: `Earlier worktree tool output compacted (${raw.length} chars).`,
      }),
    };
  } catch {
    return { ...message, content: clipTextHeadTail(raw, 500, 'worktree_tool') };
  }
}

/**
 * Compact multi-turn brownfield tool-loop messages to stay within CONTEXT_BUDGETS.coder_turn
 * while preserving the immutable [system, initialUser] prefix and tool_call pairing.
 */
export function compactBrownfieldMessages(messages, keepRecentMessages = 6, maxTokens = CONTEXT_BUDGETS.coder_turn) {
  if (!Array.isArray(messages) || messages.length < 4) return messages;
  if (estimateMessagesTokens(messages) <= maxTokens) return messages;
  const recentCutoff = Math.max(2, messages.length - keepRecentMessages);
  const lastBatch = messages.findLastIndex(m => m.role === 'assistant');
  return messages.map((msg, idx) => {
    if (idx < 2 || idx >= lastBatch || idx >= recentCutoff) return msg;
    if (msg.role === 'assistant') {
      let next = msg;
      if (Array.isArray(msg.tool_calls)) {
        next = { ...next, tool_calls: msg.tool_calls.map(compactBrownfieldToolCall) };
      }
      if (typeof next.content === 'string' && next.content.length > 1000) {
        next = { ...next, content: clipTextHeadTail(next.content, 600, 'assistant_note') };
      }
      return next;
    }
    if (msg.role === 'tool') return compactBrownfieldToolOutput(msg);
    return msg;
  });
}

const PRIORITY_FEEDBACK_HEADINGS = new Set(['主管自动返工', '人工补充指令', '主管交接', '自动里程碑指令']);

function splitPriorityFeedbackSections(rawText) {
  const text = String(rawText || '').trim();
  const marks = [...text.matchAll(/(?:^|\n)## ([^\n]+)\n/gu)];
  if (!marks.length) return { base: text, directives: '' };
  const baseParts = [];
  const directiveParts = [];
  let cursor = 0;
  for (let i = 0; i < marks.length; i++) {
    const start = marks[i].index;
    const end = i + 1 < marks.length ? marks[i + 1].index : text.length;
    if (start > cursor) baseParts.push(text.slice(cursor, start));
    const heading = marks[i][1].trim();
    const section = text.slice(start, end).trim();
    if (PRIORITY_FEEDBACK_HEADINGS.has(heading)) directiveParts.push(section);
    else baseParts.push(section);
    cursor = end;
  }
  return { base: baseParts.join('\n\n').trim(), directives: directiveParts.join('\n\n').trim() };
}

export function stripPriorityFeedbackSections(rawText) {
  return splitPriorityFeedbackSections(rawText).base;
}

export function buildWorkerRequirements(requirements, worker, options = {}) {
  const raw = String(requirements || '').trim();
  const maxChars = Number.isSafeInteger(options.maxChars) && options.maxChars > 0 ? options.maxChars : 8000;
  if (raw.length <= maxChars) return raw;
  const { base, directives } = splitPriorityFeedbackSections(raw);
  const pinnedBudget = Math.min(4500, Math.max(1200, maxChars - 1200));
  const pinned = directives.length > pinnedBudget ? directives.slice(-pinnedBudget) : directives;
  const baseBudget = pinned ? Math.max(1200, maxChars - pinned.length - 4) : maxChars;
  const compactedBase = compactRequirementsPreservingClauses(base, {
    maxChars: baseBudget,
    assignedReqIds: worker?.requirementIds,
    focusKeywords: worker ? [worker.title, ...(worker.writePaths || [])] : [],
    label: 'brownfield_requirements',
  });
  return pinned ? `${pinned}\n\n${compactedBase}` : compactedBase;
}

export function isUnityCoding(inspection, resolvedVerify) {
  return inspection.techStack === 'unity' || inspection.existingPaths?.includes('ProjectSettings/ProjectVersion.txt')
    || Boolean(resolvedVerify?.includes('run-unity-tests'));
}

function buildWorkerRequirementsForPrompt(requirements, worker) {
  const repair = Boolean(worker?.repairCard);
  if (repair) return '';
  return buildWorkerRequirements(
    requirements,
    worker,
    {},
  );
}

function workerTaskSummaries(taskPlan, worker) {
  const tasks = worker?.repairCard ? [worker] : taskPlan?.tasks;
  return tasks?.map(t => ({ id: t.id, title: t.title, writePaths: t.writePaths }));
}

function extractRepairDirectives(requirements, worker) {
  const brief = workerBrief(requirements, worker);
  const text = String(brief || '').trim();
  if (!text) return '';
  const marks = [...text.matchAll(/(?:^|\n)## ([^\n]+)\n/gu)];
  if (!marks.length) return '';
  const kept = [];
  for (let i = 0; i < marks.length; i++) {
    const start = marks[i].index;
    const end = i + 1 < marks.length ? marks[i + 1].index : text.length;
    const heading = marks[i][1].trim();
    const relevant = PRIORITY_FEEDBACK_HEADINGS.has(heading)
      || heading.startsWith('当前并行子任务')
      || /人工|记忆|返工|交接|微调/u.test(heading);
    if (relevant) kept.push(text.slice(start, end).trim());
  }
  if (!kept.length) return '';
  return clipTextHeadTail(kept.join('\n\n'), 3500, 'repair_directives');
}

function repairDirectiveFields(worker, requirements) {
  const supervisorReason = String(worker.reason || '').trim().slice(0, 2000);
  const supervisorInstruction = String(worker.instruction || worker.repairInstruction || '').trim().slice(0, 2000);
  const directives = extractRepairDirectives(requirements, worker);
  return {
    ...(supervisorReason ? { supervisorReason } : {}),
    ...(supervisorInstruction ? { supervisorInstruction } : {}),
    ...(directives ? { directives } : {}),
  };
}

function listOrEmpty(value) {
  return Array.isArray(value) ? value : [];
}

function repairPacket(worker, requirements) {
  if (!worker?.repairCard) return null;
  return {
    taskId: worker.id,
    title: worker.title,
    failure: worker.failure ?? worker.goal ?? '',
    ...repairDirectiveFields(worker, requirements),
    failedTests: listOrEmpty(worker.caseNames),
    failureLabels: listOrEmpty(worker.faultLabels),
    dependencies: listOrEmpty(worker.dependsOn),
    requirementIds: listOrEmpty(worker.requirementIds),
    inputs: listOrEmpty(worker.inputs),
    outputs: listOrEmpty(worker.outputs),
    sharedEntities: listOrEmpty(worker.sharedEntities),
    writePaths: listOrEmpty(worker.writePaths),
    acceptance: listOrEmpty(worker.acceptance),
  };
}

function buildScopeHint(allowedWritePaths) {
  return Array.isArray(allowedWritePaths) && allowedWritePaths.length
    ? [`- STRICT WRITE SCOPE: You may ONLY write/edit files under: ${allowedWritePaths.join(', ')}.`]
    : [];
}

const VISUAL_REPAIR_HINT_RE = /视觉|画质|光照|材质|构图|镜头|美术|打磨|界面|ui|hud|visual|render|shader|lighting|camera|polish|presentation/iu;

function repairNeedsExperience(worker) {
  if (!worker?.repairCard) return true;
  if (worker.experienceIds?.length || worker.scenarioIds?.length) return true;
  if (['review', 'visual_qa'].includes(worker.origin)) return true;
  const text = [worker.title, worker.failure, worker.reason, worker.instruction, worker.repairInstruction].join(' ');
  return VISUAL_REPAIR_HINT_RE.test(text);
}

function buildRepairPayload({ requirements, inspection, worktree, spec, taskPlan, worker, unity }) {
  const handoff = worker?.repairCard && worker.repairHandoff;
  const validHandoff = handoff && handoff.candidate === worktree.baseCommitSha ? handoff : null;
  const packet = repairPacket(worker, requirements);
  return {
    ...(validHandoff ? { repairHandoff: validHandoff } : {}),
    ...(packet ? { repairPacket: packet } : {}),
    ...(unity ? { unityTestGuidance } : {}),
    ...(repairNeedsExperience(worker) ? workerExperience(spec, taskPlan, { requirements, repositoryProfile: inspection }) : {}),
  };
}

function buildGeneralPayload({ requirements, inspection, spec, taskPlan, worker, unity }) {
  return {
    incrementalRequirements: buildWorkerRequirementsForPrompt(requirements, worker),
    ...(unity ? {unityTestGuidance} : {}),
    ...workerExperience(spec,taskPlan,{requirements,repositoryProfile:inspection}),
    ...(spec ? { specSummary: { title: spec.title, summary: spec.summary } } : {}),
  };
}

function buildPromptPayload({ requirements, inspection, worktree, resolvedVerify, allowedWritePaths, spec, taskPlan, worker, scopeHint, unity }) {
  const taskSummaries = workerTaskSummaries(taskPlan, worker);
  const repair = Boolean(worker?.repairCard);
  const specific = repair
    ? buildRepairPayload({ requirements, inspection, worktree, spec, taskPlan, worker, unity })
    : buildGeneralPayload({ requirements, inspection, spec, taskPlan, worker, unity });
  return {
    ...specific,
    targetRepo: {
      techStack: inspection.techStack,
      defaultBranch: inspection.defaultBranch,
      baseCommitSha: worktree.baseCommitSha,
      existingPaths: workerPaths(inspection.existingPaths,worker),
      entryPoints: inspection.entryPoints,
      verifyCommand: resolvedVerify,
    },
    ...(scopeHint.length ? { allowedWritePaths } : {}),
    ...(taskSummaries ? { tasks: taskSummaries } : {}),
  };
}

export function buildBrownfieldMessages({ requirements, inspection, worktree, resolvedVerify, allowedWritePaths, spec, taskPlan, worker }) {
  const scopeHint = buildScopeHint(allowedWritePaths);
  const unity = isUnityCoding(inspection, resolvedVerify);
  const payload = buildPromptPayload({ requirements, inspection, worktree, resolvedVerify, allowedWritePaths, spec, taskPlan, worker, scopeHint, unity });
  return [
    {
      role: 'system',
      content: [
        'You are an incremental Software Engineering Coding Agent operating inside an isolated Git Worktree of an EXISTING repository.',
        ...(unity ? [unityNightLighting] : []),
        '- Inspect existing code with `list_files`, `grep_search`, and `read_file` before editing.',
        '- Prefer minimal, surgical edits via `edit_file` (supporting exact `target` or 1-based `startLine`/`endLine` fallback), `write_file` for new modules/tests, or `delete_file` when removing obsolete files required by the task.',
        unity
          ? '- Use available focused checks. Do not start Unity or request the full suite. The host verifies the integrated commit. Report skipped checks as unverified.'
          : '- Run `run_tests` to verify the repository test suite passes before calling `finish`.',
        ...scopeHint,
        '- Never attempt to modify `.git` or access files outside the worktree.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: JSON.stringify(payload),
    },
  ];
}

export function recordCodingPrompt(tracer, turn, messages, res) {
  if (!tracer) return;
  const receipt = res.receipt || {};
  tracer.recordPrompt('coding', {
    role: 'coding',
    purpose: receipt.purpose || `brownfield_turn_${turn}`,
    model: receipt.model,
    messages,
    responsePreview: res.content || JSON.stringify(res.toolCalls || []),
    durationMs: receipt.durationMs,
    inputTokens: receipt.inputTokens,
    outputTokens: receipt.outputTokens,
  });
}
