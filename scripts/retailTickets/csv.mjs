// Literal CSV parser adapted from dataMerge/core.mjs with a row-level field limit.
import { requireThat } from '../dataMerge/core.mjs';
export function parseCsv(bytes) {
  requireThat(bytes.length <= 1024 * 1024, 'CSV exceeds 1 MiB');
  let input = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (input.startsWith('\ufeff')) input = input.slice(1);
  const rows = []; let row = [], value = '', quoted = false, closed = false, touched = false, blankLines = 0;
  const cell = () => { row.push(value); requireThat(row.length <= 9, 'Too many CSV columns'); value = ''; closed = false; };
  const line = () => {
    if (!touched) { blankLines++; return; }
    while (blankLines > 0) { rows.push(['']); blankLines--; requireThat(rows.length <= 301, 'CSV exceeds 300 rows'); }
    cell(); rows.push(row); row = []; touched = false; requireThat(rows.length <= 301, 'CSV exceeds 300 rows');
  };
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted || (ch !== '\n' && ch !== '\r')) touched = true;
    if (quoted) {
      if (ch === '"') { if (input[i + 1] === '"') { value += '"'; i++; } else { quoted = false; closed = true; } }
      else value += ch;
    } else if (ch === ',') cell();
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && input[i + 1] === '\n') i++; line(); }
    else if (ch === '"') { requireThat(!value && !closed, 'Malformed CSV quote'); quoted = true; }
    else { requireThat(!closed, 'Unexpected text after CSV quote'); value += ch; }
  }
  requireThat(!quoted, 'Unclosed CSV quote');
  if (value || row.length || closed) line();
  requireThat(rows.length >= 2, 'CSV needs headers and at least one row');
  return rows;
}
