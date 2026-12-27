import { validateProjectFiles } from '../../runtime/project-files.mjs';
import { normalizeWriteRule } from '../workflow/unity-write-scope.mjs';

const PLATFORM_READONLY_FILES = new Set([
  'package.json',
  'package-lock.json',
  'server.mjs',
  'src/server.js',
  'src/server.mjs',
  'start-here.md',
  '.env',
  '.env.example',
  '.gitignore',
]);

function isAllowedByPolicy(cleaned, filePolicy) {
  try {
    validateProjectFiles([{ path: cleaned, content: '' }], filePolicy);
    return true;
  } catch {
    return false;
  }
}

export function sanitizePlannedFilePath(rawPath, filePolicy = null) {
  if (typeof rawPath !== 'string') return null;
  let cleaned = rawPath.trim().replace(/\\/gu, '/').replace(/^\.\//u, '').replace(/^\/+/u, '');
  if (!cleaned || cleaned.includes('..')) return null;
  if (filePolicy) return isAllowedByPolicy(cleaned, filePolicy) ? cleaned : null;
  const lower = cleaned.toLowerCase();
  if (
    PLATFORM_READONLY_FILES.has(lower)
    || lower.startsWith('runtime/')
    || lower.startsWith('.platform/')
    || lower.startsWith('.git/')
    || lower.startsWith('.env')
    || /(?:^|\/)(?:\.env(?:\.|$)|\.git(?:\/|$)|\.codex(?:\/|$))/u.test(lower)
  ) {
    return null;
  }
  if (/^tests\/.+\.test\.js$/u.test(cleaned)) {
    cleaned = cleaned.replace(/\.test\.js$/u, '.test.mjs');
  }
  if (!/^(?:src\/|public\/|tests\/|migrations\/|docs\/|README\.md$)/u.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function sanitizeRepositoryPath(value) {
  if (typeof value !== 'string') return null;
  const file = normalizeWriteRule(value);
  if (!file || file.length > 1024 || /[<>:"|?*\u0000-\u001f]/u.test(file)) return null;
  const denied = /^(?:\.git|\.codex|\.platform|\.env(?:\..*)?|\.hanser(?:-.*)?|\.npmrc|node_modules)$/iu;
  if (file.split('/').some(part => !part || part.endsWith('.') || part.endsWith(' ') || denied.test(part))) return null;
  return file;
}

export function stackFilePolicy(stackProfile) {
  return stackProfile?.isLegacyNodeWeb ? null : stackProfile?.filePolicy ?? null;
}
