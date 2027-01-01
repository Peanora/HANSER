import { includeSource, readGitSnapshot } from '../../runtime/git-snapshot.mjs';
import { checkRepairExtensions, handoffError, recallByFile } from './supervisor-recall.mjs';
import { assertNoModelPolicyOverrides } from './typed-plan.mjs';
import {
  collectDomainDiagnosisHints,
  findDomainExcerptFocusLine,
  rankDomainSource,
} from './domain-packs/registry.mjs';
import {
  effectiveTaskWritePaths,
  evaluateScopeAmendment,
  isInspectableRepoPath,
  recordScopeAmendment,
} from './scope-amendment.mjs';

const INSPECTABLE_EXT_RE = /\.(?:cs|asmdef|uxml|uss|[cm]?[jt]sx?|json|ya?ml|toml|html?|css|scss|py|java|go|rs|cpp|h|shader|md|txt|csproj)$/iu;

function sourcePaths(tasks) {
  return new Set(tasks.flatMap(t => effectiveTaskWritePaths(t)).filter(file =>
    INSPECTABLE_EXT_RE.test(file) && includeSource(file)));
}

function excerpt(file, bytes, feedback, state) {
  const lines = bytes.toString('utf8').split(/\r?\n/u);
  const location = feedback.split(file)[1]?.match(/^[:(](\d+)/u);
  const method = lines.findIndex(line => {
    const name = /\b(?:void|IEnumerator|Task|function|def)\s+(\w+)/u.exec(line)?.[1];
    return name && feedback.includes(name);
  });
  const domainFocus = findDomainExcerptFocusLine(lines, feedback, { state, files: [file] });
  const focus = location ? Number(location[1]) - 1 : Math.max(method, domainFocus);
  const first = Math.max(0, Math.min(lines.length - 1, focus) - 12);
  return { file, firstLine: first + 1, text: lines.slice(first, first + 80).join('\n').slice(0, 3200) };
}

function validateRequestedInspectionPaths(requested) {
  const validated = [];
  for (const raw of requested) {
    const check = isInspectableRepoPath(raw);
    if (check.blocked) {
      throw Error(`主管诊断读取路径超出允许范围：${String(raw || '')}（${check.reason}）`);
    }
    validated.push(check.clean);
  }
  return validated;
}

function unityStackFiles(feedback) {
  const text=feedback.replaceAll('\\','/');
  const frames=text.matchAll(/(?:^|[\s/])(Assets\/[\p{L}\d_./ -]+?\.cs)[:(]\d+/gmu);
  const files=[];
  for (const [,file] of frames) {
    const check=isInspectableRepoPath(file);
    if (!check.blocked && !files.includes(check.clean)) files.push(check.clean);
    if (files.length===3) break;
  }
  return files;
}

function diagnosticExcerpts(selected,snapshot,feedback,state,requested,frames) {
  const normalized=feedback.replaceAll('\\','/');
  let budget=48000;
  return [...selected].filter(file=>snapshot.has(file)).map(file=>{
    const bytes=snapshot.get(file);
    // A failure frame often points to the final aggregate assertion, not the predicate.
    if ((requested || frames.includes(file)) && /\.cs$/iu.test(file) && bytes.length<=Math.min(24576,budget)) {
      budget-=bytes.length;
      return {file,firstLine:1,text:bytes.toString('utf8')};
    }
    return excerpt(file,bytes,normalized,state);
  });
}

export async function inspectSources(ctx, tasks, feedback, requested, bf = ctx.state.brownfield || {}) {
  if (!bf.worktreePath || !/^[0-9a-f]{40,64}$/iu.test(bf.headCommitSha)) return [];
  const allowed = sourcePaths(tasks);
  const rank = file => Math.max(
    rankDomainSource(file, feedback, { state: ctx?.state, tasks }),
    Number(feedback.includes(file)),
  );
  const frames=requested ? [] : unityStackFiles(feedback);
  const files = requested
    ? validateRequestedInspectionPaths(requested)
    : [...new Set([...frames,...[...allowed].sort((a, b) => rank(b) - rank(a))])];
  const selected = new Set(files.slice(0, 8));
  const snapshot = await readGitSnapshot({
    repoPath: bf.worktreePath,
    commit: bf.headCommitSha,
    signal: ctx.ac?.signal,
    include: f => selected.has(f) && includeSource(f),
    maxBytes: 4 * 1024 * 1024,
  });
  return diagnosticExcerpts(selected,snapshot,feedback,ctx?.state,requested,frames);
}

const CORE_DIAGNOSIS_PROMPT = [
  '先判断故障归属。返回 {action:"repair",taskIds:["卡号"],reason:"证据、根因、修复和反例验证步骤",assignments:[{taskId,owner,instruction,writePaths}]}。',
  '每个任务最多指派一次，writePaths 不可为空数组。只选必要任务，能定位文件时 writePaths 可列原卡中需要修改的路径（或同目录新子目录路径），可从任务负责人和 specialists 名单换人，重复失败优先增援并验证新假设，不可更换锁定人员。',
  '测试文件归属不等于产品缺陷归属。缺测量时让对应人员通过现有受控测试入口补充最小复现和诊断数据，再验证修复。不可删除或弱化断言、调整事故阈值来通过。',
  '如果经诊断确认真正根因位于原卡 writePaths 之外的未归属仓库文件（如配置文件或公共模块），切勿直接把越界路径塞进 writePaths，应附加 scopeAmendments:[{taskId,addPaths:["路径"],rationale:"原因",evidence:"具体诊断证据"}] 向平台申请受控写范围变更；受保护配置、敏感文件、独立验收测试和其他卡所属文件会被平台拒绝。',
  '证据不足时可先返回 {action:"inspect",paths:["任意非敏感仓库路径"]}，最多选八个文件；也可使用主管只读诊断工具（read/search/diagnose_command/browser_inspect）取证（诊断结果不计入验收）。遇到权限、外部宿主或无法安全修复时返回 {action:"hold",reason:"原因"}。',
].join('\n');

export function buildDiagnosisPrompt(ctx, tasks, feedback) {
  const { packIds, hints } = collectDomainDiagnosisHints({ state: ctx?.state, tasks, feedback });
  const text = hints.length ? `${CORE_DIAGNOSIS_PROMPT}\n${hints.join('\n')}` : CORE_DIAGNOSIS_PROMPT;
  return { prompt: text, activeDomainPacks: packIds };
}

function buildSourceAliasMap(tasks) {
  const counts = new Map();
  const alias = new Map();
  for (const task of tasks) {
    for (const sourceId of task?.sourceTaskIds || []) {
      const clean = String(sourceId || '').trim();
      if (!clean) continue;
      counts.set(clean, (counts.get(clean) || 0) + 1);
      alias.set(clean, task);
    }
  }
  for (const [id, count] of counts.entries()) {
    if (count > 1) alias.delete(id);
  }
  return alias;
}

function selectCards(tasks, decision) {
  if (decision.action !== 'repair') {
    throw Error('主管暂停返工：' + String(decision.reason || '缺少责任任务').slice(0, 600));
  }
  if (!Array.isArray(decision.taskIds) || !decision.taskIds.length) throw handoffError('缺少责任任务，请明确提供 taskIds。');
  const rawIds = decision.taskIds.map(id => String(id || '').trim());
  if (rawIds.some(id => !id) || new Set(rawIds).size !== rawIds.length) {
    throw handoffError('主管选择了未知或重复的责任任务。');
  }
  // Active tasks always take precedence over historical records. An original
  // task ID is resolved only when uniquely superseded by an active repair card.
  const activeById = new Map(tasks.map(task => [task.id, task]));
  const sourceAlias = buildSourceAliasMap(tasks);
  const aliasToTaskId = new Map();
  const selected = [];
  const seen = new Set();
  for (const id of rawIds) {
    const task = activeById.get(id) || sourceAlias.get(id);
    if (!task || seen.has(task.id)) throw handoffError('主管选择了未知或重复的责任任务。');
    seen.add(task.id);
    aliasToTaskId.set(id, task.id);
    selected.push(task);
  }
  return { selected, aliasToTaskId };
}

export function isWithinTaskRepairScope(taskWritePaths, candidatePath) {
  const list = Array.isArray(taskWritePaths) ? taskWritePaths : [];
  const raw = String(candidatePath || '').trim().replaceAll('\\', '/');
  if (!raw || raw.startsWith('/') || raw.includes('..') || raw.includes('\0')) return false;
  if (list.includes(raw)) return true;
  const lastSlash = raw.lastIndexOf('/');
  if (lastSlash <= 0) return false;
  const candDir = raw.slice(0, lastSlash);
  return list.some(orig => {
    const cleanOrig = String(orig || '').trim().replaceAll('\\', '/');
    const origSlash = cleanOrig.lastIndexOf('/');
    if (origSlash <= 0) return false;
    const origDir = cleanOrig.slice(0, origSlash);
    return candDir.startsWith(`${origDir}/`) && candDir !== origDir;
  });
}

function evaluateOneAmendment(ctx, tasks, selected, req, aliasToTaskId) {
  const reqId = String(req?.taskId || '').trim();
  const resolvedId = aliasToTaskId?.get(reqId) || reqId;
  const task = selected.find(t => t.id === resolvedId);
  const evaluation = evaluateScopeAmendment({
    task,
    allTasks: tasks,
    addPaths: req?.addPaths,
    rationale: req?.rationale,
    evidence: req?.evidence,
    state: ctx?.state || {},
  });
  recordScopeAmendment(ctx, evaluation);
  if (!evaluation.approved) {
    const reasons = evaluation.rejected.map(r => [r.reason, r.suggestion].filter(Boolean).join(' ')).join('；');
    throw Object.assign(Error(`受控写范围变更被拒绝：${reasons}`), {
      code: 'repair_scope_out_of_card',
      taskId: req?.taskId || null,
      rejectedPaths: evaluation.rejected.map(r => r.path).filter(Boolean),
      allowedWritePaths: task ? effectiveTaskWritePaths(task) : [],
      amendmentRejection: reasons,
    });
  }
  return { taskId: task.id, approvedPaths: evaluation.approvedPaths };
}

function applyScopeAmendments(ctx, tasks, selected, rawAmendments, aliasToTaskId) {
  const approvedByTask = new Map();
  if (!Array.isArray(rawAmendments) || !rawAmendments.length) return approvedByTask;
  for (const req of rawAmendments) {
    const { taskId, approvedPaths } = evaluateOneAmendment(ctx, tasks, selected, req, aliasToTaskId);
    approvedByTask.set(taskId, [...new Set([...(approvedByTask.get(taskId) || []), ...approvedPaths])]);
  }
  return approvedByTask;
}

function mergeInheritedWritePaths(task, uniqueScope, inheritedPaths) {
  if (!inheritedPaths.length) return null;
  const owned = effectiveTaskWritePaths(task);
  const extra = uniqueScope.filter(
    file => !isWithinTaskRepairScope(owned, file) && isWithinTaskRepairScope(inheritedPaths, file),
  );
  return extra.length ? [...new Set([...(task.writePaths || []), ...extra])] : null;
}

function repairScope(task, scope, extraApproved = [], inheritedPaths = []) {
  const effectivePaths = [...new Set([...effectiveTaskWritePaths(task), ...extraApproved, ...inheritedPaths])];
  if (scope === undefined) {
    return extraApproved.length ? { approvedAmendmentPaths: [...new Set([...(task.approvedAmendmentPaths || []), ...extraApproved])] } : {};
  }
  const invalid = !Array.isArray(scope) || !scope.length
    ? []
    : scope.filter(file => !isWithinTaskRepairScope(effectivePaths, file));
  if (!Array.isArray(scope) || !scope.length || invalid.length) {
    throw Object.assign(Error('返工写入范围必须来自原卡。'), {
      code: 'repair_scope_out_of_card',
      taskId: task.id,
      rejectedPaths: invalid,
      allowedWritePaths: effectivePaths,
    });
  }
  const uniqueScope = [...new Set(scope)];
  const patch = { repairPaths: uniqueScope };
  const mergedWritePaths = mergeInheritedWritePaths(task, uniqueScope, inheritedPaths);
  if (mergedWritePaths) patch.writePaths = mergedWritePaths;
  if (extraApproved.length) {
    patch.approvedAmendmentPaths = [...new Set([...(task.approvedAmendmentPaths || []), ...extraApproved])];
  }
  return patch;
}

function isFixedOwnerTask(ctx, task) {
  if (task?.fixedOwner) return true;
  const sourceIds = new Set((task?.sourceTaskIds || []).filter(Boolean));
  if (!sourceIds.size) return false;
  const planned = [
    ...(ctx?.state?.taskPlan?.tasks || []),
    ...(ctx?.state?.directorCards || []),
  ];
  return planned.some(card => sourceIds.has(card.id) && card.fixedOwner === true);
}

// eslint-disable-next-line complexity
function buildAssignmentPatch(task, tasks, row, specialists, extraApproved, inheritedPaths, ctx) {
  const owner = row.owner || task.owner;
  const fixedViolation = isFixedOwnerTask(ctx, task) && owner !== task.owner;
  const knownOwners = new Set([
    ...tasks.map(item => item.owner),
    ...specialists,
    ...(ctx?.state?.taskPlan?.tasks || []).map(item => item.owner),
    ...(ctx?.state?.directorCards || []).map(item => item.owner),
    ...(ctx?.state?.taskLedger || []).map(item => item.owner),
  ].filter(Boolean));
  const unknownOwner = !knownOwners.has(owner);
  if (fixedViolation || unknownOwner) {
    throw Error('返工指派违反人员范围或固定负责人约束。');
  }
  return {
    owner,
    assignedOwner: Boolean(row.owner),
    ...repairScope(task, row.writePaths, extraApproved, inheritedPaths),
    instruction: String(row.instruction || '').slice(0, 500),
  };
}

// A repair card may be a temporary descendant of an original task.  During a
// repeated failure diagnosis the supervisor can correctly point at a sibling
// file owned by that original task, while the temporary card only contains the
// last file it touched.  Reconnect that scope through sourceTaskIds, but keep
// the original task plan as the authority.  Files outside that ancestry still
// require an explicit scope amendment and remain rejected.
function inheritedRepairPaths(ctx, task) {
  const sourceIds = new Set([task?.id, ...(task?.sourceTaskIds || [])].filter(Boolean));
  if (!sourceIds.size) return [];
  const planned = [
    ...(ctx?.state?.taskPlan?.tasks || []),
    ...(ctx?.state?.directorCards || []),
  ];
  return [...new Set(planned
    .filter(card => sourceIds.has(card.id))
    .flatMap(card => effectiveTaskWritePaths(card)))];
}

function attachUnassignedAmendments(assignments, selected, approvedByTask) {
  for (const [taskId, extraApproved] of approvedByTask.entries()) {
    if (assignments.has(taskId)) continue;
    const task = selected.find(t => t.id === taskId);
    assignments.set(taskId, {
      approvedAmendmentPaths: [...new Set([...(task.approvedAmendmentPaths || []), ...extraApproved])],
    });
  }
}

function validateAssignments(ctx, tasks, decision, specialists, roster) {
  const { selected, aliasToTaskId } = selectCards(tasks, decision);
  const reason = String(decision.reason || '').trim().slice(0, 1200);
  if (!reason) throw handoffError('主管没有提供诊断依据。');
  if (!Array.isArray(decision.assignments ?? [])) throw handoffError('返工指派必须是数组。');
  const approvedByTask = applyScopeAmendments(ctx, [...tasks,...roster], selected, decision.scopeAmendments, aliasToTaskId);
  const assignments = new Map();
  for (const row of decision.assignments || []) {
    const rawId = String(row?.taskId || '').trim();
    const resolvedId = aliasToTaskId.get(rawId) || rawId;
    const task = selected.find(t => t.id === resolvedId);
    if (!task || assignments.has(task.id)) throw handoffError('返工指派包含未知或重复任务。');
    const inherited = inheritedRepairPaths(ctx, task);
    assignments.set(task.id, buildAssignmentPatch(
      task,
      tasks,
      row,
      specialists,
      approvedByTask.get(task.id) || [],
      inherited,
      ctx,
    ));
  }
  attachUnassignedAmendments(assignments, selected, approvedByTask);
  return { reason, selected: selected.map(t => ({ ...t, ...assignments.get(t.id) })) };
}

async function independentAdvice(ctx, ask, input) {
  const peer = await ask(
    ctx,
    '作为独立诊断席，根据前几次返工和现有源码，提供不同的可验证假设、反例和建议负责人。若预载源码不全，先用只读工具（read/search/list/compare_source/test_log/inspect_failure）并行查证受测提交的跨模块代码，再返回 {action:"advise",reason}；确有权限或外部环境阻塞时才返回 {action:"hold",reason}。',
    input,
    true,
  );
  assertNoModelPolicyOverrides(peer);
  if (peer?.action !== 'advise' || !peer.reason) throw Error('联合诊断暂停。' + String(peer?.reason || '缺少独立意见').slice(0, 500));
  return String(peer.reason).slice(0, 1200);
}

const MAX_DIAGNOSIS_INSPECT_ROUNDS = 3;

async function resolveInspection(ctx, tasks, feedback, ask, prompt, input, decision, maxRounds = MAX_DIAGNOSIS_INSPECT_ROUNDS) {
  let current = decision;
  for (let round = 0; round < maxRounds; round += 1) {
    assertNoModelPolicyOverrides(current);
    if (current?.action !== 'inspect') return current;
    if (!Array.isArray(current.paths) || !current.paths.length || current.paths.length > 8)
      throw Error('主管查证范围无效。');
    const { more, blocked } = await runInspectStep(ctx, tasks, feedback, current.paths);
    const files = new Map([...(input.more || []), ...more].map(row => [row.file, row]));
    input.more = [...files.values()].slice(-16);
    if (blocked.length) input.blockedInspectPaths = blocked;
    const remaining = maxRounds - round - 1;
    const note = remaining > 0
      ? `\n已查证第 ${round + 1} 次（还可查证 ${remaining} 次），请据此完成指派、继续查证或 hold。不得返回空 writePaths 或重复指派同一任务。`
      : '\n已查证达到上限，请据此完成指派或 hold。不得重复 inspect、返回空 writePaths 或重复指派同一任务。';
    current = await ask(ctx, prompt + note, input);
  }
  assertNoModelPolicyOverrides(current);
  if (current?.action === 'inspect') throw Error('主管查证次数已达上限，未作返工指派。');
  return current;
}

function checkedHandoff({ctx,tasks,specialists,roster,input}, decision) {
  ctx.ac?.signal.throwIfAborted();
  assertNoModelPolicyOverrides(decision);
  if (input.head!==ctx.state.brownfield.headCommitSha) throw Error('诊断过程中候选版本已改变。');
  if (decision?.action==='recall') return recallByFile(ctx,roster,input,decision);
  const result=validateAssignments(ctx,tasks,decision || {},specialists,roster);
  checkRepairExtensions(ctx,roster,result.selected);
  return result;
}

function correctionPrompt(prompt,err) {
  if (err.code==='supervisor_handoff_invalid') return prompt+
    '\n上次交接未派工，核对 handoffRejection 和可选任务，按证据补正一次。证据不足先查证，确实受阻则 hold。';
  return prompt+'\n上一轮返工指派包含越界路径而被拒绝。核对 previousRejectedTaskId、previousRejectedPaths 和 handoffRejection。'+
    '只从对应原卡的 writePaths 中选择，或对未归属的非受保护文件提交有证据的 scopeAmendments，重新返回合法 JSON。';
}

function canCorrect(ctx,code) {
  if (code==='repair_scope_out_of_card') return true;
  return code==='supervisor_handoff_invalid' && ctx.run?.dispatchPolicy==='supervisor-v1' &&
    !ctx.graph?.failFast && ctx.run.enableAutoRework!==false;
}

async function validateOrCorrect(options, decision) {
  const {ctx,tasks,ask,input,diagnosisPrompt}=options;
  try {
    return checkedHandoff(options,decision);
  } catch (err) {
    if (!canCorrect(ctx,err?.code)) throw err;
    ctx.ac?.signal.throwIfAborted();
    const retryPrompt=correctionPrompt(diagnosisPrompt,err);
    ctx.tracer?.log?.('coding','warn','supervisor_handoff_rejected',err.message.slice(0,500));
    input.previousRejectedPaths=err.rejectedPaths;
    input.previousRejectedTaskId=err.taskId;
    input.handoffRejection={code:err.code,message:err.message.slice(0,900),priorReason:String(decision?.reason || '').slice(0,600)};
    const revision=await ask(ctx,retryPrompt,input);
    const revised=await resolveInspection(ctx,tasks,input.feedback,ask,retryPrompt,input,revision,1);
    return checkedHandoff(options,revised);
  }
}

async function runInspectStep(ctx, tasks, feedback, paths) {
  const valid = [];
  const blocked = [];
  for (const raw of paths) {
    const check = isInspectableRepoPath(raw);
    if (check.blocked) {
      if (check.code !== 'excluded_source_path') {
        throw Error(`主管诊断读取路径超出允许范围：${String(raw || '')}（${check.reason}）`);
      }
      blocked.push({ path: String(raw || ''), reason: check.reason });
    } else {
      valid.push(check.clean);
    }
  }
  const more = valid.length ? await inspectSources(ctx, tasks, feedback, valid) : [];
  return { more, blocked };
}

function diagnosisOptions(ctx,input,roster) {
  const notes=['可用 test_log 查找同版本日志，compare_source 对照基线与当前实现。只将工具输出当作诊断证据。只读调查请直接使用工具或 inspect，禁止用空写入卡派人查证。'];
  if (roster.length) {
    const visible=new Map(input.tasks.map(t=>[t.id,new Set(effectiveTaskWritePaths(t))]));
    input.recallRoster=roster.flatMap(t=>{
      const writePaths=effectiveTaskWritePaths(t).filter(file=>!visible.get(t.id)?.has(file));
      return writePaths.length ? [{id:t.id,owner:t.owner,writePaths}] : [];
    });
    notes.push('自动定位可能只命中测试卡。若查明根因属于其他实现卡，先用 read 核实候选源码，再返回 {action:"recall",files:["精确实现文件"],reason:"根因、修改目标和反例验证"}。文件必须在 tasks 或补充名单 recallRoster 中有唯一归属，平台按原负责人新建独立修复卡。补充名单仅用于 recall，不指定人员，不借用其他卡的权限。');
  }
  if (ctx.run?.dispatchPolicy==='supervisor-v1' && !input.independentAdvice && ctx.resolveDiagnosticReview &&
      !ctx.graph?.failFast && ctx.run.enableAutoRework!==false) {
    notes.push('需要另一种假设时可主动请求一次 {action:"consult",question:"需独立核查的问题"}。独立意见不能替代验收。');
    input.canConsult=true;
  }
  return notes.join('\n');
}

// One optional independent opinion, shared by initial diagnosis, inspection
// and correction. The reviewer cannot grant a repair or write permissions.
function withConsultation(ask) {
  return async (ctx,prompt,input)=>{
    const decision=await ask(ctx,prompt,input);
    assertNoModelPolicyOverrides(decision);
    if (decision?.action!=='consult' || !input.canConsult) return decision;
    input.consultQuestion=String(decision.question || '').trim().slice(0,600);
    if (!input.consultQuestion) throw Error('独立诊断需要明确的核查问题。');
    ctx.ac?.signal.throwIfAborted();
    input.canConsult=false;
    input.independentAdvice=await independentAdvice(ctx,ask,input);
    ctx.ac?.signal.throwIfAborted();
    return ask(ctx,prompt+'\n独立意见已返回，禁止再次 consult。',input);
  };
}

export async function diagnose(ctx, tasks, feedback, ask, roster=[]) {
  const { state } = ctx;
  const head = state.brownfield.headCommitSha;
  const specialists = state.directorSpecialists || [];
  const { prompt: diagnosisPrompt, activeDomainPacks } = buildDiagnosisPrompt(ctx, tasks, feedback);
  const input = {
    head,
    specialists,
    activeDomainPacks,
    feedback: feedback.slice(0, 9000),
    recent: state.recoveryLog?.slice(-4),
    tasks: tasks.map(({ id, title, owner, fixedOwner, writePaths, approvedAmendmentPaths, dependsOn }) => ({
      id,
      title,
      owner,
      fixedOwner,
      writePaths,
      ...(approvedAmendmentPaths?.length ? { approvedAmendmentPaths } : {}),
      dependsOn,
    })),
    sources: await inspectSources(ctx, tasks, feedback),
  };
  if (state.pendingRecovery?.joint || state.pendingRecovery?.occurrence >= 3) {
    input.independentAdvice = await independentAdvice(ctx, ask, input);
  }
  const options={ctx,tasks,specialists,ask:withConsultation(ask),input,roster,
    diagnosisPrompt:diagnosisPrompt+'\n'+diagnosisOptions(ctx,input,roster)};
  const initial=await options.ask(ctx,options.diagnosisPrompt,input);
  const decision=await resolveInspection(ctx,tasks,feedback,options.ask,options.diagnosisPrompt,input,initial);
  const result=await validateOrCorrect(options,decision);
  if (input.independentAdvice) result.reason += ' · 独立诊断建议：' + input.independentAdvice;
  return result;
}
