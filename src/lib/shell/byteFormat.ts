/**
 * How the app writes the size of something it holds: saved projects, versions, memory, browser storage, and the limits
 * on them. 1 KB = 1,024 bytes here, because those limits are powers of two and the browser reports room the same way.
 *
 * Exported files are the exception: a person sets their size limit in the export dialog in units of 1,000 bytes, so
 * that dialog counts file sizes the same way. Never show a size from here beside one of those.
 */

const UNITS = ['B', 'KB', 'MB', 'GB'] as const;

function sizeText(bytes: number, extraDecimals: number): string {
  if (!Number.isFinite(bytes)) return '—';
  let value = Math.max(0, bytes);
  let unit = 0;
  // Round before choosing the unit so 1,048,500 bytes reads "1.0 MB", never "1024 KB".
  while (Math.round(value) >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const decimals = unit === 0 ? 0 : (value >= 10 ? 0 : 1) + extraDecimals;
  return `${value.toFixed(decimals)} ${UNITS[unit]!}`;
}

/** `'900 B'`, `'1.5 KB'`, `'25 MB'`, `'2.0 GB'`: one decimal under ten of a unit, none above; a bad size is a dash. */
export function byteSizeText(bytes: number): string {
  return sizeText(bytes, 0);
}

/**
 * A size and the limit it broke. Two that differ but round to the same words get more decimals, so a refusal never
 * reads "1.0 GB, above the 1.0 GB limit".
 */
export function byteSizeAndLimit(bytes: number, limit: number): readonly [size: string, limit: string] {
  for (let extra = 0; ; extra += 1) {
    const size = sizeText(bytes, extra);
    const limitText = sizeText(limit, extra);
    if (size !== limitText || bytes === limit) return [size, limitText];
    if (extra === 3) return [`${bytes.toLocaleString('en-US')} bytes`, `${limit.toLocaleString('en-US')} bytes`];
  }
}
