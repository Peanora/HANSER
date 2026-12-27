import { unityApiWarning } from '../domain-packs/unity.mjs';
import { referencedEvidencePaths } from '../referenced-evidence.mjs';

export function resolveNodeFeedback(ctx, nodeId) {
  const targeted = ctx.reworkFeedbackByNode?.[nodeId];
  if (targeted) return targeted;
  return ctx.startFromNodeId === nodeId ? ctx.humanFeedback || null : null;
}

export function appendFeedbackBlock(requirements, heading, feedback) {
  return feedback ? `${requirements}\n\n## ${heading}\n${feedback}` : requirements;
}

export function resolveDesignReviewFindings(designReview) {
  if (!designReview) return [];
  if (Array.isArray(designReview.blockingFindings) && designReview.blockingFindings.length) {
    return designReview.blockingFindings;
  }
  if (designReview.verdict === 'pass' || designReview.incomplete) return [];
  const failedItems = (designReview.checklist || [])
    .filter(c => c.status === 'fail')
    .map(c => ({ id: c.id, title: c.item, detail: c.evidence, target: 'planning' }));
  return failedItems.length
    ? failedItems
    : [
        {
          id: 'DRF-01',
          title: '前置设计评审待修订',
          detail: designReview.summary || '请按评审意见修订计划。',
          target: 'planning',
        },
      ];
}

export function withEngineContext(ctx, requirements) {
  const profile = ctx.state.repositoryProfile;
  if (!ctx.state.unityBootstrap && profile?.engine !== 'unity') return requirements;
  requirements += '\n' + unityApiWarning;
  if (profile?.minimalPrototype) {
    if (profile.prototypeSurface)
      requirements +=
        '\n3D 模板含 Assets/Resources/MinimalSurface.mat。运行时基本体用 Resources.Load<Material>("MinimalSurface") 赋给 Renderer.sharedMaterial，颜色用 MaterialPropertyBlock，避免独立构建剥离着色器。';
    return (
      requirements +
      '\n使用 Unity 6 模板入口和既有输入后端。严格遵守原文限定的内容，使用内置几何体。' +
      '运行时初始化需幂等，入口场景首次加载和重新加载都应可用。保留原有测试和断言。' +
      'Unity 6 可能关闭场景重载。运行时生成物体时用 AfterSceneLoad 初始化当前场景并保留 sceneLoaded 重载处理。编辑器直接点 Play 和显式加载场景都应生效。' +
      '若运行时创建、缩放或移动碰撞体，首次读取物理边界前在初始化末尾调用 Physics.SyncTransforms()，不要每帧调用。' +
      '测试程序集不能直接引用默认 Assembly-CSharp，使用 Unity 公共 API 观察行为，必要时通过受检反射读取状态。' +
      '交互测试应通过 PlayMode 真实输入事件验证可见结果，使用现有批处理输入设置。测试由宿主在集成提交上完整运行。'
    );
  }
  if (profile?.productKind === 'interactive_game') {
    requirements +=
      '\n按任务范围落实体验条款：角色轮廓易辨、场景地标清楚，采用用户语言（中文需求用中文）的可点击界面和入门引导，镜头平滑有阻尼、操作有反馈，调试面板默认收起。用 PlayMode 实测输入与结果。';
  }
  if (!ctx.state.unityBootstrap) return requirements + '\nUnity C#，沿用现有渲染管线和测试入口。';
  return (
    requirements +
    '\n\n工程约束（不改变需求范围）\n' +
    '目标是 Unity 6 URP 工程，使用 C#，确保构建入口场景可运行。Node.js 仅启动测试。' +
    'Unity 6 可能启用 DisableSceneReload（EnterPlayModeOptions=3），编辑器点 Play 时不会触发 SceneManager.sceneLoaded；运行时入口引导脚本必须同时挂 [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)] 并做好幂等初始化，确保点 Play 绝不黑屏。' +
    '对输入驱动的交互，约定输入采样、逻辑响应和可观察状态的帧顺序。批处理测试需经过真实输入链，分别验证事件到达和业务状态变化，失败时给出各阶段数据，不能直接调用业务方法替代输入验收。' +
    '长链路 PlayMode 端到端测试（如场景巡视、载具/战斗/多终端连续流程）应使用错误汇总列表（Soft Assert：把各子阶段位移/蹲起/碰撞/界面/截图失败原因逐项收集到 List<string> failures，最后统一 Assert.IsEmpty），禁止在第一个子断言处早退隐匿后续缺陷。' +
    '模板的场景加载测试只证明工程可用，请按需求补充实际行为测试，保留既有断言和验收入口。'
  );
}

export function pinnedPaths(ctx, review = false) {
  const paths = referencedEvidencePaths({
    requirements: ctx.requirements,
    existingPaths: ctx.state.brownfield?.inspection?.existingPaths,
    memory: ctx.state.supervisorMemory,
    extra: [...(ctx.requestedSources || []), ...((review && ctx.state.verificationPaths) || [])],
  });
  return paths.length ? (review ? paths.slice(0, 16) : paths) : undefined;
}
