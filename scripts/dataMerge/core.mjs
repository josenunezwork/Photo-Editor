/** Literal CSV and approved slot grammar for the local producer. See docs/BATCH_TOOLS.md. */
import { createHash } from 'node:crypto';

export const LIMITS = Object.freeze({ rows: 1000, fields: 8, csvBytes: 1024 * 1024, fieldChars: 256, pixels: 4_000_000, side: 2400, fileBytes: 20 * 1024 * 1024, fontBytes: 8 * 1024 * 1024 });
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export function requireThat(value, message) { if (!value) throw new Error(message); }
export class DataHold extends Error {}
export function requireContent(value, message) { if (!value) throw new DataHold(message); }
export function exactKeys(value, keys, label) {
  requireThat(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join(',') === [...keys].sort().join(','), `${label}: unexpected or missing keys`);
}
export function parseCsv(bytes) {
  requireThat(bytes.length <= LIMITS.csvBytes, 'CSV exceeds 1 MiB');
  let input = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (input.startsWith('\ufeff')) input = input.slice(1);
  const rows = []; let row = [], value = '', quoted = false, closed = false, touched = false, blankLines = 0;
  const cell = () => { requireThat(value.length <= LIMITS.fieldChars, 'CSV field exceeds 256 characters'); row.push(value); requireThat(row.length <= LIMITS.fields + 1, 'Too many CSV columns'); value = ''; closed = false; };
  const line = () => {
    if (!touched) { blankLines++; return; }
    while (blankLines > 0) { rows.push(['']); blankLines--; requireThat(rows.length <= LIMITS.rows + 1, 'CSV exceeds 1000 rows'); }
    cell(); rows.push(row); row = []; touched = false; requireThat(rows.length <= LIMITS.rows + 1, 'CSV exceeds 1000 rows');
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
function rect(value, width, height, label) {
  for (const key of ['x', 'y', 'width', 'height']) requireThat(Number.isInteger(value[key]), `${label}: integer ${key} required`);
  requireThat(value.x >= 0 && value.y >= 0 && value.width > 0 && value.height > 0 && value.x + value.width <= width && value.y + value.height <= height, `${label}: out-of-bounds rectangle`);
}
export function intersects(a, b, gap = 0) { return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap; }
export function validateTemplate(t) {
  exactKeys(t, ['version', 'name', 'width', 'height', 'background', 'font', 'slots', 'prohibited'], 'Template');
  requireThat(t.version === 1 && typeof t.name === 'string' && t.name.length > 0 && t.name.length <= 100, 'Unsupported template');
  requireThat(Number.isInteger(t.width) && Number.isInteger(t.height) && t.width > 0 && t.height > 0 && t.width <= LIMITS.side && t.height <= LIMITS.side && t.width * t.height <= LIMITS.pixels, 'Template dimensions exceed limits');
  for (const key of ['background', 'font']) requireThat(typeof t[key] === 'string' && t[key].length > 0 && t[key].length <= 1024 && !t[key].includes('\0'), `Template ${key}: local file path required`);
  requireThat(Array.isArray(t.slots) && t.slots.length > 0 && t.slots.length <= LIMITS.fields && Array.isArray(t.prohibited) && t.prohibited.length <= 16, 'Invalid slot/prohibited count');
  const names = new Set(['id']);
  for (const s of t.slots) {
    exactKeys(s, ['field', 'x', 'y', 'width', 'height', 'padding', 'fontSize', 'color'], 'Slot');
    requireThat(typeof s.field === 'string' && /^[a-z][a-z0-9_]{0,31}$/.test(s.field) && !names.has(s.field), 'Unique lowercase field name required'); names.add(s.field);
    rect(s, t.width, t.height, s.field);
    requireThat(Number.isInteger(s.padding) && s.padding >= 4 && s.padding <= 64 && s.width > s.padding * 2 && s.height > s.padding * 2, `${s.field}: invalid padding`);
    requireThat(Number.isInteger(s.fontSize) && s.fontSize >= 8 && s.fontSize <= 192, `${s.field}: invalid font size`);
    requireThat(typeof s.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(s.color), `${s.field}: opaque hex color required`);
  }
  for (const p of t.prohibited) { exactKeys(p, ['x', 'y', 'width', 'height'], 'Prohibited area'); rect(p, t.width, t.height, 'Prohibited area'); }
  for (let i = 0; i < t.slots.length; i++) {
    const s = t.slots[i];
    requireThat(!t.slots.slice(i + 1).some(b => intersects(s, b, 8)), `${s.field}: slots require 8 px separation`);
    requireThat(!t.prohibited.some(b => intersects(s, b)), `${s.field}: overlaps prohibited artwork`);
  }
  return t;
}
export function planRows(bytes, template) {
  const [headers, ...data] = parseCsv(bytes);
  const expected = ['id', ...template.slots.map(s => s.field)];
  requireThat(headers.length === expected.length && new Set(headers).size === headers.length && expected.every(h => headers.includes(h)), `CSV headers must be exactly ${expected.join(',')}`);
  const rows = data.map((cells, i) => {
    const fields = Object.fromEntries(headers.map((h, j) => [h, cells[j] ?? '']));
    const reasons = [];
    if (cells.length !== headers.length) reasons.push({ field: '*', code: 'column-count' });
    const id = fields.id;
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(id) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(id)) reasons.push({ field: 'id', code: 'unsafe-id' });
    for (const s of template.slots) if (!fields[s.field].trim()) reasons.push({ field: s.field, code: 'blank-required' });
    return { row: i + 1, id, fields, filename: `row-${String(i + 1).padStart(4, '0')}-${id.toLowerCase()}.png`, reasons };
  });
  const ids = new Map();
  for (const r of rows) { const key = r.id.normalize('NFKC').toLowerCase(); ids.set(key, (ids.get(key) || 0) + 1); }
  for (const r of rows) { if (ids.get(r.id.normalize('NFKC').toLowerCase()) > 1) r.reasons.push({ field: 'id', code: 'duplicate-id' }); if (r.reasons.some(x => x.field === 'id')) r.filename = null; }
  return rows;
}
