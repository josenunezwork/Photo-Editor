import { LIMITS, requireThat, type Route } from './contract';

/** A two-column RFC-style CSV subset preserves literal identifiers without trimming or coercion. */
export function parseCsv(bytes: Buffer): Route[] {
  requireThat(bytes.length > 0 && bytes.length <= LIMITS.csv, 'mapping-byte-cap-or-empty');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  requireThat(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uFEFF]/u.test(text), 'mapping-control-or-bom');
  const rows: string[][] = []; let row: string[] = [], field = '', quoted = false, closed = false;
  const finishField = (): void => { row.push(field); field = ''; closed = false; requireThat(row.length <= 2, 'mapping-column-count'); };
  const finishRow = (): void => { finishField(); rows.push(row); row = []; requireThat(rows.length <= LIMITS.assignments + 1, 'mapping-row-cap'); };
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index++; }
      else if (char === '"') { quoted = false; closed = true; }
      else { requireThat(char !== '\r' && char !== '\n', 'mapping-multiline-field'); field += char; }
    } else if (char === '"') { requireThat(!field && !closed, 'mapping-quote'); quoted = true; }
    else if (char === ',') finishField();
    else if (char === '\r' || char === '\n') {
      if (char === '\r') { requireThat(text[++index] === '\n', 'mapping-lone-cr'); }
      finishRow();
    } else { requireThat(!closed, 'mapping-after-quote'); field += char; }
    requireThat(field.length <= 64, 'mapping-field-cap');
  }
  requireThat(!quoted, 'mapping-unclosed-quote');
  if (field || row.length || closed) finishRow();
  requireThat(text.startsWith('location,promotion_id\n') || text.startsWith('location,promotion_id\r\n'), 'mapping-exact-header');
  requireThat(rows.length > 1 && rows.every(row => row.length === 2), 'mapping-empty-or-columns');
  return rows.slice(1).map(row => ({ location: row[0]!, promotionId: row[1]! }));
}
