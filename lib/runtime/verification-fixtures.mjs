import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';

const bundles = new Map();
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Only the host can register inputs. Never resolve source paths or digests from candidate files.
export function registerVerificationFixtures(worktree, { name, pin, files }) {
  const key = path.resolve(worktree);
  if (bundles.has(key)) throw Error('Verification fixtures already registered');
  if (!/^[A-Za-z0-9_-]{1,64}$/u.test(name) || !/^[A-Z][A-Z0-9_]{0,64}_MANIFEST_SHA256$/u.test(pin))
    throw Error('Invalid verification fixture identifier');
  const copies = new Map();
  for (const [file, { bytes, sha256 }] of Object.entries(files)) {
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99}\.json$/u.test(file)) throw Error('Invalid fixture filename');
    const data = Buffer.from(bytes);
    if (digest(data) !== sha256) throw Error('Verification fixture digest mismatch: '+file);
    copies.set(file, { data, sha256 });
  }
  const manifest = copies.get('manifest.json');
  if (!manifest) throw Error('Missing verification fixture manifest');
  const bundle = { name, pin, copies, hash:manifest.sha256 };
  bundles.set(key,bundle);
  return () => { if (bundles.get(key) === bundle) bundles.delete(key); };
}

export function fixtureDigest(worktree,repoPath=undefined) {
  return lookupBundle(worktree,repoPath)?.hash ?? null;
}

function lookupBundle(worktree,repoPath) {
  return (worktree && bundles.get(path.resolve(worktree))) || (repoPath && bundles.get(path.resolve(repoPath)));
}

async function fixtureWorkspace(key,stage,repoPath) {
  const root = await realpath(stage);
  if (!path.relative(await realpath(key),root) || path.relative(stage,root) ||
      (repoPath && !path.relative(await realpath(repoPath),root)))
    throw Error('Verification fixtures require an isolated workspace');
  return root;
}

export async function withVerificationFixtures(worktree, stage, verify, repoPath=undefined) {
  const key = path.resolve(worktree);
  const bundle = lookupBundle(key,repoPath);
  if (!bundle) return verify({});
  const root = await fixtureWorkspace(key,stage,repoPath);
  const parent = path.join(root,'TestData');
  // Exclusive creation also rejects directory links or data staged by the candidate.
  await mkdir(parent);
  const dir = path.join(parent,bundle.name);
  await mkdir(dir);
  for (const [file,{data}] of bundle.copies)
    await writeFile(path.join(dir,file),data,{flag:'wx'});
  const result = await verify({[bundle.pin]:bundle.hash});
  for (const [file,{sha256,data}] of bundle.copies) {
    const target = path.join(dir,file);
    const stat = await lstat(target);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size !== data.length ||
        path.relative(target,await realpath(target)) || digest(await readFile(target)) !== sha256)
      throw Error('Verification fixture changed: '+file);
  }
  return result && typeof result.ok === 'boolean' ? {...result,fixtureManifestSha256:bundle.hash} : result;
}
// A newly supplied historical input can resolve an inconclusive suite. This
// only selects a full recheck; a new successful execution is still required.
function candidateBundle(candidate) {
  return lookupBundle(candidate?.worktreePath,candidate?.inspection?.repoPath);
}

export function canRecheckFixtureGap(candidate) {
  const result = candidate?.testResult;
  const bundle = candidateBundle(candidate);
  if (!bundle || result?.ok !== false || !result.actualExecuted || result.timedOut ||
      !candidate.headCommitSha || result.commitSha !== candidate.headCommitSha ||
      result.worktreePath !== candidate.worktreePath || result.fixtureManifestSha256 === bundle.hash ||
      result.skipSaveReason !== 'invalid_test_xml') return false;
  const suites = [...String(result.stdout).matchAll(/^\[unity-tests\] (?:EditMode|PlayMode) total=(\d+) passed=(\d+) failed=(\d+) skipped=(\d+)\s*$/gmu)];
  return suites.every(m=>Number(m[3])===0 && Number(m[4])===0)
    && suites.some(m=>Number(m[1]) > Number(m[2]));
}
