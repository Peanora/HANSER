import { constants, existsSync } from 'node:fs';
import { cp, lstat, mkdtemp, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resolveEffectiveExternalAssets, syncExternalAssetJunctions, unlinkNestedJunctions } from '../../runtime/external-asset-pool.mjs';
import { publishProof } from '../../runtime/incremental-verify-stage.mjs';
import { readProjectManifest } from '../../runtime/project-manifest.mjs';
import { publishVisualQa } from '../../runtime/visual-publisher.mjs';
import { visualFingerprints } from '../workflow/visual-qa-loop.mjs';

async function syncVisualQaFromProbe(probeDir, worktreePath, manifest, unchanged) {
  await publishProof(probeDir, worktreePath, manifest);
  await publishVisualQa(probeDir,worktreePath,unchanged);
}

function verifyCopyFilter(excluded) {
  const key = process.platform==='win32' ? file=>file.toLowerCase() : file=>file;
  const roots = new Set(excluded.map(file=>key(path.resolve(file))));
  return async src=>{
    // Reject links before cp descends. Declared mounts are recreated only after copying.
    if (roots.has(key(path.resolve(src)))) return false;
    if ((await lstat(src)).isSymbolicLink()) throw Error('Undeclared verify link: '+src);
    return true;
  };
}

export async function withEphemeralVerifyWorkspace(worktreePath, fn, publish = true) {
  const probeDir = await mkdtemp(path.join(os.tmpdir(), 'tf-bf-verify-'));
  const gitRoot = path.resolve(worktreePath, '.git');
  const nmRoot = path.resolve(worktreePath, 'node_modules');
  const skipTop = new Set(['visual-qa', 'Library', 'Temp', 'Logs', 'UserSettings', '.utmp', 'Saved', 'Intermediate', 'DerivedDataCache'].map(name => path.resolve(worktreePath, name)));
  let links = null;
  try {
    const manifest = await readProjectManifest(worktreePath);
    const mounts = await resolveEffectiveExternalAssets({ manifest });
    links = await syncExternalAssetJunctions(worktreePath, probeDir, mounts);
    await cp(worktreePath, probeDir, {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      filter: verifyCopyFilter([gitRoot,nmRoot,...skipTop,...links.skipResolvedPaths]),
    });
    if (existsSync(nmRoot)) {
      await symlink(nmRoot, path.join(probeDir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    }
    await links.remount();
    if (!publish) return await fn(probeDir, mounts);
    const prior = await visualFingerprints(probeDir);
    const out = await fn(probeDir, mounts);
    const unchanged = new Set((await visualFingerprints(probeDir)).filter(key=>prior.includes(key)).map(key=>key.slice(0,key.lastIndexOf('@'))));
    await syncVisualQaFromProbe(probeDir, worktreePath, manifest, unchanged);
    return out;
  } finally {
    if (links?.cleanup) await links.cleanup();
    await unlinkNestedJunctions(probeDir);
    await rm(probeDir, { recursive: true, force: true, maxRetries: 4 }).catch(() => {});
  }
}
