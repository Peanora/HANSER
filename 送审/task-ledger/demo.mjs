import { createTaskStore as v1 } from './v1/src/store.mjs';
import { createTaskStore as v2 } from './v2/src/store.mjs';

function prepare(create) {
  const store = create();
  store.addTask({ id: 'T1', title: 'Alpha', priority: 'P0' });
  store.addTask({ id: 'T2', title: 'Beta', priority: 'P1' });
  store.updateStatus('T1', 'done');
  return store;
}

const oldVersion = prepare(v1);
const newVersion = prepare(v2);
const names = rows => rows.map(task => task.title).join('、') || '无';
console.log('V1  原查询返回的任务    ' + names(oldVersion.list()));
console.log('V2  原查询返回的任务    ' + names(newVersion.list()));
console.log('\nV2  新增查询的统计结果');
const groups = [['全部任务', {}], ['只看已完成', { status: 'done' }], ['只看进行中', { status: 'in_progress' }]];
console.table(groups.map(([筛选条件, filter]) => {
  const { items, totalCount, byStatus } = newVersion.listWithMeta(filter);
  return { 筛选条件, 任务: names(items), 总数: totalCount, 待办: byStatus.open, 进行中: byStatus.in_progress, 已完成: byStatus.done };
}));
