/**
 * Text accepted at the reviewed region-suggestion boundary. Internal line
 * breaks and tabs are intentional authoring characters; every other C0/C1
 * control and invisible/format separator remains forbidden. The value must
 * already be normalized and trimmed so every hop preserves the exact text.
 */
const DISALLOWED_REGION_SUGGESTION_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\p{Cf}\p{Zl}\p{Zp}]/u;

export function isRegionSuggestionVisibleText(value: unknown, maximum = 512): value is string {
  return typeof value === 'string'
    && value === value.normalize('NFKC')
    && value === value.trim()
    && value.length >= 1
    && value.length <= maximum
    && !DISALLOWED_REGION_SUGGESTION_TEXT.test(value);
}
