import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskStore as v1 } from '../v1/src/store.mjs';
import { createTaskStore as v2 } from '../v2/src/store.mjs';

function twoTasks(create) {
  const store = create();
  store.addTask({ id: 'T1', title: 'Alpha', priority: 'P0' });
  store.addTask({ id: 'T2', title: 'Beta', priority: 'P1' });
  store.updateStatus('T1', 'done');
  return store;
}

for (const [label, create] of [['V1', v1], ['V2', v2]]) {
  test(label + ' 只接受非空编号和标题，拒绝重复编号', () => {
    const store = create();
    assert.throws(() => store.addTask({ id: ' ', title: 'X' }));
    assert.throws(() => store.addTask({ id: 'T2', title: '' }));
    store.addTask({ id: 'T1', title: 'Alpha' });
    assert.throws(() => store.addTask({ id: 'T1', title: 'Dup' }));
    assert.deepEqual(store.list(), [{ id: 'T1', title: 'Alpha', status: 'open', priority: 'P1' }]);
  });

  test(label + ' 状态更新和失败后数据保留', () => {
    const store = twoTasks(create);
    assert.throws(() => store.updateStatus('T1', 'invalid_status'));
    assert.throws(() => store.updateStatus('T3', 'open'));
    assert.deepEqual(store.list({ status: 'done' }).map(t => t.id), ['T1']);
    store.updateStatus('T2', 'in_progress');
    assert.equal(store.list({ status: 'in_progress' })[0].id, 'T2');
  });

  test(label + ' 按状态、优先级和组合条件筛选', () => {
    const store = twoTasks(create);
    assert.deepEqual(store.list({ priority: 'P0' }).map(t => t.id), ['T1']);
    assert.deepEqual(store.list({ status: 'done', priority: 'P1' }), []);
    assert.equal(store.list({ status: 'open', priority: 'P1' })[0].id, 'T2');
  });

  test(label + ' 修改返回数组或其中的任务不会改变原数据', () => {
    const store = twoTasks(create);
    const copy = store.list();
    copy[0].status = 'open';
    copy.pop();
    assert.equal(store.list().length, 2);
    assert.equal(store.list()[0].status, 'done');
  });
}

test('V2 保持 V1 查询返回格式并新增统计接口', () => {
  const before = twoTasks(v1);
  const after = twoTasks(v2);
  assert.equal(before.listWithMeta, undefined);
  assert.equal(typeof after.listWithMeta, 'function');
  for (const filter of [{}, { priority: 'P1' }, { status: 'done' }, { status: 'in_progress' }]) {
    assert.deepEqual(after.list(filter), before.list(filter));
    assert.deepEqual(after.listWithMeta(filter).items, before.list(filter));
  }
});

test('V2 未筛选时共两条，一条待办，一条已完成', () => {
  const store = twoTasks(v2);
  const result = store.listWithMeta();
  assert.equal(result.totalCount, 2);
  assert.deepEqual(result.byStatus, { open: 1, in_progress: 0, done: 1 });
});

test('V2 只看已完成时总数为一，待办数为零', () => {
  const result = twoTasks(v2).listWithMeta({ status: 'done' });
  assert.equal(result.totalCount, 1);
  assert.deepEqual(result.items.map(task => task.id), ['T1']);
  assert.deepEqual(result.byStatus, { open: 0, in_progress: 0, done: 1 });
});

test('V2 空列表和无匹配条件均返回完整的零值统计', () => {
  const empty = { items: [], totalCount: 0, byStatus: { open: 0, in_progress: 0, done: 0 } };
  assert.deepEqual(v2().listWithMeta(), empty);
  assert.deepEqual(twoTasks(v2).listWithMeta({ status: 'done', priority: 'P1' }), empty);
});

test('V2 状态变更后，筛选结果与统计同步更新', () => {
  const store = twoTasks(v2);
  const before = store.listWithMeta();
  store.updateStatus('T2', 'in_progress');
  assert.equal(store.listWithMeta({ status: 'open' }).totalCount, 0);
  assert.deepEqual(store.listWithMeta().byStatus, { open: 0, in_progress: 1, done: 1 });
  assert.equal(before.byStatus.open, 1);
  assert.equal(before.items[1].status, 'open');
});
