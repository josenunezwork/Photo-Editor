const INVALID_BASE64_CHARACTER = /[^A-Za-z0-9+/]/;
const PNG_PREFIX = 'data:image/png;base64,';

/** A linear alphabet scan avoids backtracking over multi-megabyte rasters; decoding still checks canonical pad bits. */
export function generalImageBase64Alphabet(value: string): boolean {
  if (typeof value !== 'string') return false;
  const padding = value.indexOf('=');
  const end = padding < 0 ? value.length : padding;
  return (padding < 0 || padding >= value.length - 2 && /^={1,2}$/.test(value.slice(padding)))
    && !INVALID_BASE64_CHARACTER.test(value.slice(0, end));
}
export function generalImagePngDataUrl(value: string): boolean {
  if (!value.startsWith(PNG_PREFIX)) return false;
  const body = value.slice(PNG_PREFIX.length);
  return body.length > 0 && body[0] !== '=' && generalImageBase64Alphabet(body);
}
