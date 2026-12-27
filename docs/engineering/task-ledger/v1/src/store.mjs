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

  return { addTask, updateStatus, list };
}
