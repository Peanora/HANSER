import { parse } from 'acorn';
import { evalConst, UNKNOWN } from '../http-semantic-static.mjs';

// Translate the two existing consumer formats into data. Never execute a
// model-supplied command, use stdout as a verdict, or infer checks from imports.
function literal(node) {
  const value = evalConst(node, new Map());
  if (value === UNKNOWN || value === undefined || value instanceof RegExp) throw Error('需要固定的 JSON 输入与预期值');
  return value;
}

function legacyCall(stmt, assertions) {
  const call = stmt.expression;
  const method = call?.callee;
  if (call?.type === 'CallExpression' && method?.type === 'MemberExpression' && !method.computed
    && assertions.has(method.object.name) && ['equal', 'strictEqual', 'deepEqual', 'deepStrictEqual'].includes(method.property.name)) {
    return call.arguments;
  }
  return legacyExitCheck(stmt);
}

function legacyExitCheck(stmt) {
  const fail = stmt.consequent?.expression;
  if (stmt.type === 'IfStatement' && stmt.test.operator === '!==' && !stmt.alternate &&
    fail?.callee?.object?.name === 'process' && fail.callee.property?.name === 'exit' && fail.arguments[0]?.value === 1) {
    return [stmt.test.left, stmt.test.right];
  }
  throw Error('需要直接断言公开接口的实际返回值');
}

export function readLegacyConsumer(script, pkg) {
  const { body } = parse(script || '', { ecmaVersion: 'latest', sourceType: 'module' });
  const exports = new Map();
  const assertions = new Set();
  const cases = [];
  for (const stmt of body) {
    if (stmt.type === 'ImportDeclaration') {
      for (const s of stmt.specifiers) {
        if (stmt.source.value === pkg) exports.set(s.local.name, s.imported?.name ?? 'default');
        if (stmt.source.value === 'node:assert/strict') assertions.add(s.local.name);
      }
      continue;
    }
    const [actual, expected] = legacyCall(stmt, assertions);
    const symbol = exports.get(actual?.callee?.name);
    if (!symbol || actual.type !== 'CallExpression') throw Error('没有调用被测包的公开函数');
    cases.push({ name: 'consumer ' + symbol + ' #' + (cases.length + 1), symbol,
      args: actual.arguments.map(literal), expected: literal(expected) });
  }
  return cases;
}

export function validConsumer(c) {
  return typeof c?.name === 'string' && c.name.trim() && /^[a-zA-Z_$][\w$]*$/u.test(c.symbol)
    && Array.isArray(c.args) && Object.hasOwn(c, 'expected') && c.expected !== undefined;
}
