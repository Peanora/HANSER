// Run from the project root. Each invocation needs fresh Unity test results.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = process.cwd();
const filter = process.env.HANSER_UNITY_TEST_FILTER;
const selected = process.env.HANSER_UNITY_TEST_PLATFORM ?? 'both';
if (filter !== undefined && (!/^[\w.+*;-]{1,200}$/u.test(filter)
  || filter.split(';').some(part=>part.startsWith('-') || !/\w/u.test(part)))) throw Error('Invalid Unity test filter');
if (!['both','EditMode','PlayMode'].includes(selected)) throw Error('Invalid Unity test platform');
const version = /^m_EditorVersion:\s*([\d.]+[abfp]\d+)/mu.exec(readFileSync('ProjectSettings/ProjectVersion.txt','utf8'))?.[1];
const defaultEditor = process.platform === 'darwin'
  ? path.join('/Applications/Unity/Hub/Editor', version || '', 'Unity.app', 'Contents', 'MacOS', 'Unity')
  : process.platform === 'linux'
    ? path.join(os.homedir(), 'Unity', 'Hub', 'Editor', version || '', 'Editor', 'Unity')
    : path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Unity', 'Hub', 'Editor', version || '', 'Editor', 'Unity.exe');
const editor = process.env.UNITY_EDITOR_PATH || defaultEditor;
if (!version || !path.isAbsolute(editor) || !existsSync(editor)) throw Error('找不到 Unity 编辑器 '+version);
const logs = path.join(root,'Logs','hanser-verify');
mkdirSync(logs,{recursive:true});
/** @type {string[]} */
const failures = [];
function read(file) {
  return existsSync(file) ? readFileSync(file,'utf8') : '';
}
function passedAll(child, attrs, text) {
  return child.status === 0 && attrs.result === 'Passed' && Number(attrs.passed) > 0
    && attrs.failed === '0' && attrs.passed === attrs.total && text.includes('</test-run>');
}

function isNUnitFailedResult(result) {
  return /^Failed(?:\([^)]*\))?$/u.test(result);
}

function canContinueSweep(child, attrs, text, log) {
  const total = Number(attrs.total), failed = Number(attrs.failed);
  const counts = ['passed','failed','skipped','inconclusive'].map(key=>Number(attrs[key] ?? 0));
  return !child.signal && [0,2].includes(child.status) && isNUnitFailedResult(attrs.result)
    && counts.every(count=>Number.isSafeInteger(count) && count>=0) && counts.reduce((a,b)=>a+b,0)===total
    && Number.isSafeInteger(total) && Number.isSafeInteger(failed) && failed > 0 && failed <= total
    && text.trimEnd().endsWith('</test-run>')
    && !/Scripts have compiler errors|Compilation failed|error CS\d+/iu.test(log);
}

function logFailures(text, log) {
  for (const item of text.split('<test-case ').slice(1)) {
    const name = /fullname="([^"]+)"/u.exec(item)?.[1];
    if (isNUnitFailedResult(/result="([^"]+)"/u.exec(item.split('>',1)[0])?.[1])) {
      const msg = item.split('</test-case>', 1)[0].split('<failure>')[1]?.replace(/<!\[CDATA\[|\]\]>/gu, '').replace(/<\/?(?:message|stack-trace|failure)>/gu, ' ').slice(0, 900);
      console.error('- FAIL ' + name + ': ' + (msg || 'NUnit failure'));
    }
  }
  console.error(log.split('\n').filter(line => /error CS|exception|fatal|aborting|license error|failed to|UnityLockfile|asmdef|Assembly.*(?:same folder|duplicate|non-existent)|Scripts have compiler errors|Compilation failed/iu.test(line)).slice(-16).join('\n'));
}

function run(platform) {
  const key = platform.toLowerCase();
  const suffix = Date.now()+'-'+process.pid;
  const xml = path.join(logs,key+'-results-'+suffix+'.xml');
  const log = path.join(logs,'unity-'+key+'-'+suffix+'.log');
  if (existsSync(xml)) throw Error('重复测试结果路径');
  const child = spawnSync(editor,['-batchmode',...(platform==='EditMode'?['-nographics']:[]),'-projectPath',root,'-runTests',
    '-testPlatform',platform,...(filter?['-testFilter',filter]:[]),'-testResults',xml,'-logFile',log],{env:process.env,cwd:os.tmpdir(),windowsHide:true,timeout:600000,stdio:'ignore'});
  const text = read(xml);
  const tag = /<test-run\b[^>]*>/u.exec(text)?.[0] || '';
  const attrs = Object.fromEntries([...tag.matchAll(/(\w+)="([^"]+)"/gu)].map(m=>[m[1],m[2]]));
  console.log('[unity-tests] '+platform+' total='+attrs.total+' passed='+attrs.passed+' failed='+attrs.failed+' skipped='+attrs.skipped);
  if (!child.error && passedAll(child, attrs, text)) return;
  const logText = read(log);
  logFailures(text, logText);
  if (child.error) {
    if (child.error.code === 'ETIMEDOUT' && logText) {
      const tail = logText.split(/\r?\n/u).filter(line => line.trim()).slice(-30).join('\n');
      if (tail) console.error('[unity-timeout-log-tail]\n' + tail);
    }
    throw child.error;
  }
  failures.push(platform+' 未全部通过，退出码 '+child.status);
  // Only a completed NUnit failure lets the sweep continue to the next suite.
  if (!canContinueSweep(child, attrs, text, logText)) throw Error(failures.join('；'));
}
if (selected === 'both') {
  run('EditMode');
  run('PlayMode');
} else run(selected);
if (failures.length) throw Error(failures.join('；'));
