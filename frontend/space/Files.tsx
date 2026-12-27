import { useState } from 'react';
import { CodeXml, FileText, FolderGit2, GitPullRequest, Search } from 'lucide-react';
import { endpoint, useResource } from './api';
import { Block, Button, Empty, Loading, Notice, SearchField, TextTools, byteSize, label, lower, short } from './ui';
import type { FileRow, PageProps, Sources } from './types';

type Tab = 'docs' | 'code' | 'patch' | 'requirements' | 'tests';
function likelyTest({ path }: FileRow) {
  if (!/\.(?:[cm]?[jt]sx?|cs|py|go|rs|gd|rb|java|kt|cpp|cc|c|sh|ps1)$/iu.test(path)) return false;
  return /(?:^|\/)(?:__tests__|tests?|specs?|e2e|playmode|editmode)\/|(?:^|[\/._-])(?:tests?|spec|e2e|checks?)[-_.]|(?:Tests?|Spec)\.(?:cs|java|kt)$/u.test(path)
    || /(?:^|\/)(?:Tests?|PlayMode|EditMode)\//u.test(path);
}
type FileTextData = { text: string; truncated?: boolean };
export function Files({ data: d, testsOnly }: PageProps & { testsOnly?: boolean }) {
  const [tab, switchTab] = useState<Tab>(testsOnly ? 'tests' : 'docs');
  const [search, query] = useState('');
  const [node, select] = useState('');
  const [file, pick] = useState('');
  const v = d.version;
  const showCode = tab === 'code' || (tab === 'tests' && v.delivered);
  const source = useResource<Sources>(showCode ? endpoint(v, '/sources') : '');
  const code = source.data?.files ?? [];
  const rows = tab === 'tests' ? [...d.artifacts, ...code].filter(likelyTest)
    : tab === 'docs' ? d.artifacts : tab === 'code' ? code : [];
  const origin = (f: FileRow) => d.artifacts.includes(f) ? '运行资料' : '交付源码';
  const key = (f: FileRow) => origin(f) + '/' + f.path;
  const files = rows.filter(f => (!node || f.node === node) && lower(f.path + ' ' + f.title).includes(lower(search)));
  const chosen = files.find(f => key(f) === file) ?? files[0];
  const path = chosen ? encodeURIComponent(chosen.path) : '';
  const url = tab === 'patch' && d.patch ? endpoint(v, '/patch') :
    chosen && path ? endpoint(v, (d.artifacts.includes(chosen) ? '/material?path=' : '/source?path=') + path) : '';
  const content = useResource<FileTextData>(url);
  const openTab = (next: Tab) => { switchTab(next); pick(''); select(''); query(''); };
  return <Block title={testsOnly ? '按路径识别的测试脚本' : '代码与项目资料'} right={<small>候选 {short(v.candidate)} · 只读</small>}>
    {!testsOnly && <div className="ps-pills ps-spaced">
      {([['docs', '运行资料', FileText], ['code', '交付源码', FolderGit2], ['tests', '测试文件', CodeXml], ['patch', '本轮补丁', GitPullRequest], ['requirements', '需求原文', CodeXml]] as const)
        .map(([id, name, Icon]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => openTab(id)}>
          <Icon size={14} />{name}{id === 'docs' && <span>{d.artifacts.length}</span>}</button>)}
    </div>}
    {tab === 'tests' && <p className="ps-copy">从本轮运行资料{v.delivered ? '和对应版本的交付源码' : ''}中查找。文件存在只代表能查看脚本，执行结论以测试记录为准。</p>}
    {tab === 'requirements' && (d.source ? <TextReader text={d.source} name="需求原文.md" /> :
      <Notice>当前项目原文已更新，请在该轮运行资料中查看留存的需求快照。</Notice>)}
    {tab === 'patch' && (!d.patch ? <Empty>该运行没有留存补丁，可在版本对比中选择两个已交付版本。</Empty> :
      content.data ? <TextReader text={content.data.text} name="changes.patch" truncated={content.data.truncated} /> : !content.error && <Loading />)}
    {showCode && !source.data && !source.error && <Loading text="读取固定版本的源文件" />}
    {(source.error || source.data?.reason) && <Notice>{source.error || source.data?.reason}</Notice>}
    {(tab === 'docs' || tab === 'code' || tab === 'tests') && rows.length > 0 && <>
      <div className="ps-between ps-spaced"><SearchField value={search} change={query} placeholder="搜索文件名或标题" />
        {tab === 'docs' && <select aria-label="按阶段筛选资料" value={node} onChange={e => select(e.target.value)}>
          <option value="">全部阶段</option>{[...new Set(d.artifacts.map(f => f.node).filter(Boolean))].map(s => <option key={s} value={s}>{label(s)}</option>)}</select>}
        <small>{files.length} / {rows.length} 个文件</small>
      </div>
      <div className="ps-reader">
        <div className="ps-picklist">{files.map((f, i) => <button type="button" key={f.path + i} aria-pressed={f === chosen} onClick={() => pick(key(f))}>
          <span><strong>{f.path}</strong><small>{tab === 'tests' ? origin(f) : f.node ? label(f.node) : f.category} · {byteSize(f.bytes)}</small></span></button>)}
          {!files.length && <Empty>没有匹配的文件</Empty>}</div>
        <div>{chosen && <><h3>{chosen.title || chosen.path}</h3><small>SHA-256 · {chosen.sha256 || '未记录'}</small></>}
          {chosen && content.data && <TextReader key={url} name={chosen.path} {...content.data} />}
          {chosen && !content.error && !content.data && <Loading />}
        </div>
      </div>
    </>}
    {tab === 'docs' && !rows.length && <Empty>本轮没有可读运行资料</Empty>}
    {tab === 'code' && source.data?.available && !rows.length && <Empty>此版本没有可预览的源文件</Empty>}
    {tab === 'tests' && !rows.length && (!showCode || source.data || source.error) &&
      <Empty>未找到符合命名规则的脚本。可在「代码与资料」按文件名查找。</Empty>}
    {content.error && <Notice danger>{content.error}</Notice>}
  </Block>;
}

export function Patch({ text }: { text: string }) {
  return <CodeLines text={text} patch />;
}

function CodeLines({ text, patch }: { text: string; patch: boolean }) {
  const [search, find] = useState('');
  const [page, jump] = useState(0);
  const all = text.split('\n').map((s, i) => ({ value: s, number: i + 1 }));
  const rows = search ? all.filter(x => lower(x.value).includes(lower(search))) : all;
  const length = Math.max(Math.ceil(rows.length / 450), 1);
  const offset = Math.min(page, length - 1);
  return <>
    <div className="ps-between ps-margin">
      <label className="ps-search"><Search size={14} /><input type="search" aria-label="查找代码行" placeholder="查找行"
        value={search} onChange={e => { find(e.target.value); jump(0); }} /></label>
      <div className="ps-actions"><small>{rows.length} 行</small>
        {length > 1 && <><Button disabled={!offset} onClick={() => jump(offset - 1)}>上一页</Button>
          <small>{offset + 1} / {length}</small><Button disabled={offset === length - 1} onClick={() => jump(offset + 1)}>下一页</Button></>}
      </div>
    </div>
    <pre key={offset} className="ps-code" tabIndex={0}>{rows.slice(offset * 450, offset * 450 + 450).map(({ value, number }) =>
      <span key={number} className={patch ? value.startsWith('+') ? 'add' : value.startsWith('-') ? 'remove' : value.startsWith('@@') ? 'hunk' : '' : ''}>
        <i>{number}</i>{value || ' '}{'\n'}</span>)}</pre>
  </>;
}

function TextReader({ name, text, truncated }: { name: string; text: string; truncated?: boolean }) {
  const patch = /\.(?:patch|diff)$/iu.test(name);
  return <div className="ps-stack ps-margin">
    {truncated ? <Notice>内容超过预览上限，仅显示开头。完整文件请从原始交付资料读取。</Notice> : <TextTools name={name} text={text} />}
    <CodeLines patch={patch} text={text} />
  </div>;
}
