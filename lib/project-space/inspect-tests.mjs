import { parse } from 'acorn';

// Static hints only. Never run a supplied test here, and never classify an
// unrecognised assertion framework as a failed delivery.
function visit(root, callback) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node?.type) continue;
    if (callback(node) === false) continue;
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value) if (child?.type) stack.push(child);
      } else if (value?.type) stack.push(value);
    }
  }
}

function callee(node) {
  const names = [];
  let part = node?.callee;
  while (part?.type === 'MemberExpression') {
    names.unshift(part.property.name || part.property.value);
    part = part.object;
  }
  return [part?.name, ...names].filter(Boolean).join('.');
}

function isConstantAssertion(name, args, source) {
  const [a, b] = args;
  if (['assert', 'assert.ok', 'ok'].includes(name)) return a?.type === 'Literal' && !!a.value;
  if (!/^(?:assert\.)?(?:equal|strictEqual|deepEqual|deepStrictEqual)$/u.test(name)) return false;
  if (!a || !b || !['Identifier', 'Literal', 'ThisExpression'].includes(a.type)) return false;
  return source.slice(a.start, a.end) === source.slice(b.start, b.end);
}

function inspectBody(body, source) {
  let assertions = 0;
  let trivial = 0;
  let custom = false;
  visit(body, n => {
    if (n.type === 'ThrowStatement') custom = true;
    if (n.type !== 'CallExpression') return;
    const name = callee(n);
    if (!/^(?:assert(?:\.|$)|expect(?:\.|$)|t\.(?:is|ok|equal|throws|true|false|assert)|(?:strictEqual|deepStrictEqual|ok)$)/u.test(name)) return;
    assertions++;
    if (isConstantAssertion(name, n.arguments, source)) trivial++;
  });
  if (assertions && assertions === trivial) return '只找到恒真或自比较断言';
  if (!assertions && !custom) return '没有识别到断言，请核对自定义验证函数';
  return '';
}

export function inspectScript(name, text) {
  const result = { name, cases: 0, warnings: [], parsed: false };
  if (!/\.[cm]?js$/iu.test(name) || text.length > 220000) return result;
  let tree;
  try { tree = parse(text, { ecmaVersion: 'latest', sourceType: name.endsWith('.cjs') ? 'script' : 'module', locations: true }); }
  catch { return result; }
  result.parsed = true;
  const titles = new Set();
  visit(tree, node => {
    if (node.type !== 'CallExpression') return;
    const call = callee(node);
    if (!/^(?:test|it)(?:\.(?:only|skip|todo|fixme))?$/u.test(call)) return;
    result.cases++;
    const title = node.arguments[0]?.value;
    const callback = node.arguments.find(arg => ['ArrowFunctionExpression', 'FunctionExpression'].includes(arg.type));
    const warn = reason => result.warnings.push({ line: node.loc.start.line, title: String(title ?? '动态用例').slice(0, 180), reason });
    if (call.includes('.')) warn('有选择性执行标记 ' + call);
    if (title && titles.has(title)) warn('存在同名用例，请核对是否覆盖不同场景');
    if (title) titles.add(title);
    if (!callback) return;
    const reason = inspectBody(callback.body, text);
    if (reason) warn(reason);
    return false;
  });
  result.warnings = result.warnings.slice(0, 80);
  return result;
}
