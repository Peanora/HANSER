import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePresentationProfile } from '../lib/agentic/spec/presentation-spec.mjs';
import { presentationFindings } from '../lib/agentic/spec/presentation-guards.mjs';
import { compileStagePlan } from '../lib/agentic/workflow/stage-plan.mjs';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';

test('resolvePresentationProfile returns none for headless Chinese wording and non-UI stack profiles', () => {
  const p5Prompt = '开发一个命令行账单清洗、核销与对账 CLI 工具（无需 Web 界面或 HTTP 服务），使用 Node.js/TypeScript 实现。';
  assert.equal(resolvePresentationProfile({ requirements: p5Prompt }), 'none');
  const cliProfile = resolveProjectProfile({ archetypeId: 'cli-tool', stackId: 'node-ts-cli' });
  assert.equal(resolvePresentationProfile({ requirements: '处理订单并输出网页报告摘要', stackProfile: cliProfile }), 'none');
  const sdkProfile = resolveProjectProfile({ archetypeId: 'sdk-library', stackId: 'ts-npm-sdk' });
  assert.equal(resolvePresentationProfile({ requirements: '促销规则引擎 SDK', stackProfile: sdkProfile }), 'none');
});

test('compileStagePlan preserves scenarioIds, experienceIds, and milestone for presentationGuards DR-P08', () => {
  const spec = {
    title: 'Dual Blind Journal',
    summary: 'Academic workflow',
    persistenceRequired: true,
    requirements: [{ id: 'REQ-001', title: 'Submit paper', description: 'Author submits manuscript' }],
    presentationSpec: {
      version: 1,
      profile: 'standard',
      surfaces: [{ id: 'main', kind: 'page', purpose: 'portal', experienceIds: ['EXP-01'] }],
      stateToViewBindings: [{ stateRef: 'papers', surfaceId: 'main', observableResult: 'list', experienceIds: ['EXP-01'] }],
      scenarios: [{
        id: 'SCN-001',
        milestone: 'M1',
        experienceIds: ['EXP-01'],
        preconditions: ['signed in'],
        actions: ['submit'],
        expectedObservations: ['receipt shown'],
        requiredEvidence: ['screenshot'],
      }],
    },
  };
  const compiled = compileStagePlan({
    spec,
    policy: { enabled: true, maxDevelopers: 2, startWhen: 'quick', stages: [] },
    parsed: {
      stages: [{ goal: 'MVP', contract: 'POST /api/papers returns receiptId' }],
      tasks: [{
        id: 'TASK-001',
        stageIndex: 0,
        title: 'Build submission MVP',
        owner: '开发01',
        requirementIds: ['REQ-001'],
        scenarioIds: ['SCN-001'],
        experienceIds: ['EXP-01'],
        milestone: 'M1',
        writePaths: ['src/app.mjs', 'public/index.html', 'tests/app.test.mjs'],
        acceptance: ['EXP-01 submitting paper shows receiptId in portal'],
      }],
    },
  });
  assert.deepEqual(compiled.tasks[0].scenarioIds, ['SCN-001']);
  assert.deepEqual(compiled.tasks[0].experienceIds, ['EXP-01']);
  assert.equal(compiled.tasks[0].milestone, 'M1');
  const findings = presentationFindings({ spec, taskPlan: compiled }, null);
  assert.equal(findings.filter(f => f.id === 'DR-P08').length, 0);
});

test('compileStagePlan supports non-legacy CLI stackProfile without requiring public/index.html', () => {
  const cliProfile = resolveProjectProfile({ archetypeId: 'cli-tool', stackId: 'node-ts-cli' });
  const spec = {
    title: 'Billing CLI',
    summary: 'CSV reconciliation tool',
    persistenceRequired: false,
    requirements: [{ id: 'REQ-001', title: 'Parse CSV', description: 'Parse dirty CSV' }],
  };
  const compiled = compileStagePlan({
    spec,
    stackProfile: cliProfile,
    policy: { enabled: true, maxDevelopers: 2, startWhen: 'quick', stages: [] },
    parsed: {
      stages: [{ goal: 'CLI MVP', contract: 'node src/cli.mjs --orders a.csv' }],
      tasks: [{
        id: 'TASK-001',
        stageIndex: 0,
        title: 'CLI core',
        owner: '开发01',
        requirementIds: ['REQ-001'],
        writePaths: ['src/cli.mjs', 'tests/cli.test.mjs'],
        acceptance: ['node src/cli.mjs exits 0 on valid input'],
      }],
    },
  });
  assert.equal(compiled.tasks.length, 1);
  assert.deepEqual(compiled.tasks[0].writePaths, ['src/cli.mjs', 'tests/cli.test.mjs']);
});
