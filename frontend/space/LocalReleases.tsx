import { useEffect, useRef, useState } from 'react';
import { ArrowRight, FileJson, FolderInput, HardDrive, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { openWebPackage } from './web-package';
import { fileHash, parseRelease, splitReleases, verifyZip, type FileSet, type LocalRecord } from './local-releases';
import { why } from './api';
import { Block, Button, Empty, Loading, Notice, Status, byteSize, date, label, short } from './ui';
import type { Actions, Version, Work } from './types';

import { cache, sortRecords, loadedName, fileStatus, matchRelease } from './release-cache';
import { frameWarning } from './frame';
import { LocalPicture } from './LocalPicture';

export function LocalReleases({ actions, works, initialId }: { actions: Actions; works: Work[]; initialId: string }) {
  const [pending, setPending] = useState('');
  const [errors, show] = useState<string[]>([]);
  const [records, set] = useState<LocalRecord[]>([]);
  const [saved, keep] = useState<string[]>([]);
  const [view, select] = useState(initialId);
  const [other, compare] = useState('');
  const sources = useRef(new Map<string, FileSet>());
  const folder = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    folder.current?.setAttribute('webkitdirectory', '');
    let mounted = true;
    cache('list').then(rows => {
      if (!mounted) return;
      set(old => sortRecords([...old, ...rows.filter(r => !old.some(x => x.id === r.id))]));
      keep(rows.map(r => r.id));
    }).catch(() => { if (mounted) show(['无法读取本机缓存，仍可临时检查发布包。']); });
    return () => { mounted = false; };
  }, []);
  const open = async (files: File[]) => {
    if (!files.length) return;
    const failures: string[] = [];
    setPending('读取本机清单');
    try {
      const archive = files.length === 1 && !files[0].webkitRelativePath && /\.zip$/iu.test(files[0].name) ? files[0] : null;
      const groups = archive ? [await openWebPackage(archive)] : splitReleases(files);
      const loaded: LocalRecord[] = [];
      for (const [i, group] of groups.entries()) {
        setPending('核对发布清单 ' + (i + 1) + ' / ' + groups.length);
        try {
          const record = await parseRelease(group);
          if (archive) { record.zipHash = await fileHash(archive); record.bytes = archive.size; }
          loaded.push(record);
          sources.current.set(record.id, group);
          set(old => sortRecords([record, ...old.filter(r => r.id !== record.id)]));
        } catch (e) { failures.push('第 ' + (i + 1) + ' 个目录 · ' + why(e)); }
      }
      if (loaded.length) { select(sortRecords(loaded)[0].id); compare(''); }
    } catch (e) { failures.push(why(e)); }
    finally { show(failures); setPending(''); }
  };
  const selected = records.find(r => r.id === view) ?? records[0];
  const baseline = records.find(r => r.id === other && r.id !== selected?.id);
  const update = async (record: LocalRecord, mode: 'put' | 'remove' | 'verify') => {
    setPending(mode === 'verify' ? '正在计算 Windows.zip 摘要…' : '正在更新本机记录…');
    show([]);
    try {
      if (mode === 'verify') {
        const fresh = await verifyZip(record, sources.current.get(record.id)!);
        set(old => old.map(r => r.id === record.id ? fresh : r));
        if (saved.includes(record.id)) await cache('put', fresh);
        return;
      }
      const rows = await cache(mode, record);
      keep(rows.map(item => item.id));
      if (mode === 'remove') {
        sources.current.delete(record.id);
        set(old => old.filter(item => item.id !== record.id));
        compare('');
      }
    } catch (e) { show([why(e)]); }
    finally { setPending(''); }
  };
  const remove = async (record: LocalRecord) => {
    const ok = await actions.confirm({ title: '移除此条本机记录？', message: '会清除保存在此设备的摘要与图片，磁盘中的原发布包不受影响。',
      tone: 'danger', confirmLabel: '移除记录' });
    if (ok) await update(record, 'remove');
  };
  return <>
    <div className="ps-page-head ps-between"><div><h1>本机核对</h1><p>核对已有交付文件和测试记录。可选择多个版本并排查看，文件只在当前浏览器读取。</p></div>
      <div className="ps-actions">
        <input hidden ref={folder} type="file" multiple aria-label="选择发布目录" onChange={e => {
          void open(Array.from(e.target.files || [])); e.target.value = '';
        }} />
        <input hidden ref={zipInput} type="file" accept=".zip" aria-label="选择交付 ZIP" onChange={e => {
          void open(Array.from(e.target.files || [])); e.target.value = '';
        }} />
        <Button disabled={!!pending} onClick={() => zipInput.current?.click()}><FileJson size={15} />选择交付 ZIP</Button>
        <Button className="primary" disabled={!!pending} onClick={() => folder.current?.click()}><FolderInput size={15} />选择发布目录</Button>
      </div>
    </div>
    <div className="ps-stack">
      {!!pending && <Loading text={pending} />}
      {errors.map((e, i) => <Notice key={i} danger>{e}</Notice>)}
      {!selected && !pending && <Block><Empty icon={<HardDrive size={36} />}>
        可直接选择 HANSER 的原始 Web 交付 ZIP、含 RELEASE-MANIFEST.json 的 Unity 目录，或含 delivery/manifest.json 的解压目录。
        <p>也可以选择多个版本所在的上级目录。不会运行其中的程序。</p>
      </Empty></Block>}
      {selected && <>
        <div className="ps-between">
          <div className="ps-actions">
            <select aria-label="查看本机版本" value={selected.id} onChange={e => select(e.target.value)}>
              {records.map(r => <option key={r.id} value={r.id}>{loadedName(r)}</option>)}</select>
            <select aria-label="对比本机版本" value={baseline?.id || ''} onChange={e => compare(e.target.value)}>
              <option value="">选择另一版对比</option>{records.filter(r => r.id !== selected.id).map(r =>
                <option key={r.id} value={r.id}>{loadedName(r)}</option>)}</select>
          </div>
          <small>{records.length} 个版本 · 已保留 {saved.length} 条</small>
        </div>
        <div className={baseline ? 'ps-columns' : 'ps-stack'}>
          {[selected, ...(baseline ? [baseline] : [])].map(r => {
            const run = matchRelease(r, works);
            return <LocalCard key={r.id} record={r} saved={saved.includes(r.id)} pending={!!pending}
              remove={() => remove(r)} save={() => update(r, 'put')} verify={sources.current.get(r.id)?.has('Windows.zip') ? () => update(r, 'verify') : undefined}
              matched={run} open={run && (() => actions.select(run))} />;
          })}
        </div>
      </>}
      <Notice>清单匹配只说明所选文件与记录一致。选择“保存在本机”会把摘要、清单信息与截图保留到当前浏览器存储，可在“实测记录 · 本机留档”查看，不保存可执行文件或压缩包。换端口、浏览器或清空缓存后需重新选入。</Notice>
    </div>
  </>;
}

function LocalCard({ record: r, pending, saved, remove, save, verify, open, matched }: {
  record: LocalRecord; matched?: Version; pending: boolean; saved: boolean; remove: () => void; save: () => void; verify?: () => void; open?: () => void;
}) {
  const [choice, set] = useState(0);
  const image = r.images[choice] ?? r.images[0];
  const photos = r.images.length > 0;
  const status = fileStatus(r, matched);
  return <Block title={r.title} right={<Status state={status}>{status === 'passed' ? '已核对' : status === 'failed' ? '存在不一致' : '部分待核对'}</Status>}>
    <small>{r.stack} · {date(r.date)} · {byteSize(r.bytes)}</small>
    {frameWarning(r.frame) && <Notice><b>首帧待复核</b>　{frameWarning(r.frame)}</Notice>}
    {photos && <><LocalPicture image={image} />
      <div className="ps-pills">{r.images.map((s, i) => <button key={i} type="button" onClick={() => set(i)}
        title={s.name} aria-pressed={s === image}>{s.name === 'first-frame.png' ? '首帧' : '场景 ' + (i + 1)}</button>)}</div></>}
    <dl className="ps-facts">
      <div><dt>运行编号</dt><dd>{r.run}</dd></div>
      <div><dt>候选提交</dt><dd>{r.commit || '未提供'}</dd></div>
      {r.zipHash && <div><dt>{r.kind === 'archive' ? 'ZIP 实际摘要' : 'ZIP 预期摘要'}</dt><dd>{r.zipHash}</dd></div>}
      {r.kind === 'archive' && matched?.archive && r.zipHash && <div><dt>同版交付包</dt><dd><Status state={r.zipHash === matched.archive ? 'passed' : 'failed'}>
        {r.zipHash === matched.archive ? '与本机交付凭据一致' : '交付包摘要不匹配'}</Status></dd></div>}
      <div><dt>历史记录</dt><dd>{label(r.status)}</dd></div>
      <div><dt>体验结论</dt><dd>{r.experience === 'unknown' || !r.experience ? '缺少同版体验记录' : label(r.experience)}</dd></div>
    </dl>
    {matched && <TestSources record={r} matched={matched} />}
    {r.tests.length > 0 && <details><summary>清单中记录的测试结果</summary>{r.tests.map(s => <p key={s}>{s}</p>)}</details>}
    <details open={r.proofs.length < 20}><summary>文件与版本核对 · {r.proofs.length} 项</summary>
      <div className="ps-rows ps-limited">{r.proofs.map((p, i) => <div className="ps-between" key={i}>
        <span><b>{p.name}</b><small>{p.reason}{p.hash ? ' · ' + short(p.hash) : ''}</small></span><Status state={p.status} /></div>)}</div>
    </details>
    <div className="ps-actions ps-margin">
      {verify && <Button disabled={pending} onClick={verify}><ShieldCheck size={15} />核对 ZIP</Button>}
      {open && <Button onClick={open}>原始运行<ArrowRight size={14} /></Button>}
      <Button disabled={pending} onClick={save}><Save size={15} />{saved ? '更新本机记录' : '保存在本机'}</Button>
      <Button disabled={pending} onClick={remove}><Trash2 size={15} />移除</Button>
    </div>
    {!saved && <small>当前为临时查看，离开此页后释放。</small>}
  </Block>;
}
function TestSources({ record, matched }: { record: LocalRecord; matched: Version }) {
  const suites = matched.engine.suites.filter(s => s.bound);
  if (!suites.length) return null;
  return <div className="ps-stack">{suites.map(s => {
    const value = s.passed + '/' + s.total;
    const listed = record.suiteCounts?.[s.name.toLowerCase()];
    const summary = s.name + ' · 运行日志 ' + value + ' · 发布清单 ' + (listed || '未提供');
    return listed && listed !== value ? <Notice key={s.name}>来源不一致，请核对。{summary}</Notice> : <small key={s.name}>{summary}</small>;
  })}</div>;
}
