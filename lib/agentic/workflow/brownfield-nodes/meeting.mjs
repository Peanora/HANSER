import { digestText } from '../../context.mjs';
import { runRequirementsMeeting } from '../../meeting.mjs';
import { buildMeetingAudit, buildMeetingHandoff, registerMeetingArtifacts } from '../../nodes/meeting-evidence.mjs';
import { mergeExperienceContract } from '../../spec/experience-contract.mjs';
import { captureRequirements } from '../../spec/intake.mjs';
import { resolveNodeFeedback } from './requirements-context.mjs';

function buildBrownfieldMeetingOptions(ctx) {
  const { resolveLlm, requirements, startFromNodeId, humanFeedback, state, graph, tracer, ac } = ctx;
  const prevMeeting = state.meeting || {};
  const draft = startFromNodeId === 'meeting' && !humanFeedback?.trim() ? state.meetingDraft : null;
  return {
    llm: resolveLlm('spec'),
    compactKickoff: state.preparationPolicy?.mode === 'compact',
    repositoryProfile: state.repositoryProfile,
    requirements,
    meetingDraft: draft,
    saveMeetingDraft: async value => {
      state.meetingDraft = value;
      await ctx.saveMeetingDraft?.();
    },
    revisionFeedback: draft?.revisionFeedback ?? resolveNodeFeedback(ctx, 'meeting') ?? state.directorInstructions?.meeting,
    previousPrd: prevMeeting.prd || null,
    parentBaselineId: prevMeeting.baseline?.baselineId || null,
    round: (prevMeeting.round || 0) + 1,
    enableCritiqueRound: graph.enableCrossCritique !== false,
    tracer,
    signal: ac.signal,
  };
}

function resolveRepositoryMeeting(ctx, discussion, source) {
  const { state, graph, tracer, requirements } = ctx;
  delete state.meetingDecision;
  const gate = graph.nodes?.find(n => n.id === 'meeting');
  if (gate?.requireHumanApproval || gate?.kind === 'human_gate') return discussion;
  const audit = buildMeetingAudit(source, discussion);
  if (!audit.blockers.length) return discussion;
  // Keep disputed model claims out of the scope supplied to design and coding.
  const original = captureRequirements(requirements);
  if (!original.prd.inScope.length) throw Error('原文缺少可执行的需求条款。');
  const reason = '会议存在争议，主管按项目原始需求继续，争议稿仅供复核。';
  state.meetingDecision = {
    reason,
    blockers: audit.blockers,
    round: audit.round,
    sourceHash: original.baseline.sourceHash,
  };
  tracer.registerArtifact({
    nodeId: 'meeting',
    stageId: 'meeting',
    kind: 'json',
    name: 'meeting-dispute.json',
    title: '会议争议与主管处理依据',
    content: JSON.stringify({ decision: state.meetingDecision, audit }, null, 2),
  });
  tracer.log('meeting', 'warn', 'original_scope', reason);
  const note = [reason, '原文 SHA-256 ' + original.baseline.sourceHash];
  return {
    ...original,
    round: audit.round,
    receipts: discussion.receipts,
    usage: discussion.usage,
    minutesMarkdown: [discussion.minutesMarkdown, ...note].join('\n\n'),
    prdMarkdown: ['# 需求基线', ...note, requirements].join('\n\n'),
  };
}

function skipDiscussion(ctx) {
  const gate = ctx.graph.nodes?.find(n => n.id === 'meeting');
  const prototype =
    ctx.state.repositoryProfile?.minimalPrototype &&
    !ctx.state.meeting &&
    !resolveNodeFeedback(ctx, 'meeting') &&
    !ctx.state.directorInstructions?.meeting;
  return (
    (prototype || ctx.run?.workflowTemplate === 'fast') &&
    ctx.run.requirePrdApproval === false &&
    !gate?.requireHumanApproval &&
    gate?.kind !== 'human_gate'
  );
}

function captureFastMeeting(ctx) {
  delete ctx.state.meetingDecision;
  const meeting = captureRequirements(ctx.requirements);
  const criteria = meeting.prd.inScope.flatMap(item => {
    const match = /^\s*(?:[-*•]\s*)?(EXP-\d{2,})\s*[：:–—-]\s*(.+)/iu.exec(item.requirement);
    return match ? [{ id: match[1], outcome: match[2] }] : [];
  });
  const experienceContract = mergeExperienceContract(ctx.state.experienceContract, { criteria }) || { criteria: [] };
  const prd = { ...meeting.prd, experienceContract };
  const prdHash = digestText(JSON.stringify(prd));
  return {
    ...meeting,
    prd,
    prdHash,
    baseline: { ...meeting.baseline, sha256: prdHash },
    experienceContract,
    sourceHash: meeting.baseline.sourceHash,
    skippedDiscussion: true,
  };
}

export async function execMeetingNode(ctx) {
  const { state, graph, tracer, receipts } = ctx;
  const fast = skipDiscussion(ctx);
  const discussion = fast ? captureFastMeeting(ctx) : await runRequirementsMeeting(buildBrownfieldMeetingOptions(ctx));
  const source = { workflowGraph: graph, effectiveRequirements: ctx.requirements };
  const meeting = fast ? discussion : resolveRepositoryMeeting(ctx, discussion, source);
  delete state.meetingDraft;
  state.meeting = meeting;
  for (const receipt of meeting.receipts) if (!receipts.includes(receipt)) receipts.push(receipt);
  registerMeetingArtifacts(tracer, meeting);
  const meetingAudit = buildMeetingAudit(source, meeting);
  const summary = fast
    ? '快速流程已登记原始需求，跳过讨论与表决。'
    : state.meetingDecision?.reason ||
      '第 ' +
        meetingAudit.round +
        ' 轮需求会议形成 ' +
        meeting.prd.inScope.length +
        ' 条需求、' +
        meetingAudit.critiques.length +
        ' 条质疑。';
  tracer.finishNode('meeting', {
    summary,
    meetingAudit: { ...meetingAudit, skippedDiscussion: fast },
    handoffToNext: buildMeetingHandoff(source, meeting, summary),
  });
}
