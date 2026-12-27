const allowedStatuses = new Set(['open', 'in_progress', 'done']);

function requireText(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(field + ' is required');
  }
}

function requireStatus(status) {
  if (!allowedStatuses.has(status)) throw new Error('Invalid status');
}

export function createTaskStore() {
  const tasks = new Map();

  function addTask({ id, title, priority = 'P1', status = 'open' } = {}) {
    requireText(id, 'id');
    requireText(title, 'title');
    requireStatus(status);
    if (tasks.has(id)) throw new Error('Duplicate task id');
    tasks.set(id, { id, title, priority, status });
  }

  function updateStatus(id, status) {
    const task = tasks.get(id);
    if (!task) throw new Error('Task not found');
    requireStatus(status);
    task.status = status;
  }

  function list({ status, priority } = {}) {
    return [...tasks.values()]
      .filter(task => status === undefined || task.status === status)
      .filter(task => priority === undefined || task.priority === priority)
      .map(task => ({ ...task }));
  }

  // 先按 V1 的规则筛选，再统计同一列表，避免筛选后仍显示全局数字。
  function listWithMeta(filter = {}) {
    const items = list(filter);
    const byStatus = { open: 0, in_progress: 0, done: 0 };
    for (const task of items) byStatus[task.status] += 1;
    return { items, totalCount: items.length, byStatus };
  }

  return { addTask, updateStatus, list, listWithMeta };
}
