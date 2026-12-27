import assert from 'node:assert/strict';
import test from 'node:test';
import { startDevelopment } from '../frontend/desktop/startDevelopment.ts';

const initial = {
  id: 'p',
  source: { filename: '需求.md', content: '原需求' },
  sourceVersion: { revision: 'r1', generation: 0 },
};
const ticket = { turnId: 't', ticket: 'test-ticket' };
const selection = { targetId: 'local', executor: 'native' };

function scenario({ project = initial, afterWrite, repo = { repoPath: 'repo', sourceCommit: 'abc' } } = {}) {
  const events = [];
  let current = project;
  const api = {
    async getProject(id) {
      events.push(['read', id]);
      return { project: current };
    },
    async updateSource(id, revision, generation, filename, content) {
      events.push(['write', id, revision, generation, filename, content]);
      current = afterWrite ?? {
        id, source: { filename, content }, currentSourceRevision: 'r2', sourceGeneration: 1,
      };
    },
    async inspectGitRepo(dir, options) {
      events.push(['inspect', dir, options]);
      return { repo };
    },
    async startRun(id, payload) {
      events.push(['start', id, payload]);
      return { run: { id: 'run' } };
    },
  };
  const desktop = async (op, payload) => {
    events.push([op, payload]);
    return ticket;
  };
  function launch(options) {
    return startDevelopment(api, desktop, {
      projectId: 'p',
      setProject: value => events.push(['display', value.source.content]),
      modelSelection: selection,
      template: 'standard',
      text: '新要求',
      ...options,
    });
  }
  const direct = (overrides = {}) => launch({
    mode: 'direct', proposalId: 't', workflow: true, nodeId: 'n',
    setPreparingUnity: value => events.push(['unity', value]),
    ...overrides,
  });
  const manual = (overrides = {}) => launch({
    mode: 'manual', useRepo: false, approval: false, adaptive: false, fullMeeting: false, ...overrides,
  });
  return { events, direct, manual };
}

test('direct launch verifies the changed source before initializing Unity and binds the same revision to the ticket and run', async () => {
  const { events, direct } = scenario();
  const content = '原需求\n\n本次补充要求\nUnity 2D';
  const result = await direct({ dir: 'dir', template: 'fast', text: 'Unity 2D' });
  assert.equal(result.run.id, 'run');
  assert.deepEqual(events, [
    ['read', 'p'], ['display', '原需求'], ['write', 'p', 'r1', 0, '需求.md', content],
    ['read', 'p'], ['display', content],
    ['unity', true], ['inspect', 'dir', { autoInit: true, bootstrapRequest: content }], ['unity', false],
    ['assistant', {
      projectId: 'p', id: 't', verb: 'prepareDevelopment', folder: 'dir', revision: 'r2', generation: 1,
      mode: 'brownfield', nodeId: 'n', adaptive: false, template: 'standard',
      modelSelection: selection, requirePrdApproval: false, targetRepoPath: 'repo', sourceCommit: 'abc',
    }],
    ['start', 'p', {
      expectedSourceRevision: 'r2', expectedSourceGeneration: 1, assistantTicket: ticket,
      modelUsageConfirmed: true, modelSelection: selection, workflowTemplate: 'standard',
      requirePrdApproval: false, executionMode: 'brownfield', targetRepoPath: 'repo', sourceCommit: 'abc',
    }],
  ]);
});

test('direct greenfield enables adaptation only for standard workflows and omits manual options', async () => {
  for (const template of ['fast', 'standard']) {
    const { direct, events } = scenario();
    await direct({ template });
    assert.equal(events.at(-2)[1].adaptive, template === 'standard');
    const payload = events.at(-1)[2];
    assert.equal(payload.workflowTemplate, template);
    assert.equal(payload.requirePrdApproval, false);
    assert.equal('preparationMode' in payload, false);
    assert.equal('continueIndependent' in payload, false);
  }
});

test('manual proposal honors stage approval and independent tasks while keeping the folder out of repo inspection', async () => {
  const { manual, events } = scenario();
  const stagePolicy = { origin: 'custom' };
  await manual({
    dir: 'dir', workflow: true, proposalId: 't', nodeId: 'n', priorEngineering: true,
    stagePolicy, independentIds: ['other'], fullMeeting: true, adaptive: true,
  });
  assert.deepEqual(events.map(([op]) => op), ['read', 'display', 'write', 'read', 'display', 'assistant', 'start']);
  assert.deepEqual(events[2], ['write', 'p', 'r1', 0, '需求.md', '新要求']);
  assert.deepEqual(events.at(-2)[1], {
    projectId: 'p', id: 't', verb: 'prepareDevelopment', folder: 'dir', revision: 'r2', generation: 1,
    mode: 'greenfield', nodeId: 'n', stagePolicy, continueIndependent: true, independentIds: ['other'],
    adaptive: true, template: 'standard', versionId: undefined, modelSelection: selection, requirePrdApproval: true,
  });
  assert.deepEqual(events.at(-1)[2], {
    expectedSourceRevision: 'r2', expectedSourceGeneration: 1, assistantTicket: ticket,
    stagePolicy, continueIndependent: true, independentIds: ['other'], workflowVersionId: undefined,
    modelUsageConfirmed: true, modelSelection: selection, workflowTemplate: 'standard',
    preparationMode: 'deliberate', requirePrdApproval: true,
  });
});

test('manual start without a proposal never edits the source or implicitly requests a ticket', async () => {
  const { manual, events } = scenario();
  await manual({ approval: true });
  assert.deepEqual(events.map(([op]) => op), ['read', 'display', 'start']);
  const payload = events.at(-1)[2];
  assert.equal(payload.requirePrdApproval, true);
  assert.equal(payload.preparationMode, 'efficient');
  assert.equal(payload.expectedSourceGeneration, 0);
});

test('manual pinned workflow defers approval to the version and skips preparation mode', async () => {
  const { manual, events } = scenario();
  await manual({ workflow: true, proposalId: 't', versionId: 'v1', approval: true });
  assert.equal(events.at(-2)[1].versionId, 'v1');
  const payload = events.at(-1)[2];
  assert.equal(payload.workflowVersionId, 'v1');
  assert.equal(payload.requirePrdApproval, undefined);
  assert.equal('preparationMode' in payload, false);
});

test('manual repo start and fast mode preserve their own approval rules', async () => {
  const repo = scenario();
  await repo.manual({ dir: 'dir', useRepo: true, approval: true });
  assert.deepEqual(repo.events[2], ['inspect', 'dir', { autoInit: true, bootstrapRequest: '原需求' }]);
  const payload = repo.events.at(-1)[2];
  assert.equal(payload.executionMode, 'brownfield');
  assert.equal(payload.requirePrdApproval, true);
  assert.equal('preparationMode' in payload, false);
  const fast = scenario();
  await fast.manual({ template: 'fast', approval: true });
  assert.equal(fast.events.at(-1)[2].requirePrdApproval, false);
  assert.equal('preparationMode' in fast.events.at(-1)[2], false);
});

test('a conversation replaces its source and ignores only CRLF or surrounding whitespace changes', async () => {
  const project = { ...initial, source: { filename: '会话.md', text: 'a\r\nb' } };
  const { direct, events } = scenario({ project });
  await direct({ text: ' a\nb ', workflow: false });
  assert.deepEqual(events.map(([op]) => op), ['read', 'display', 'unity', 'unity', 'start']);
  const changed = scenario({ project });
  await changed.manual({ proposalId: 't', text: 'a b' });
  assert.deepEqual(changed.events[2], ['write', 'p', 'r1', 0, '需求.md', 'a b']);
});

test('both paths stop before repository initialization or ticket creation when source verification fails', async () => {
  for (const mode of ['direct', 'manual']) {
    const missing = scenario({ project: { ...initial, sourceVersion: undefined } });
    const conflict = scenario({ afterWrite: initial });
    const settings = { dir: 'dir', useRepo: true, workflow: true, proposalId: 't' };
    await assert.rejects(missing[mode](settings), /缺少会话版本/);
    assert.deepEqual(missing.events.map(([op]) => op), ['read', 'display']);
    await assert.rejects(conflict[mode](settings), /需求已变化/);
    assert.deepEqual(conflict.events.map(([op]) => op), ['read', 'display', 'write', 'read', 'display']);
  }
});
