// A provider may report RESOURCE_EXHAUSTED for a short rate limit too. Only
// explicit account/quota messages should require a manual restart.
const exhausted = /\binsufficient_quota\b|\bquota_exhausted\b|exceeded your current quota|billing.*quota|\b(?:personal|individual) quota (?:has been |is )?(?:reached|exhausted|exceeded)\b|\b(?:exhausted|exceeded|reached) (?:your |the )?(?:personal|individual) quota\b/iu;

export function isQuotaExhaustedError(error, text = '') {
  return [error?.code, error?.type, error?.message, text].some(value=>typeof value === 'string' && exhausted.test(value));
}

export function isQuotaExhausted429(raw) {
  try {
    const body = JSON.parse(raw);
    const error = body?.error ?? body;
    return isQuotaExhaustedError(error, typeof error === 'string' ? error : '');
  } catch {
    return isQuotaExhaustedError(null,raw);
  }
}
