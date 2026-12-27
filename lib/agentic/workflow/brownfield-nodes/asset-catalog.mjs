import {
  discoverLocalAssetPoolLibraries,
  formatExternalAssetCatalogPrompt,
  mountExternalAssets,
  resolveEffectiveExternalAssets,
  scanExternalAssetCatalog,
} from '../../../runtime/external-asset-pool.mjs';
import { readProjectManifest } from '../../../runtime/project-manifest.mjs';

async function recordLocalLibraries(ctx, manifest) {
  const profile = ctx.state.repositoryProfile;
  const relevant =
    ['unreal', 'unity'].includes(profile?.engine) ||
    profile?.productKind === 'interactive_game' ||
    Boolean(process.env.HANSER_EXTERNAL_ASSETS_DIR);
  if (!relevant || manifest?.externalAssets?.length || ctx.state.localAssetPoolDiscovery) return;
  const { pools, libraries } = await discoverLocalAssetPoolLibraries();
  if (pools.length) ctx.state.localAssetPoolDiscovery = { pools, localAssetLibraries: libraries.slice(0, 40) };
}

export async function prepareAssetCatalog(ctx, worktreePath = null) {
  const { state, graph } = ctx;
  const root = graph?.targetRepoPath;
  if (!root || (!worktreePath && state.externalAssetCatalog)) return;
  const manifest = state.onboarding?.manifest || (await readProjectManifest(root));
  const mounts = await resolveEffectiveExternalAssets({ manifest, repositoryProfile: state.repositoryProfile });
  if (!worktreePath) await recordLocalLibraries(ctx, manifest);
  state.evidenceMounts = mounts;
  if (!mounts.length) return;
  const active = worktreePath ? (await mountExternalAssets(worktreePath, mounts)).mounted : mounts;
  state.externalAssetCatalog = await scanExternalAssetCatalog(worktreePath || root, active, { query: ctx.requirements });
}

export function withAssetCatalog(ctx, requirements) {
  const block = formatExternalAssetCatalogPrompt(ctx.state.externalAssetCatalog);
  return block ? requirements + '\n\n' + block : requirements;
}
