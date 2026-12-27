import type { Result } from './types';

type Json = Record<string, unknown>;
export type FileSet = Map<string, File>;
export type Proof = { name: string; status: Result; hash?: string; reason: string };
export type LocalImage = { name: string; blob: Blob; hash: string; verified: boolean };
export type LocalRecord = {
  id: string; run: string; project: string; title: string; label: string; commit: string; date: string;
  stack: string; kind: 'unity' | 'archive'; proofs: Proof[]; status: Result;
  experience: string; tests: string[]; suiteCounts: Record<string, string>; images: LocalImage[]; bytes: number; loaded: string;
  frame?: import('./frame').PlayerFrame;
  files: string[]; zipHash?: string; archiveVerified?: boolean;
};

const object = (v: unknown): Json => v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {};
const text = (v: unknown, max = 160) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const validHash = (v: unknown) => /^[a-f0-9]{64}$/iu.test(text(v)) ? text(v).toLowerCase() : '';
const validCommit = (v: unknown) => /^[a-f0-9]{40,64}$/iu.test(text(v)) ? text(v).toLowerCase() : '';
const nameOK = (s: string) => !!s && !/[:\\\x00-\x1f]/u.test(s) && !s.split('/').some(t => !t || t === '..' || t === '.');
const canRead = (file: File | undefined, max = 3000000): file is File => !!file && file.size <= max;
const proof = (name: string, ok: boolean | null, reason: string, hash?: string): Proof =>
  ({ name, status: ok === true ? 'passed' : ok === false ? 'failed' : 'unknown', reason, hash });

async function json(file?: File): Promise<Json> {
  if (!canRead(file)) return {};
  try { return object(JSON.parse((await file.text()).replace(/^\uFEFF/u, ''))); } catch { return {}; }
}

export async function fileHash(blob: Blob): Promise<string> {
  if (!crypto.subtle) throw new Error('请从本机控制器或安全连接进行摘要校验。');
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map(item => item.toString(16).padStart(2, '0')).join('');
}

async function verify(files: FileSet, name: string, expected: string, max = 12 * 1024 * 1024): Promise<Proof> {
  const file = files.get(name);
  if (!file) return proof(name, false, '缺少对应文件');
  if (!expected || !canRead(file, max)) return proof(name, null, !expected ? '没有预期摘要' : '文件较大，未读取');
  const hash = await fileHash(file);
  return proof(name, hash === expected, hash === expected ? '摘要匹配' : '摘要不一致', hash);
}

function identity(m: Json, kind: LocalRecord['kind']): LocalRecord {
  const run = text(m.runId);
  const project = text(m.projectId);
  const commit = validCommit(m.candidateCommit ?? m.commit);
  if (!run || run.length > 120 || (!commit && !validHash(m.sourceHash))) throw new Error('清单缺少运行编号或版本标识');
  return {
    id: kind + '/' + run + '/' + (commit || text(m.sourceHash)), run, project, commit, kind,
    title: text(m.title) || text(m.version) || '运行 ' + run.slice(0, 8), label: text(m.releaseTag ?? m.version, 60),
    date: text(m.archivedAt ?? m.createdAt ?? m.updated), stack: text(m.stack ?? object(m.appProfile).stackId) || '未记录',
    proofs: [], status: 'unknown', experience: '', tests: [], suiteCounts: {}, images: [], bytes: 0, loaded: new Date().toISOString(), files: [],
  };
}

function summaries(s: Json) {
  return Object.entries(s).filter(([, value]) => typeof value === 'string' || typeof value === 'number')
    .slice(0, 30).map(([key, value]) => key.slice(0, 50) + ' · ' + String(value).slice(0, 120));
}

async function sumsOf(file?: File) {
  const sums = new Map<string, string>();
  if (!canRead(file)) return sums;
  for (const line of (await file.text()).split(/\r?\n/u)) {
    const parsed = /^([a-f\d]{64})\s+\*?(.+)$/iu.exec(line.trim());
    if (parsed && nameOK(parsed[2])) sums.set(parsed[2], parsed[1].toLowerCase());
  }
  return sums;
}

async function addPicture(record: LocalRecord, files: FileSet, name: string, expected: string) {
  const file = files.get(name);
  if (!canRead(file, 5 * 1024 * 1024) || !nameOK(name) || !/\.png$/iu.test(name)) return;
  const buf = new DataView(await file.slice(0, 24).arrayBuffer());
  if (buf.byteLength < 24 || buf.getUint32(0) !== 0x89504e47 || buf.getUint32(4) !== 0x0d0a1a0a) return;
  const width = buf.getUint32(16);
  const height = buf.getUint32(20);
  if (buf.getUint32(12) !== 0x49484452 || !width || !height || width * height > 24000000) return;
  const hash = await fileHash(file);
  if (expected && hash !== expected) {
    record.proofs.push(proof(name, false, '图片与清单摘要不一致，已隐藏'));
    return;
  }
  if (name === 'first-frame.png' && expected) record.frame = { width, height };
  record.images.push({ name, hash, verified: !!expected, blob: new Blob([await file.arrayBuffer()], { type: 'image/png' }) });
}

function collectHashes(record: LocalRecord, manifest: Json, player: Json, sums: Map<string, string>) {
  const legacy = object(manifest.sha256);
  const resolve = (key: string, a: unknown, b: unknown) => {
    const values = [a, b, legacy[key], sums.get(key)].map(validHash).filter(Boolean);
    if (new Set(values).size > 1) record.proofs.push(proof(key + ' · 清单一致性', false, '不同凭据中的摘要互相冲突'));
    return values[0] || '';
  };
  return {
    zip: resolve('Windows.zip', manifest.windowsZipSha256, player.archiveSha256),
    frame: resolve('first-frame.png', manifest.firstFrameSha256, player.frameSha256),
    exe: resolve('Windows/Game.exe', manifest.windowsExeSha256, player.exeSha256),
  };
}

async function unityRelease(m: Json, files: FileSet) {
  const record = identity(m, 'unity');
  const receipt = await json(files.get('RELEASE-RECEIPT.json'));
  const player = await json(files.get('docs/windows-player.json'));
  const exp = await json(files.get('docs/release-unity-experience.json'));
  const runtime = await json(files.get('visual-qa/runtime-proof.json'));
  const sums = await sumsOf(files.get('SHA256SUMS.txt'));
  const match = receipt.candidateCommit === record.commit && receipt.runId === record.run && !!record.project && receipt.projectId === record.project;
  const ok = match && receipt.overallPassed === true && receipt.verdict === 'passed' && receipt.status === 'completed';
  record.status = ok ? 'passed' : 'failed';
  record.stack = 'Unity ' + text(m.unityVersion || player.version, 36);
  record.experience = exp.candidateCommit === record.commit ? text(exp.overallStatus) : 'unknown';
  record.tests = summaries(object(m.testsPassed));
  for (const suite of ['editMode', 'playMode']) {
    const count = text(object(m.testsPassed)[suite]).match(/^(\d+)\s*\/\s*(\d+)/u);
    if (count) record.suiteCounts[suite.toLowerCase()] = count[1] + '/' + count[2];
  }
  record.proofs.push(proof('发布凭据', ok, !match ? '项目、运行或候选不匹配' : ok ? '凭据记录交付通过' : '未取得通过凭据'));
  record.proofs.push(proof('窗口捕获记录', player.commit ? player.commit === record.commit && player.smoke === 'window-rendered' : null,
    '仅确认记录对应此候选，需另核对画面与实际操作'));
  const hashes = collectHashes(record, m, player, sums);
  record.zipHash = hashes.zip;
  for (const [file, expected] of [['Windows/Game.exe', hashes.exe], ['first-frame.png', hashes.frame]]) {
    record.proofs.push(await verify(files, file, expected));
  }
  for (const path of ['RELEASE-MANIFEST.json', 'RELEASE-RECEIPT.json', 'visual-qa/runtime-proof.json', 'docs/release-unity-experience.json']) {
    if (sums.has(path)) record.proofs.push(await verify(files, path, sums.get(path)!));
  }
  const zip = files.get('Windows.zip');
  record.bytes = zip?.size || 0;
  record.proofs.push(proof('Windows.zip', zip ? null : false, zip ? '可以单独校验大文件' : '缺少压缩包'));
  if (match && player.commit === record.commit) await addPicture(record, files, 'first-frame.png', hashes.frame);
  if (match && runtime.commitSha === record.commit && Array.isArray(runtime.screenshots)) {
    for (const name of runtime.screenshots.slice(0, 10)) {
      if (typeof name === 'string' && name.startsWith('visual-qa/')) await addPicture(record, files, name, sums.get(name) ?? '');
    }
  }
  record.files = [...files.keys()].filter(name => /^(docs|visual-qa)\//u.test(name)).slice(0, 200);
  return record;
}

async function archiveRelease(m: Json, files: FileSet) {
  if (!['hanser-agentic-delivery-v1', 'hanser-multistack-delivery-v2'].includes(text(m.format)) || !Array.isArray(m.files)) throw new Error('无法识别交付清单格式');
  const record = identity(m, 'archive');
  if (!m.files.length || m.files.length > 3000) throw new Error('清单文件数不在可检查范围内');
  const seen = new Set<string>();
  for (const entry of m.files) {
    const row = object(entry);
    const name = text(row.path, 480);
    if (!nameOK(name) || name !== row.path || seen.has(name)) throw new Error('清单路径重复或无效');
    seen.add(name);
    const proof = await verify(files, name, validHash(row.sha256));
    record.proofs.push(proof);
    record.bytes += files.get(name)?.size || 0;
  }
  record.files = [...seen];
  const acceptance = await json(files.get('delivery/acceptance.json'));
  const accepted = record.proofs.find(p => p.name === 'delivery/acceptance.json');
  const bound = !!record.commit && acceptance.candidateCommit === record.commit && validHash(m.sourceHash) &&
    acceptance.sourceHash === m.sourceHash && accepted?.status === 'passed';
  const ok = acceptance.status === 'passed' && object(acceptance.review).openBlockingIssues === 0;
  if (bound) record.status = ok ? 'passed' : 'failed';
  record.proofs.push(proof('交付验收记录', bound ? ok : null, bound ? '已核对候选、源文件清单摘要和验收报告' : '缺少验收报告或同版摘要'));
  for (const name of ['http', 'browser']) {
    const suite = object(acceptance[name]);
    if (typeof suite.passed === 'number' && typeof suite.failed === 'number') {
      record.tests.push((name === 'http' ? 'HTTP' : '浏览器') + ' · 通过 ' + suite.passed + '，失败 ' + suite.failed);
    }
  }
  const extras = [...files.keys()].filter(f => !seen.has(f) && f !== 'delivery/manifest.json');
  if (extras.length) record.proofs.push(proof('清单外文件', null, '另有 ' + extras.length + ' 个文件未列入检查范围'));
  return record;
}

export async function parseRelease(files: FileSet) {
  if (files.has('RELEASE-MANIFEST.json')) return unityRelease(await json(files.get('RELEASE-MANIFEST.json')), files);
  if (files.has('delivery/manifest.json')) return archiveRelease(await json(files.get('delivery/manifest.json')), files);
  throw new Error('未找到可识别的 HANSER 原始交付清单。');
}

export function splitReleases(input: File[]) {
  const roots = new Set<string>();
  for (const file of input) {
    const name = file.webkitRelativePath;
    for (const suffix of ['/RELEASE-MANIFEST.json', '/delivery/manifest.json']) {
      if (name.endsWith(suffix)) roots.add(name.slice(0, -suffix.length + 1));
    }
  }
  if (!roots.size) throw new Error('请选择含 RELEASE-MANIFEST.json 或 delivery/manifest.json 的解压目录。');
  if (roots.size > 32) throw new Error('每批最多读取 32 个发布目录。');
  return [...roots].sort().map(root => new Map(input.filter(f => f.webkitRelativePath.startsWith(root))
    .map(f => [f.webkitRelativePath.slice(root.length), f])));
}

export async function verifyZip(record: LocalRecord, files: FileSet) {
  const check = await verify(files, 'Windows.zip', record.zipHash || '', 512 * 1024 * 1024);
  if (check.status === 'unknown') check.reason = '缺少预期摘要或大于浏览器校验上限 512 MB';
  return { ...record, proofs: record.proofs.map(p => p.name === 'Windows.zip' ? check : p),
    archiveVerified: check.status === 'passed' };
}
