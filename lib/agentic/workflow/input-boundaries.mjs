import { includeSource } from '../../runtime/git-snapshot.mjs';
import { probeRevision } from '../../runtime/behavior-probe.mjs';

// Only infer a contract from a single explicit unary export and an unambiguous
// non-number clause. A range violation alone says nothing about other JS types.
const chineseClause = /^(?:传入|对)?非(?:数字|数值|number)(?:类型)?(?:值|输入)?(?:[、，,或及和 ]+(?:NaN|超范围|越界|小于\s*-?\d+|大于\s*-?\d+))*\s*(?:时|均|一律)?\s*抛出?\s*`?([a-zA-Z]{0,50}Error)`?[.！! ]*$/u;
const englishClause = /^[Tt]hrows? (?:a |an )?`?([a-zA-Z]{0,50}Error)`? (?:for|on) (?:all |any )?non-number(?:s| inputs?| values?)[.! ]*$/u;

export function nonNumberContract(requirements, changedFiles = []) {
  const text = String(requirements || '');
  const signatures = [...text.matchAll(/(?:导出函数|export\s+function)\s*`?([\w$]+)\(\s*[\w$]+\s*\)/gu)];
  if (signatures.length !== 1 || !Array.isArray(changedFiles)) return null;
  const [signature] = signatures;
  const name = signature[1];
  if (['constructor', 'prototype', '__proto__'].includes(name)) return null;
  const files = changedFiles.filter(file => /\.[cm]?js$/iu.test(file) && !/(?:^|\/)(?:tests?|__tests__|scripts)\/|\.(?:test|spec)\./iu.test(file));
  if (files.length !== 1 || !includeSource(files[0])) return null;
  const prefix = text.slice(0, signature.index).split('\n').pop();
  const target = prefix.match(/([\w./-]+\.[cm]?js)\b/u)?.[1];
  if (target && target.replace(/^\.\//u, '') !== files[0]) return null;
  const body = text.slice(signature.index + signature[0].length, signature.index + 600);
  if (/[\w$]+\s*\(|除外|例外|except\b/iu.test(body)) return null;
  const clauses = body.split(/[：:。；;\n]/u).map(line => line.trim().replace(/^[-*]\s*/u, ''));
  const errors = clauses.map(line => chineseClause.exec(line)?.[1] || englishClause.exec(line)?.[1]).filter(Boolean);
  if (errors.length !== 1 || clauses.filter(line => /Error\b/u.test(line)).length !== 1) return null;
  return { file: files[0], name, error: errors[0] };
}

export async function checkNonNumbers(ctx, contract, sandbox) {
  const bf = ctx.state.brownfield;
  bf.ok = false;
  // Numeric strings and boxed numbers are left out: "non-number" does not settle them.
  const kinds = ['Symbol', 'Object.create(null)', 'BigInt', 'undefined', 'null', 'boolean',
    'string', 'array', 'object', 'function'];
  const cases = kinds.map(inputKind => ({ ...contract, args: [], inputKind }));
  const commit = bf.headCommitSha;
  const results = await probeRevision({ repoPath: bf.worktreePath, commit, cases, signal: ctx.ac.signal, sandbox });
  ctx.tracer.registerArtifact({ nodeId: 'api_test', name: 'input-boundaries.json', title: '非数字输入检查',
    kind: 'json', content: JSON.stringify({ commit, contract, kinds, results }) });
  const failed = kinds.filter((_, i) => !results[i].passed);
  if (failed.length) throw Error(contract.file + ' ' + contract.name + ' 非数字输入未按要求抛出 ' +
    contract.error + '（' + failed.join(', ') + '），请从编码节点返工。');
  bf.ok = true;
  return ' 非数字输入检查通过 ' + kinds.length + ' 项。';
}
