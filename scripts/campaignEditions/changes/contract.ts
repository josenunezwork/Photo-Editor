import { createHash } from 'node:crypto';
import { isRecord } from '@/lib/guards';

// Structural equivalents keep this lane independent of the core-owned shared declarations.
export type ChannelId = 'square' | 'story' | 'banner';
export type Target = ChannelId | 'line-sheet';
export interface Brand { name: string; accent: string; priceLabel: string }
export interface ReleaseFile {
  path: string; sha256: string; bytes: number; kind: 'channel' | 'line-sheet'; channel?: ChannelId; rowId?: string;
}
export interface ReleaseRow {
  row: number; id: string; sku: string; product: string; price: string;
  status: 'included' | 'partial' | 'held'; reasons: string[];
  cells: { target: Target; status: 'ready' | 'held'; reason?: string }[];
}
export interface EditionRelease {
  version: 1; approval: string; brand: Brand; catalogApproval: string; files: ReleaseFile[]; rows: ReleaseRow[];
}
export const TARGETS: readonly Target[] = ['square', 'story', 'banner', 'line-sheet'];
export const LIMITS = { rows: 256, files: 769, fileBytes: 64 * 1024 ** 2, totalBytes: 512 * 1024 ** 2,
  jsonBytes: 8 * 1024 ** 2, zipBytes: 544 * 1024 ** 2 } as const;
export const hash = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
export function demand(value: unknown, code: string): asserts value { if (!value) throw new Error(code); }
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (isRecord(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
export const json = (value: unknown): Buffer => Buffer.from(canonical(value) + '\n');
export function portable(path: unknown): asserts path is string {
  demand(typeof path === 'string' && path.length > 0 && path.length <= 240
    && path.split('/').every(part => /^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(part)
      && !/[. ]$/u.test(part) && !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu.test(part)), 'unsafe-public-path');
}
export function digest(value: unknown): asserts value is string {
  demand(typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value), 'invalid-sha256');
}
function text(value: unknown, cap = 2048, empty = false): asserts value is string {
  demand(typeof value === 'string' && (empty || value.length > 0) && value.length <= cap && !/[\x00-\x1f\x7f]/u.test(value), 'invalid-release-text');
}
function fileRecord(value: unknown): ReleaseFile {
  demand(isRecord(value), 'invalid-release-file'); portable(value.path); digest(value.sha256);
  demand(Number.isSafeInteger(value.bytes) && Number(value.bytes) > 0 && Number(value.bytes) <= LIMITS.fileBytes, 'file-byte-cap');
  demand(value.kind === 'channel' || value.kind === 'line-sheet', 'invalid-file-kind');
  if (value.kind === 'channel') {
    demand(TARGETS.slice(0, 3).includes(value.channel as Target), 'invalid-channel'); text(value.rowId, 120);
    demand(value.path === `${value.channel}/${value.rowId}.png`, 'unstable-channel-path');
    return { path: value.path, sha256: value.sha256, bytes: Number(value.bytes), kind: 'channel', channel: value.channel as ChannelId, rowId: value.rowId };
  }
  demand(value.channel === undefined && value.rowId === undefined && value.path.endsWith('.pdf'), 'invalid-sheet-file');
  return { path: value.path, sha256: value.sha256, bytes: Number(value.bytes), kind: 'line-sheet' };
}

/** Core verifies provenance; this projection bounds and closes the exact comparison surface. */
export function admitRelease(value: unknown): EditionRelease {
  demand(isRecord(value) && value.version === 1, 'unsupported-release-version');
  text(value.approval, 512); text(value.catalogApproval, 512);
  demand(isRecord(value.brand), 'invalid-brand');
  text(value.brand.name, 512); text(value.brand.accent, 64); text(value.brand.priceLabel, 256);
  const brand: Brand = { name: value.brand.name, accent: value.brand.accent, priceLabel: value.brand.priceLabel };
  demand(Array.isArray(value.rows) && value.rows.length <= LIMITS.rows, 'release-row-cap');
  const ids = new Set<string>(), positions = new Set<number>();
  const rows: ReleaseRow[] = value.rows.map((row: unknown) => {
    demand(isRecord(row), 'invalid-row'); text(row.id, 120); portable(row.id);
    demand(!row.id.includes('/') && !ids.has(row.id.toLowerCase()), 'duplicate-row-id'); ids.add(row.id.toLowerCase());
    demand(Number.isSafeInteger(row.row) && Number(row.row) > 0 && !positions.has(Number(row.row)), 'invalid-row-position'); positions.add(Number(row.row));
    text(row.sku, 2048, row.status === 'held'); text(row.product, 2048, row.status === 'held'); text(row.price, 2048, row.status === 'held');
    demand(['included', 'partial', 'held'].includes(String(row.status)), 'invalid-row-status');
    demand(Array.isArray(row.reasons) && row.reasons.length <= 32, 'invalid-row-reasons');
    row.reasons.forEach(reason => text(reason));
    demand(Array.isArray(row.cells) && row.cells.length === TARGETS.length, 'incomplete-row-targets');
    const cells = row.cells.map((cell: unknown) => {
      demand(isRecord(cell) && TARGETS.includes(cell.target as Target) && ['ready', 'held'].includes(String(cell.status)), 'invalid-cell');
      if (cell.reason !== undefined) text(cell.reason);
      return { target: cell.target as Target, status: cell.status as 'ready' | 'held', ...(cell.reason === undefined ? {} : { reason: cell.reason }) };
    });
    demand(new Set(cells.map(cell => cell.target)).size === 4, 'duplicate-target');
    const ready = cells.filter(cell => cell.status === 'ready').length;
    demand(row.status === (ready === 4 ? 'included' : ready === 0 ? 'held' : 'partial'), 'inconsistent-row-status');
    return { row: Number(row.row), id: row.id, sku: row.sku, product: row.product, price: row.price,
      status: row.status as ReleaseRow['status'], reasons: row.reasons as string[], cells };
  });
  demand(Array.isArray(value.files) && value.files.length <= LIMITS.files, 'release-file-cap');
  const files = value.files.map(fileRecord), paths = new Set<string>();
  for (const file of files) { demand(!paths.has(file.path.toLowerCase()), 'duplicate-public-path'); paths.add(file.path.toLowerCase()); }
  demand(files.reduce((sum, file) => sum + file.bytes, 0) <= LIMITS.totalBytes, 'release-total-byte-cap');
  const sheets = files.filter(file => file.kind === 'line-sheet');
  demand(sheets.length === (rows.some(row => row.cells.some(cell => cell.target === 'line-sheet' && cell.status === 'ready')) ? 1 : 0), 'sheet-target-mismatch');
  const expected = new Set<string>(sheets.map(file => file.path));
  for (const row of rows) for (const cell of row.cells) if (cell.target !== 'line-sheet' && cell.status === 'ready') {
    const matching = files.filter(file => file.rowId === row.id && file.channel === cell.target && file.kind === 'channel');
    demand(matching.length === 1, 'channel-target-mismatch'); expected.add(matching[0].path);
  }
  demand(files.every(file => expected.has(file.path)), 'unaccounted-public-file');
  return { version: 1, approval: value.approval, catalogApproval: value.catalogApproval, brand, rows, files };
}

export interface FieldChange { field: string; previous: string; current: string }
export interface RowChange {
  id: string; kind: 'added' | 'removed' | 'changed' | 'unchanged'; fields: FieldChange[];
  targets: { target: Target; previous: 'ready' | 'held' | 'absent'; current: 'ready' | 'held' | 'absent' }[];
  previousRow?: number; currentRow?: number;
}
export interface ArtifactChange {
  path: string; kind: ReleaseFile['kind']; rowId?: string; channel?: ChannelId;
  status: 'added' | 'changed' | 'removed' | 'unchanged' | 'metadata-only';
  previousSha256?: string; currentSha256?: string; previousBytes?: number; currentBytes?: number;
  reason: string;
}
export interface ChangesReport {
  version: 1; type: 'campaign-changes'; previous: { approval: string; releaseSha256: string };
  current: { approval: string; releaseSha256: string }; brandChanges: FieldChange[]; rows: RowChange[];
  artifacts: ArtifactChange[]; order: { previous: string[]; current: string[]; changed: boolean };
  included: string[]; removals: string[]; noOp: boolean;
}
