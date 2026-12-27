import { HttpError } from './documents.mjs';

export function dataFields(body, fields) {
  if (Object.keys(body).length !== fields.length || fields.some(field => !Object.hasOwn(body, field))) {
    throw new HttpError(400, '变更请求字段无效，请刷新当前输入版本后重试。');
  }
  return body;
}
