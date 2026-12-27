import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';

// A present current manifest is authoritative even when malformed. Do not
// borrow missing fields (or an approved command) from a second declaration.
export const manifestPaths=Object.freeze(['.hanser/project.json','.taskflow/project.json']);

export async function manifestSource(root) {
  for (const source of manifestPaths) {
    const file=path.resolve(root,source);
    try {
      const dir=await lstat(path.dirname(file));
      if (!dir.isDirectory() || dir.isSymbolicLink()) throw Error('项目配置目录不允许链接');
      const info=await lstat(file);
      if (!info.isFile() || info.isSymbolicLink() || info.nlink!==1) throw Error('项目配置必须是独立普通文件');
      return {source,raw:await readFile(file,'utf8')};
    } catch (error) {
      if (error.code!=='ENOENT') throw error;
    }
  }
  return null;
}

export function unitySetting(name,env=process.env) {
  return env['HANSER_'+name] ?? env['TASKFLOW_'+name];
}

export function verifyBindings(bindings) {
  const out={...bindings};
  for (const name of ['EXECUTION_ID','CANDIDATE_COMMIT','UNITY_TEST_PLATFORM']) {
    if (Object.hasOwn(out,'HANSER_'+name)) out['TASKFLOW_'+name]=out['HANSER_'+name];
  }
  return out;
}
