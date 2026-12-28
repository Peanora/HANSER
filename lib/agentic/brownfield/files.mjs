import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { decodeNativeChangePayload } from '../../runtime/binary-assets.mjs';
import { resolveInsideWorktree } from '../../runtime/git-worktree.mjs';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', '__pycache__', '.venv', 'venv', '.next', 'Library', 'Temp', 'Logs', 'obj', 'bin', 'UserSettings']);

function normalizeRelPath(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/\\/gu, '/')
    .replace(/^\.\/+/u, '')
    .replace(/\/+$/u, '');
}

/** @param {boolean | ReturnType<typeof import('../workflow/unity-write-scope.mjs').workerWriteScope>} [exact] */
export function isPathAllowed(candidatePath, allowedWritePaths, exact=false) {
  if (typeof exact === 'object' && exact) return exact.isAllowed(candidatePath);
  if(exact) return Boolean(allowedWritePaths?.includes(candidatePath));
  if (!Array.isArray(allowedWritePaths) || allowedWritePaths.length === 0) return true;
  const rel = normalizeRelPath(candidatePath);
  if (!rel) return false;
  return allowedWritePaths.some(rawRule => {
    const rule = normalizeRelPath(String(rawRule ?? '').replace(/\*+/gu, ''));
    if (!rule) return false;
    return rel === rule || rel.startsWith(`${rule}/`);
  });
}

function formatNumberedSnippet(text, target = '', maxLines = 80) {
  const lines = String(text ?? '').split(/\r?\n/u);
  let startIdx = 0;
  const firstToken = String(target ?? '')
    .split(/\r?\n/u)
    .map(l => l.trim())
    .find(l => l.length >= 4);
  if (firstToken) {
    const hit = lines.findIndex(line => line.includes(firstToken.slice(0, 24)));
    if (hit >= 0) startIdx = Math.max(0, hit - 10);
  }
  const endIdx = Math.min(lines.length, startIdx + maxLines);
  return {
    lineCount: lines.length,
    startLine: startIdx + 1,
    endLine: endIdx,
    numberedSnippet: lines
      .slice(startIdx, endIdx)
      .map((line, i) => `${startIdx + i + 1}: ${line}`)
      .join('\n'),
  };
}

/** @param {string} worktreePath @param {any} [options] */
export async function grepWorktreeFiles(worktreePath, { pattern = '', dir = '.', maxMatches = 40 } = {}) {
  const rawPattern = String(pattern ?? '').trim();
  if (!rawPattern) return { ok: false, error: 'pattern 不能为空。', matches: [] };
  const cap = Math.max(1, Math.min(100, Number(maxMatches) || 40));
  let regex = null;
  try {
    regex = new RegExp(rawPattern, 'u');
  } catch {
    regex = null;
  }
  const rootDir = resolveInsideWorktree(worktreePath, dir || '.');
  const matches = [];

  async function walk(absDir) {
    if (matches.length >= cap) return;
    const entries = await readdir(absDir, { withFileTypes: true });
    for (const entry of entries) {
      if (matches.length >= cap) break;
      if (SKIP_DIRS.has(entry.name)) continue;
      const childAbs = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        await walk(childAbs);
      } else if (entry.isFile()) {
        let content;
        try {
          content = await readFile(childAbs, 'utf8');
        } catch {
          continue;
        }
        if (content.includes('\0') || content.length > 512_000) continue;
        const rel = path.relative(worktreePath, childAbs).replace(/\\/gu, '/');
        const lines = content.split(/\r?\n/u);
        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i];
          const hit = regex ? regex.test(line) : line.includes(rawPattern);
          if (hit) {
            matches.push({ path: rel, line: i + 1, text: line.slice(0, 240) });
            if (matches.length >= cap) break;
          }
        }
      }
    }
  }

  await walk(rootDir);
  return { ok: true, pattern: rawPattern, matches, truncated: matches.length >= cap };
}

export async function listWorktreeFiles(worktreePath, relDir = '.') {
  const absDir = resolveInsideWorktree(worktreePath, relDir || '.');
  const entries = await readdir(absDir, { withFileTypes: true });
  return entries
    .filter(e => e.name !== '.git' && e.name !== 'node_modules')
    .map(e => ({ name: e.name, kind: e.isDirectory() ? 'dir' : 'file' }));
}

const MAX_BROWNFIELD_READ_LINES = 240;

const MAX_BROWNFIELD_READ_CHARS = 14_000;

export function sliceWorktreeFileContent(text, rawStart, rawEnd) {
  const lines = String(text ?? '').split(/\r?\n/u);
  const startLine = Number.isInteger(rawStart) && rawStart >= 1 ? Math.min(rawStart, Math.max(1, lines.length)) : 1;
  const reqEnd = Number.isInteger(rawEnd) && rawEnd >= startLine ? Math.min(rawEnd, lines.length) : lines.length;
  const maxEnd = Math.min(reqEnd, startLine + MAX_BROWNFIELD_READ_LINES - 1);
  const selected = [];
  let chars = 0;
  let endLine = startLine - 1;
  for (let i = startLine - 1; i < maxEnd; i += 1) {
    const line = lines[i];
    if (selected.length > 0 && chars + line.length + 1 > MAX_BROWNFIELD_READ_CHARS) break;
    selected.push(line);
    chars += line.length + 1;
    endLine = i + 1;
  }
  const truncated = endLine < reqEnd;
  return {
    totalLines: lines.length,
    startLine,
    endLine,
    content: selected.join('\n'),
    truncated,
    ...(truncated ? { nextStartLine: endLine + 1, hint: 'File output capped for context budget. Pass startLine/endLine or use grep_search.' } : {}),
  };
}

export async function applyWorktreeWriteFile(worktreePath, args, { allowedWritePaths, exactWrites, filesModified, tracer }) {
  if (!isPathAllowed(args.path, allowedWritePaths, exactWrites)) {
    return { ok: false, error: `写入路径「${args.path}」超出当前并行任务允许的 writePaths（${allowedWritePaths.join(', ')}）。` };
  }
  const abs = resolveInsideWorktree(worktreePath, args.path);
  await mkdir(path.dirname(abs), { recursive: true });
  const isBinary = args.encoding === 'base64' && typeof args.contentBase64 === 'string';
  await writeFile(abs, isBinary ? decodeNativeChangePayload(args) : String(args.content ?? ''), isBinary ? undefined : 'utf8');
  filesModified.add(normalizeRelPath(args.path));
  tracer?.log('coding', 'info', 'tool_write', `Worktree 写入${isBinary ? '二进制资产' : '文件'}：${args.path}`);
  return { ok: true, path: args.path };
}

async function applyLineRangeEdit(abs, prev, args, { filesModified, tracer }) {
  const lines = prev.split(/\r?\n/u);
  const start = Number(args.startLine);
  const end = Math.min(lines.length, Number(args.endLine));
  if (start > lines.length) {
    return { ok: false, error: `startLine (${start}) 超出文件总行数 (${lines.length})。`, ...formatNumberedSnippet(prev, '', 80) };
  }
  const replacementLines = String(args.replacement ?? '').split(/\r?\n/u);
  const nextLines = [...lines.slice(0, start - 1), ...replacementLines, ...lines.slice(end)];
  await writeFile(abs, nextLines.join('\n'), 'utf8');
  filesModified.add(normalizeRelPath(args.path));
  tracer?.log('coding', 'info', 'tool_edit', `Worktree 按行修改文件：${args.path} (L${start}-L${end})`);
  return { ok: true, path: args.path, mode: 'line_range', replacedLines: [start, end] };
}

export async function applyWorktreeEditFile(worktreePath, args, { allowedWritePaths, exactWrites, filesModified, tracer }) {
  if (!isPathAllowed(args.path, allowedWritePaths, exactWrites)) {
    return { ok: false, error: `编辑路径「${args.path}」超出当前并行任务允许的 writePaths（${allowedWritePaths.join(', ')}）。` };
  }
  const abs = resolveInsideWorktree(worktreePath, args.path);
  const prev = await readFile(abs, 'utf8');
  const target = String(args.target ?? '');
  if (target && prev.includes(target)) {
    await writeFile(abs, prev.replace(target, String(args.replacement ?? '')), 'utf8');
    filesModified.add(normalizeRelPath(args.path));
    tracer?.log('coding', 'info', 'tool_edit', `Worktree 局部修改文件：${args.path}`);
    return { ok: true, path: args.path, mode: 'exact' };
  }
  const start = Number(args.startLine);
  const end = Number(args.endLine);
  if (Number.isInteger(start) && Number.isInteger(end) && start >= 1 && end >= start) {
    return applyLineRangeEdit(abs, prev, args, { filesModified, tracer });
  }
  return {
    ok: false,
    error: `未在 ${args.path} 中找到精确匹配的目标片段；可参考下方带行号片段重试，或改用 startLine/endLine 行号替换。`,
    ...formatNumberedSnippet(prev, target, 80),
  };
}

export async function applyWorktreeDeleteFile(worktreePath, args, { allowedWritePaths, exactWrites, protectedPaths, filesModified, tracer }) {
  const rel = normalizeRelPath(args?.path);
  if (!rel) {
    return { ok: false, error: '删除路径不能为空。' };
  }
  if (!isPathAllowed(rel, allowedWritePaths, exactWrites)) {
    return { ok: false, error: `删除路径「${rel}」超出当前并行任务允许的 writePaths（${(allowedWritePaths || []).join(', ')}）。` };
  }
  if (Array.isArray(protectedPaths) && protectedPaths.length > 0 && isPathAllowed(rel, protectedPaths, false)) {
    return { ok: false, error: `删除路径「${rel}」属于受保护文件（protectedPaths），禁止删除。` };
  }
  const abs = resolveInsideWorktree(worktreePath, rel);
  try {
    await unlink(abs);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { ok: false, error: `待删除文件不存在：${rel}` };
    }
    throw error;
  }
  filesModified.add(rel);
  tracer?.log('coding', 'info', 'tool_delete', `Worktree 删除文件：${rel}`);
  return { ok: true, deleted: rel };
}
