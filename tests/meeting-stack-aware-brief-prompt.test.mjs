import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import {
  MEETING_SEATS,
  buildKickoffMessages,
  buildMeetingModeratorMessages,
  buildMeetingSeatMessages,
} from '../lib/agentic/prompts/meeting.mjs';
import { runRequirementsMeeting } from '../lib/agentic/meeting.mjs';
import { meetingBlockers } from '../lib/agentic/requirements-context.mjs';

function buildBriefGamePrd(inScopeItem) {
  return {
    projectTitle: '黄昏遗迹平台跳跃',
    executiveSummary: '纯代码 Godot 4 黄昏遗迹 2D 跳跃与蹬墙试炼房。',
    roles: ['单人玩家'],
    nabcd: { need: '精准跳跃手感', approach: 'Godot 4 纯代码', benefit: '丝滑可控', competitors: '垂直切片聚焦', delivery: 'Godot 4 工程' },
    personas: [{ id: 'PER-001', name: '玩家', role: '单人玩家', background: '动作玩家', painPoints: ['手感僵硬'], goals: ['流畅通关'] }],
    scenarios: [{ id: 'SCN-001', personaId: 'PER-001', title: '跳跃与蹬墙试炼', context: '黄昏遗迹', steps: ['起跳', '蹬墙登顶'], expectedOutcome: '顺利通关', relatedPrdIds: ['PRD-001'] }],
    inScope: [inScopeItem],
    nonFunctionalRequirements: [{ id: 'NFR-001', category: 'performance', requirement: '稳定 60 FPS', metric: '60 FPS', testableClause: '无头自测 0 Error', relatedPrdIds: ['PRD-001'] }],
    outOfScope: ['多关卡养成系统'],
    decisions: [{ topic: '技术栈', resolution: '采用 Godot 4 纯代码', rationale: '与选中栈一致' }],
    critiqueResolutions: [],
    acceptanceCriteria: [{ id: 'AC-001', given: '玩家站在平台边缘', when: '离台 0.08s 内按跳', then: '成功起跳', relatedPrdIds: ['PRD-001'] }],
  };
}

function buildMockMeetingLlm({ prd, simulateLengthRetry = false, opposeQa = false, onModCall = null }) {
  return {
    model: 'mock-neon',
    baseUrl: 'http://mock.local',
    async chat({ purpose, maxOutputTokens }) {
      if (purpose.startsWith('meeting_seat_')) {
        return {
          content: JSON.stringify({
            stanceSummary: '聚焦单关卡垂直切片。',
            proposals: [{ topic: '核心机制', detail: '实现核心玩法闭环', sourceBasis: 'SRC-01', sourceIds: ['SRC-01'] }],
            risksAndQuestions: [],
            nonGoals: ['不引入第三方素材'],
          }),
          finishReason: 'stop',
        };
      }
      if (purpose === 'meeting_moderator_converge') {
        onModCall?.(maxOutputTokens);
        if (simulateLengthRetry) return { content: '{"projectTitle": "truncated', finishReason: 'length' };
        return { content: JSON.stringify(prd), finishReason: 'stop' };
      }
      if (purpose === 'meeting_moderator_converge_compact') {
        onModCall?.(maxOutputTokens);
        return { content: JSON.stringify(prd), finishReason: 'stop' };
      }
      if (purpose === 'meeting_vote_qa_engineer' && opposeQa) {
        return { content: JSON.stringify({ votes: [{ prdId: 'PRD-001', vote: 'oppose', reason: '原文未要求联机和公会，属于范围蔓延' }] }), finishReason: 'stop' };
      }
      if (purpose.startsWith('meeting_vote_')) {
        return { content: JSON.stringify({ votes: [{ prdId: 'PRD-001', vote: 'agree', reason: '符合垂直切片目标' }] }), finishReason: 'stop' };
      }
      return { content: JSON.stringify({ critiques: [] }), finishReason: 'stop' };
    },
  };
}

describe('Meeting stack awareness, brief-prompt consensus, and moderator compact retry', () => {
  const godotProfile = resolveProjectProfile({ archetypeId: 'web-game', stackId: 'godot4-3d-game' });
  const legacyProfile = resolveProjectProfile({ archetypeId: 'web-fullstack', stackId: 'node-zero-dep-web' });

  it('uses active stack contract instead of hardcoded Node.js 22 Web contract in seat, moderator, and kickoff prompts', () => {
    const req = '帮我用 Godot 4 纯代码做一款黄昏遗迹风格的 2D 横版平台跳跃小游戏，重点打磨跳跃和蹬墙手感，不要第三方素材。';
    const seatMsgs = buildMeetingSeatMessages({
      seat: MEETING_SEATS[1],
      requirements: req,
      stackProfile: godotProfile,
      sourceSegments: [{ id: 'SRC-01', text: req }],
    });
    assert.match(seatMsgs[0].content, /godot4-3d-game/u);
    assert.match(seatMsgs[0].content, /Vertical-Slice Game Convergence Rule/u);
    assert.doesNotMatch(seatMsgs[0].content, /Node\.js >= 22\.21/u);

    const modMsgs = buildMeetingModeratorMessages({
      requirements: req,
      stackProfile: godotProfile,
      sourceSegments: [{ id: 'SRC-01', text: req }],
      seatOutputs: [],
    });
    assert.match(modMsgs[0].content, /godot4-3d-game/u);
    assert.doesNotMatch(modMsgs[0].content, /Node\.js >= 22\.21/u);

    const kickoffMsgs = buildKickoffMessages({
      requirements: req,
      stackProfile: godotProfile,
      sourceSegments: [{ id: 'SRC-01', text: req }],
    });
    assert.match(kickoffMsgs[0].content, /godot4-3d-game/u);
    assert.match(kickoffMsgs[0].content, /experienceContract/u);

    const legacyMsgs = buildMeetingSeatMessages({
      seat: MEETING_SEATS[1],
      requirements: '做一个活动报名系统',
      stackProfile: legacyProfile,
      sourceSegments: [{ id: 'SRC-01', text: '做一个活动报名系统' }],
    });
    assert.match(legacyMsgs[0].content, /Node\.js >= 22\.21/u);
  });

  it('promotes unanimous brief-prompt elaborations without blocking, and recovers moderator length truncation via compact retry', async () => {
    const req = '帮我用 Godot 4 纯代码做一款黄昏遗迹风格的 2D 横版平台跳跃小游戏，重点打磨跳跃和蹬墙手感，不要第三方素材。';
    let modCalls = 0;
    const prd = buildBriefGamePrd({
      id: 'PRD-001',
      title: '2D 跳跃与蹬墙物理手感',
      priority: 'P0',
      personaIds: ['PER-001'],
      requirement: '实现土狼时间离地容错、落地预输入缓冲、短按/长按可变跳高以及贴墙缓滑与交替蹬墙反跳。',
      sourceBasis: 'SRC-01',
      sourceIds: ['SRC-01'],
    });
    const fakeLlm = buildMockMeetingLlm({
      prd,
      simulateLengthRetry: true,
      onModCall: maxOut => {
        modCalls += 1;
        assert.equal(maxOut, 24576);
      },
    });
    const result = await runRequirementsMeeting({
      llm: fakeLlm,
      requirements: req,
      stackProfile: godotProfile,
      enableCritiqueRound: false,
      enableConsensusVote: true,
    });
    assert.equal(modCalls, 2);
    assert.equal(result.prd.inScope[0].evidenceStatus, 'elaborated');
    assert.equal(result.prd.inScope[0].evidenceVerified, true);
    assert.deepEqual(meetingBlockers(result), []);
  });

  it('still blocks brief-prompt items when a seat votes oppose', async () => {
    const req = '帮我用 Godot 4 纯代码做一款 3D 魔法演武场小游戏，不要第三方素材。';
    const prd = buildBriefGamePrd({
      id: 'PRD-001',
      title: '多账号联机排行榜',
      priority: 'P0',
      personaIds: ['PER-001'],
      requirement: '搭建跨服联机排行榜与公会系统。',
      sourceBasis: 'SRC-01',
      sourceIds: ['SRC-01'],
    });
    const result = await runRequirementsMeeting({
      llm: buildMockMeetingLlm({ prd, opposeQa: true }),
      requirements: req,
      stackProfile: godotProfile,
      enableCritiqueRound: false,
      enableConsensusVote: true,
    });
    assert.notEqual(result.prd.inScope[0].evidenceStatus, 'elaborated');
    assert.ok(meetingBlockers(result).length > 0);
  });
});
