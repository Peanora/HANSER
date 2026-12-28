import { readProjectManifest } from './project-manifest.mjs';
import { resolveEffectiveExternalAssets } from './external-asset-pool.mjs';
import { createHash } from 'node:crypto';
import { lstat, readdir, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// Fingerprint only host-approved, mounted sources. Never follow nested links.
// Unity still validates and reimports changed content on every verification.
export async function probeCacheRoot(mounts, dataDir) {
  const configured = process.env.HANSER_UNITY_CACHE_ROOT ?? process.env.TASKFLOW_UNITY_CACHE_ROOT;
  if (configured === '' || configured === '0') return null;
  const root = configured ?? path.join(dataDir || os.tmpdir(), 'hanser-unity-probes');
  if (!path.isAbsolute(root)) return null;
  if (!mounts?.length) return root;
  const digest = createHash('sha256');
  let count = 0;
  async function visit(dir, depth) {
    if (depth > 32) throw Error('asset depth');
    const entries = await readdir(dir);
    for (const name of entries.sort()) {
      if (++count > 100_000) throw Error('asset limit');
      const file = path.join(dir, name);
      const st = await lstat(file);
      if (st.isSymbolicLink()) throw Error('nested asset link');
      digest.update(JSON.stringify([depth,name,st.size,st.mtimeMs,st.ctimeMs]));
      if (st.isDirectory()) await visit(file, depth+1);
      else if (!st.isFile()) throw Error('asset entry');
    }
  }
  try {
    for (const {mount,source} of mounts) {
      const dir = await realpath(source);
      digest.update(JSON.stringify([mount,dir]));
      await visit(dir,0);
    }
    return path.join(root, digest.digest('hex').slice(0,32));
  } catch {
    // Unavailable fingerprint means a cold diagnostic, never stale results.
    return null;
  }
}

// Separate diagnostic and acceptance artifacts. Neither lane reuses a test verdict.
export async function verificationCacheRoot(mounts, dataDir) {
  const root = await probeCacheRoot(mounts, dataDir);
  return root && path.join(root, 'verification-v1');
}

export async function projectVerificationCacheRoot(repoPath, dataDir) {
  const manifest=await readProjectManifest(repoPath);
  return verificationCacheRoot(await resolveEffectiveExternalAssets({manifest}),dataDir);
}
