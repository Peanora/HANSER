export function boundedUnityScope(requirements) {
  if (typeof requirements!=='string' || !requirements || requirements.length>240) return false;
  const small=/最小|极简|简易原型|小原型|只(?:做|要|需|验证)|\b(?:minimal|tiny|small prototype|smoke test)\b/iu;
  const outOfScope=/完整|发布|打包|独立程序|多(?:人|场景|关卡|角色|端)|联机|联网|服务|存档|数据库|支付|登录|权限|外部|素材|导入|会议|评审|审查|审批|分工|并行|指定|待确认|高精度|写实|商业|安卓|移动端|交付包|\b(?:android|ios|multiplayer|webgl|windows|exe|deploy|standalone|network|assets?|review|server|auth|online|full)\b/iu;
  return small.test(requirements) && !outOfScope.test(requirements);
}

export function unityIntent(request) {
  if (typeof request !== 'string') return null;
  const text = request.normalize('NFKC');
  if (/(?:不用|不要|禁止|不使用|无需|不采用|without|no)\s*(?:用|使用)?\s*unity/iu.test(text)) return null;
  const explicit = /(?:^|[^a-z])unity(?:3d|[56])?(?![a-z])/iu.test(text);
  if (!explicit && /网页|浏览器|WebGL|godot|unreal|虚幻引擎|three\.js/iu.test(text)) return null;
  if (!explicit && !/(?:3D|2D|三维|二维|立体|平面).{0,32}(?:游戏|仿真|模拟器|模拟训练|交互演示)|(?:游戏|仿真|模拟器).{0,20}(?:3D|2D|三维|二维)/iu.test(text)) return null;
  return /(?:2D|二维|横版)/iu.test(text) ? '2d' : 'urp-blank';
}
