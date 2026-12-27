import { crc32 } from '../../lib/core/zip.mjs';
import type { FileSet } from './local-releases';

// The platform emits stored UTF-8 entries. Accept only this bounded wire format.
// All buffers stay in the browser. There is no extraction to the filesystem.
const MAX_SIZE = 8 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const failure = (message: string): never => { throw new Error(message); };
const requireValue = (ok: boolean, message = '交付 ZIP 的目录或文件边界不符') => { if (!ok) failure(message); };

function parser(block: ArrayBuffer) {
  const view = new DataView(block);
  const short = (k: number) => view.getUint16(k, true);
  const long = (k: number) => view.getUint32(k, true);
  const region = (offset: number, length: number, end: number) => {
    requireValue(offset >= 0 && offset + length <= end);
    return new Uint8Array(block, offset, length);
  };
  return { short, long, region };
}

function safeName(name: string) {
  return name.normalize('NFC') === name && !/[\\\x00-\x1f\x7f:%]/u.test(name)
    && name.split('/').every(p => !!p && p !== '..' && p !== '.' && p === p.trim() && !p.endsWith('.'));
}

function readEntry(data: ReturnType<typeof parser>, offset: number, end: number, central: number) {
  const { short, long, region } = data;
  region(offset, 46, end);
  requireValue(long(offset) === 0x02014b50 && short(offset + 4) === 20 && short(offset + 6) === 20);
  requireValue(short(offset + 8) === 0x800 && short(offset + 10) === 0, '只接受 HANSER 导出的未压缩 UTF-8 文本包');
  requireValue(!short(offset + 30) && !short(offset + 32) && !short(offset + 34) && !short(offset + 36) && !long(offset + 38));
  const checksum = long(offset + 16);
  const size = long(offset + 24);
  const n = short(offset + 28);
  const start = long(offset + 42);
  requireValue(size <= 2 * 1024 * 1024 && long(offset + 20) === size && n > 0 && n <= 1024);
  const name = utf8.decode(region(offset + 46, n, end));
  requireValue(safeName(name), '交付 ZIP 包含无效路径');
  region(start, 30, central);
  requireValue(long(start) === 0x04034b50 && short(start + 4) === 20 && short(start + 6) === 0x800 && short(start + 8) === 0);
  requireValue(long(start + 14) === checksum && long(start + 18) === size && long(start + 22) === size);
  requireValue(short(start + 26) === n && short(start + 28) === 0 && utf8.decode(region(start + 30, n, central)) === name);
  const body = start + 30 + n;
  const payload = region(body, size, central);
  requireValue(crc32(payload) === checksum, '交付 ZIP 的内容校验失败，请选择原始文件。');
  utf8.decode(payload);
  return { start, stop: body + size, next: offset + 46 + n, name, payload };
}

export async function openWebPackage(file: File): Promise<FileSet> {
  requireValue(file.size >= 22 && file.size <= MAX_SIZE, '请选择不超过 8 MiB 的原始 Web 交付 ZIP。Unity 发布包请用“选择发布目录”。');
  const data = parser(await file.arrayBuffer());
  const { long, short } = data;
  const end = file.size - 22;
  requireValue(long(end) === 0x06054b50 && !long(end + 4) && !short(end + 20));
  const n = short(end + 10);
  const central = long(end + 16);
  requireValue(n > 0 && n <= 200 && n === short(end + 8) && central + long(end + 12) === end);
  const entries = new Map<string, File>();
  const ranges: Array<[number, number]> = [];
  let offset = central;
  const paths = new Set<string>();
  let total = 0;
  for (let i = 0; i < n; i++) {
    const { name, start, stop, payload, next } = readEntry(data, offset, end, central);
    const folded = name.toUpperCase().toLowerCase();
    requireValue(!paths.has(folded), '交付 ZIP 包含重复路径');
    paths.add(folded);
    total += payload.length;
    requireValue(total <= MAX_SIZE);
    entries.set(name, new File([payload], name, { type: 'text/plain' }));
    ranges.push([start, stop]);
    offset = next;
  }
  ranges.sort((a, b) => a[0] - b[0]);
  requireValue(offset === end && ranges.at(-1)?.[1] === central && ranges.every(([start], i) => start === (i ? ranges[i - 1][1] : 0)));
  requireValue(entries.has('delivery/manifest.json'), '未找到 HANSER 的交付清单');
  return entries;
}
