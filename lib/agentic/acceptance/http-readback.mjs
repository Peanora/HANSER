// A formatted response is still frozen and compared as a complete JSON leaf.
// Only distinctive request data can anchor the literal, never an RPC verb,
// a credential, an unchanged issue ID or a substring of a different ID.
const CONTENT = /^(?:delivery[_-]?id|event[_-]?id|request[_-]?id|title|body|text|comment|message|content|description|subject)$/iu;
const ID = /^(?:id|[a-z][a-z0-9_]*(?:Id|ID|_id))$/u;
const WORD = /[\p{L}\p{N}_-]/u;

function parsedBody(raw) {
  if (typeof raw !== 'string') return raw;
  try { return JSON.parse(raw); } catch { return null; }
}

function leaves(raw, pattern) {
  const result = new Map();
  function visit(object) {
    if (!object || typeof object !== 'object') return;
    for (const [key, value] of Object.entries(object)) {
      if (typeof value === 'object') visit(value);
      else if (pattern.test(key) && ['string', 'number'].includes(typeof value)) result.set(key, String(value));
    }
  }
  visit(parsedBody(raw));
  return result;
}

function wholeValue(marker, value) {
  if (value.trim().length < 3 || value.includes('{{') || !/[\p{L}\p{N}]/u.test(value)) return false;
  const offset = marker.indexOf(value);
  if (offset === -1) return false;
  return !WORD.test(marker.charAt(offset - 1)) && !WORD.test(marker.charAt(offset + value.length));
}

export function formattedMarker(item, marker) {
  if (!marker || item.noSideEffect || item.readOnly || item.bodySizeBytes) return false;
  return [...leaves(item.body, CONTENT).values()].some(value => marker !== value && wholeValue(marker, value));
}

export function replacementMarker(item, marker) {
  if (typeof marker !== 'string' || !marker.trim() || marker.trim() !== marker) return false;
  return [...leaves(item.body, CONTENT).values()].includes(marker) || formattedMarker(item, marker);
}

export function validTransition(item) {
  const { transition, body, expectContains } = item.readback;
  if (!transition || !expectContains || item.noSideEffect || item.readOnly || item.bodySizeBytes || item.method === 'DELETE') return false;
  if (!/^[a-zA-Z][\w-]*(?:\.[a-zA-Z0-9_-]+)*$/u.test(transition.path) || transition.path.length > 64) return false;
  if (!transition.from || transition.from === expectContains) return false;
  const action = leaves(item.body, ID);
  const query = leaves(body, ID);
  return [...action].some(([key, value]) => value.trim() && query.get(key) === value);
}
