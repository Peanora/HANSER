import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  collectTestInventory,
  resolveNodePresentation,
  resolveVerificationProfile,
} from '../../lib/agentic/workflow/node-presentation.mjs';
import { resolveNodeSpecForContext } from '../../lib/agentic/workflow/node-registry.mjs';
import { currentTests } from '../../lib/agentic/reports/test-results.mjs';

describe('stack-aware verification node presentation', () => {
  it('classifies Unity brownfield archived run (V1 shape) as unity profile', () => {
    const unityRun = {
      executionMode: 'brownfield',
      brownfieldTechStack: 'Unity 6000.6.5f1 (URP 3D)',
      nodeTraces: {
        api_test: {
          status: 'passed',
          testCommand: 'node scripts/run-unity-tests.mjs',
          testSuite: { passed: 33, failed: 0, notRun: 0 },
        },
        e2e_test: { status: 'pending' },
      },
    };
    assert.equal(resolveVerificationProfile(unityRun), 'unity');

    const apiPres = resolveNodePresentation('api_test', unityRun);
    assert.equal(apiPres.label, '引擎验收');
    assert.equal(apiPres.title, '引擎独立验收');
    assert.equal(apiPres.applicable, true);
    assert.match(apiPres.purpose, /EditMode.*PlayMode.*Visual QA/u);

    const e2ePres = resolveNodePresentation('e2e_test', unityRun);
    assert.equal(e2ePres.applicable, false);
    assert.equal(e2ePres.phase, '不适用');
    assert.match(e2ePres.inapplicableReason, /PlayMode/u);

    const relPres = resolveNodePresentation('release', unityRun);
    assert.equal(relPres.label, '构建冷启');
    assert.equal(relPres.title, '独立构建与冷启复验');
  });

  it('classifies Web fullstack, Web API-only, CLI, Package, and generic Repository profiles accurately', () => {
    const webFull = {
      executionMode: 'greenfield',
      stackProfile: { stackId: 'react-fastapi-sqlite', verificationEngines: ['http', 'browser'] },
    };
    assert.equal(resolveVerificationProfile(webFull), 'web');
    assert.equal(resolveNodePresentation('api_test', webFull).label, '接口验收');
    assert.equal(resolveNodePresentation('e2e_test', webFull).applicable, true);
    assert.equal(resolveNodePresentation('e2e_test', webFull).label, '浏览器 E2E');

    const webApiOnly = {
      executionMode: 'greenfield',
      stackProfile: { stackId: 'fastapi-sqlite', verificationEngines: ['http'] },
    };
    assert.equal(resolveVerificationProfile(webApiOnly), 'web_api');
    assert.equal(resolveNodePresentation('e2e_test', webApiOnly).applicable, false);

    const cliRun = {
      executionMode: 'greenfield',
      stackProfile: { stackId: 'node-cli', verificationEngines: ['cli'] },
    };
    assert.equal(resolveVerificationProfile(cliRun), 'cli');
    assert.equal(resolveNodePresentation('api_test', cliRun).label, '命令验收');
    assert.equal(resolveNodePresentation('e2e_test', cliRun).applicable, false);

    const pkgRun = {
      executionMode: 'greenfield',
      stackProfile: { stackId: 'ts-sdk', verificationEngines: ['package'] },
    };
    assert.equal(resolveVerificationProfile(pkgRun), 'package');
    assert.equal(resolveNodePresentation('api_test', pkgRun).label, '包契约测');
    assert.equal(resolveNodePresentation('e2e_test', pkgRun).applicable, false);

    const genericRepo = {
      executionMode: 'brownfield',
      brownfieldTechStack: 'Node.js + Express',
    };
    assert.equal(resolveVerificationProfile(genericRepo), 'repository');
    assert.equal(resolveNodePresentation('api_test', genericRepo).label, '仓库测试');
    assert.equal(resolveNodePresentation('api_test', genericRepo).title, '仓库独立验收');
    assert.equal(resolveNodePresentation('e2e_test', genericRepo).applicable, false);
    assert.equal(resolveNodePresentation('release', genericRepo).label, '分支交付');
  });

  it('keeps brownfield e2e_test applicable when explicitly enabled in workflowGraph for a non-native web repo', () => {
    const brownfieldWebWithE2e = {
      executionMode: 'brownfield',
      brownfieldTechStack: 'React + Vite',
      workflowGraph: {
        nodes: [{ id: 'e2e_test', enabled: true }],
      },
    };
    assert.equal(resolveVerificationProfile(brownfieldWebWithE2e), 'repository');
    assert.equal(resolveNodePresentation('e2e_test', brownfieldWebWithE2e).applicable, true);
  });

  it('projects stack-aware layer names and omitted status in test-results currentTests()', () => {
    const unityRun = {
      executionMode: 'brownfield',
      brownfieldTechStack: 'Unity 6000.6.5f1',
      nodeTraces: {
        api_test: {
          status: 'passed',
          testCommand: 'node scripts/run-unity-tests.mjs',
          testSuite: {
            passed: 33,
            failed: 0,
            notRun: 0,
            cases: [{ name: 'EditMode: LedgerConservation', status: 'passed' }],
          },
        },
        e2e_test: { status: 'pending' },
      },
    };
    const snap = currentTests(unityRun);
    const apiLayer = snap.layers.find(l => l.id === 'api_test');
    const e2eLayer = snap.layers.find(l => l.id === 'e2e_test');
    const relLayer = snap.layers.find(l => l.id === 'release');
    assert.equal(apiLayer?.name, '引擎独立验收');
    assert.equal(e2eLayer?.name, '浏览器端到端（不适用）');
    assert.equal(e2eLayer?.omitted, true);
    assert.equal(relLayer?.name, '独立构建冷启');
  });

  it('collects white-box test commands, latest test documents, and grouped test source files', () => {
    const unityRun = {
      executionMode: 'brownfield',
      brownfieldTechStack: 'Unity 6000.6.5f1',
      nodeTraces: {
        api_test: { status: 'passed', testCommand: 'node scripts/run-unity-tests.mjs' },
        e2e_test: { status: 'pending' },
      },
      artifacts: [
        { name: 'test-plan.md', bytes: 14230 },
        { name: 'test-plan.v1.md', bytes: 14328 },
        { name: 'brownfield-test.log', bytes: 800 },
        { name: 'brownfield-test.v10.log', bytes: 1200 },
        { name: 'rtm-matrix.md', bytes: 50133 },
        { name: 'tested-candidate.v7.md', bytes: 463 },
      ],
      brownfieldDiff: {
        changedFiles: [
          'Assets/Tests/EditMode/NeonDistrictCoreTests/LedgerAndConfigTests.cs',
          'Assets/Tests/PlayMode/NeonDistrictUiIntegrationTests/FullEndToEndLoopPlayModeTests.cs',
          'Assets/Scripts/Core/Economy/AccountLedger.cs',
          'scripts/run-unity-tests.mjs',
        ],
      },
    };

    const inv = collectTestInventory(unityRun);
    assert.equal(inv.profile, 'unity');
    assert.deepEqual(inv.commands, ['node scripts/run-unity-tests.mjs']);
    assert.equal(inv.testDocuments.find(d => d.key === 'test-plan')?.name, 'test-plan.v1.md');
    assert.equal(inv.testDocuments.find(d => d.key === 'brownfield-test-log')?.name, 'brownfield-test.v10.log');
    assert.equal(inv.testSourceFiles.length, 3);
    assert.ok(inv.testSourceGroups.some(g => g.group.includes('EditMode')));
    assert.ok(inv.testSourceGroups.some(g => g.group.includes('PlayMode')));
    assert.equal(inv.inapplicableNotes.length, 1);

    const spec = resolveNodeSpecForContext('api_test', unityRun);
    assert.equal(spec?.title, '引擎独立验收');
    assert.equal(spec?.applicable, true);
  });
});
