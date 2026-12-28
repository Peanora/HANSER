export const CODING_CAPABILITIES = Object.freeze([
  Object.freeze({
    id: 'frontend_visual',
    label: '前端与视觉',
    shortLabel: '前端视觉',
    description: '页面组件、样式布局、交互状态、UI/HUD 与视觉渲染。',
  }),
  Object.freeze({
    id: 'backend_systems',
    label: '后端与系统',
    shortLabel: '后端系统',
    description: '服务接口、核心业务逻辑、数据模型、持久化与系统模块。',
  }),
  Object.freeze({
    id: 'asset_pipeline',
    label: '美术与资源',
    shortLabel: '美术资源',
    description: '视觉资产、素材管线、材质着色器、场景与媒体资源。',
  }),
  Object.freeze({
    id: 'qa_verification',
    label: '测试与验证',
    shortLabel: '测试自检',
    description: '单元测试、回归用例、边界验证与编码阶段自测修复。',
  }),
]);

const capabilities = new Set(['frontend_visual', 'backend_systems', 'asset_pipeline', 'qa_verification', 'general']);
export const normalizeCapability = value => (capabilities.has(value) ? value : 'general');

const QA_PATH_RE = /(?:^|\/)(?:__tests__|tests?|specs?|e2e)\/|(?:Tests?\.cs|[._](?:test|spec)\.[cm]?[jt]sx?|(?:^|\/)test_[^/]+\.py|_test\.(?:go|py))$/iu;
const UNITY_CODE_PATH_RE = /(?:^|\/)assets\/(?:scripts|code|src|tests?)\//iu;
const ASSET_PATH_RE = /(?:^|\/)(?:art|textures?|sprites?|models?|audio|sounds?|music|materials?|shaders?|prefabs?|resources)\/|(?:\.(?:png|jpe?g|webp|svg|gif|ico|wav|ogg|mp3|fbx|glb|gltf|obj|mat|shader|hlsl|glsl|compute|anim|controller|asset|tres|tscn))$/iu;
const FRONTEND_PATH_RE = /(?:^|\/)(?:frontend|public|web|client|ui|hud|views?|pages?|components?|styles?)\/|(?:\.(?:html|css|scss|sass|less|tsx|jsx|vue|svelte))$/iu;
const FRONTEND_SCRIPT_HINT_RE = /(?:^|\/)(?:ui|hud|visual|render|camera|view|menu|panel|dialog|canvas)[^/]*\.[a-z]+$/iu;
const BACKEND_PATH_RE = /(?:^|\/)(?:server|backend|api|lib|src|services?|routes?|controllers?|db|database|migrations?|runtime|core|scripts)\/|^(?:server|app|index|db|auth)\.[cm]?[jt]s$|(?:\.(?:sql|py|go|rs|java|cs|cpp|c|h|hpp))$/iu;

function classifyWritePath(rawPath) {
  const file = String(rawPath || '').replaceAll('\\', '/').trim();
  if (!file) return 'other';
  if (QA_PATH_RE.test(file)) return 'qa';
  if (!UNITY_CODE_PATH_RE.test(file) && ASSET_PATH_RE.test(file)) return 'asset';
  if (FRONTEND_PATH_RE.test(file) || FRONTEND_SCRIPT_HINT_RE.test(file)) return 'frontend';
  if (BACKEND_PATH_RE.test(file)) return 'backend';
  return 'other';
}

function inferCapabilityFromText(text) {
  const value = String(text || '').trim();
  if (!value) return null;
  const matches = [];
  if (/美术|资产|素材|贴图|材质|着色器|音效|音频|shader|vfx|asset|art/iu.test(value)) matches.push('asset_pipeline');
  if (/前端|界面|视觉|样式|交互|页面|组件|\bui\b|\bux\b|\bhud\b|frontend|visual|render|camera/iu.test(value)) matches.push('frontend_visual');
  if (/后端|接口|服务|数据|存储|架构|系统|核心|物理|逻辑|引擎|backend|server|api|database|system|core/iu.test(value)) matches.push('backend_systems');
  if (matches.length === 1) return matches[0];
  if (matches.length === 0 && /\bqa\b|测试|自测|验收|回归|verify|test/iu.test(value)) return 'qa_verification';
  return null;
}

function taskFilesForInference(task) {
  if (Array.isArray(task.repairPaths) && task.repairPaths.length) return task.repairPaths;
  return Array.isArray(task.writePaths) ? task.writePaths : [];
}

function inferCapabilityFromPaths(files, owner) {
  const counts = { qa: 0, asset: 0, frontend: 0, backend: 0 };
  for (const file of files) {
    const bucket = classifyWritePath(file);
    if (Object.hasOwn(counts, bucket)) counts[bucket] += 1;
  }
  const implKinds = [
    counts.asset > 0 && 'asset_pipeline',
    counts.frontend > 0 && 'frontend_visual',
    counts.backend > 0 && 'backend_systems',
  ].filter(Boolean);
  if (implKinds.length === 1) return implKinds[0];
  if (implKinds.length > 1) return inferCapabilityFromText(owner) ?? 'general';
  return counts.qa > 0 ? 'qa_verification' : null;
}

export function inferTaskCapability(task) {
  if (!task || typeof task !== 'object') return 'general';
  const explicit = typeof task.capability === 'string' ? task.capability.trim() : '';
  if (capabilities.has(explicit)) return explicit;
  const files = taskFilesForInference(task);
  if (files.length) {
    const fromPaths = inferCapabilityFromPaths(files, task.owner);
    if (fromPaths) return fromPaths;
  }
  return inferCapabilityFromText(task.owner)
    ?? inferCapabilityFromText(`${task.title || ''} ${task.phase || ''}`)
    ?? 'general';
}

// Worker roles are scoped to this run. They confer no additional tools or file access.
export function specialists(rows,limit) {
  if (!Array.isArray(rows)) return [];
  return [...new Set(rows.filter(x=>typeof x==='string' && /^[\p{L}\p{N}（）() ·_-]{1,36}$/u.test(x)).map(x=>x.trim()).filter(Boolean))].slice(0,limit);
}

function partition(task,rows,owners) {
  if (!rows.length) return [task];
  const remaining=new Set(task.writePaths);
  const parts=[];
  for (const row of rows) {
    if (task.fixedOwner || !owners.has(row.owner) || !Array.isArray(row.paths) || !row.paths.length ||
        typeof row.goal!=='string' || !row.goal.trim()) throw Error('分派需使用在册人员、可调度的任务和明确的目标。');
    for (const file of row.paths) {
      if (!remaining.delete(file)) throw Error('主管拆分涉及重复或越界路径。');
    }
    const goal=row.goal.slice(0,480);
    parts.push({...task,id:task.id+'-D'+(parts.length+1),parentId:task.id,owner:row.owner,
      goal,title:goal.slice(0,100),reason:goal,writePaths:[...row.paths],suggestedFiles:[...row.paths]});
  }
  if (remaining.size) parts.unshift({...task,writePaths:[...remaining],suggestedFiles:[...remaining]});
  else {
    parts[0].id=task.id;
    delete parts[0].parentId;
  }
  return parts;
}

// Substitute a group for its parent in the execution DAG. Keep the reviewed plan intact.
export function delegate(tasks,rows,pool) {
  if (!rows?.length) return tasks;
  const owners=new Set([...tasks.map(t=>t.owner),...pool]);
  if (!Array.isArray(rows) || rows.length>12 || rows.some(r=>!tasks.some(t=>t.id===r?.taskId))) {
    throw Error('主管拆分必须引用现有任务。');
  }
  const groups=new Map(tasks.map(t=>[t.id,partition(t,rows.filter(r=>r.taskId===t.id),owners)]));
  const cards=[...groups.values()].flat();
  if (new Set(cards.map(c=>c.id)).size!==cards.length) throw Error('拆分后的任务编号冲突。');
  return cards.map(t=>({...t,dependsOn:(t.dependsOn || []).flatMap(id=>groups.get(id)?.map(p=>p.id) ?? [id])}));
}

export function saveDelegation(state,decision) {
  if (decision.specialists?.length) state.directorSpecialists=decision.specialists;
  if (decision.action!=='coding' || !decision.delegate?.length || state.brownfield) return;
  state.directorCards=delegate(state.taskPlan.tasks,decision.delegate,state.directorSpecialists || []);
}
