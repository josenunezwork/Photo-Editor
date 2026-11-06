import { renderRecord, type RenderRecord } from './renderIdentity';
import { isRecord } from '@/lib/guards';
import { exactKeys, sha256 } from '../../graphicsPack/contract';
import { json, requireThat, safeSku } from '../../catalogCards/contract';
import { localPath } from '../../graphicsIntake/paths';
import type { Brand, ChannelId, EditionRelease, Promotion, Rect, ReleaseFile } from '../types';

export { json, requireThat, sha256 };
export const CHANNELS: readonly ChannelId[] = ['square', 'story', 'banner'];
export const TARGETS = [...CHANNELS, 'line-sheet'] as const;
export const SIZES = { square: { width: 1080, height: 1080 }, story: { width: 1080, height: 1920 }, banner: { width: 1200, height: 628 } } as const;
export const CAPS = { rows: 128, json: 4 * 1024 ** 2, png: 16 * 1024 ** 2, pdf: 64 * 1024 ** 2,
  publicBytes: 768 * 1024 ** 2, sourceBytes: 2 * 1024 ** 3, sourceEntries: 2048, sourceFile: 32 * 1024 ** 2,
  sheetTriedRows: 1024, disk: 2 * 1024 ** 3 } as const;
export interface Request { catalog: string; brand: Brand; productField: string; priceField: string; allowHeld: boolean }
export interface SourceRow extends Promotion { upstreamReasons: string[]; photo: string | null }
export interface SourceRecord {
  version: 1; catalog: string; catalogApproval: string; catalogPlanSha256: string; treeSha256: string; fontSha256: string;
  productField: string; priceField: string; rows: SourceRow[];
}
export interface ChannelEvidence extends ReleaseFile { kind: 'channel'; channel: ChannelId; rowId: string; photoBox: Rect; textBoxes: Record<string, Rect> }
interface PlanBase { request: Request; sourceSha256: string; rows: EditionRelease['rows'];
  files: (ChannelEvidence | ReleaseFile)[]; pages: { page: number; rowIds: string[] }[];
}
export type Plan = PlanBase & ({ version: 1 } | { version: 2; render: RenderRecord });
export function digest(value: unknown): string { return sha256(json(value)); }
export function hash(value: unknown): string {
  requireThat(typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value), 'invalid-sha256'); return value;
}
export function integer(value: unknown, min: number, max: number): number {
  requireThat(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max, 'integer-out-of-bounds'); return value;
}
export function text(value: unknown, max = 1024, empty = false): string {
  requireThat(typeof value === 'string' && value.length <= max && (empty || value.trim().length > 0)
    && !/[\x00-\x1f\x7f]/u.test(value), 'invalid-literal-text'); return value;
}
export function literal(value: unknown): string {
  requireThat(typeof value === 'string' && value.length <= 4096, 'source-literal-byte-cap'); return value;
}
export function id(value: unknown): string {
  const result = text(value, 48); requireThat(safeSku(result), 'unsafe-promotion-id'); return result;
}
export function field(value: unknown): string {
  requireThat(typeof value === 'string' && /^[a-z][a-z0-9_]{0,31}$/u.test(value), 'invalid-field-mapping'); return value;
}
export function array(value: unknown, max: number): unknown[] {
  requireThat(Array.isArray(value) && value.length <= max, 'array-count-cap'); return value;
}
export function brand(value: unknown): Brand {
  exactKeys(value, ['name', 'accent', 'priceLabel']);
  const name = text(value.name, 80), priceLabel = text(value.priceLabel, 32);
  requireThat(typeof value.accent === 'string' && /^#[a-f0-9]{6}$/u.test(value.accent), 'accent-must-be-hex-colour');
  return { name, accent: value.accent, priceLabel };
}
export function request(value: unknown): Request {
  exactKeys(value, ['catalog', 'brand', 'productField', 'priceField', 'allowHeld']);
  requireThat(typeof value.catalog === 'string' && typeof value.allowHeld === 'boolean', 'invalid-request');
  return { catalog: localPath(value.catalog), brand: brand(value.brand), productField: field(value.productField), priceField: field(value.priceField), allowHeld: value.allowHeld };
}
export function source(value: unknown): SourceRecord {
  exactKeys(value, ['version', 'catalog', 'catalogApproval', 'catalogPlanSha256', 'treeSha256', 'fontSha256', 'productField', 'priceField', 'rows']);
  requireThat(value.version === 1 && typeof value.catalog === 'string', 'invalid-source-version');
  const rows = array(value.rows, CAPS.rows).map(row => {
    exactKeys(row, ['row', 'id', 'sku', 'product', 'price', 'photoSha256', 'cardSha256', 'upstreamReasons', 'photo']);
    const reasons = array(row.upstreamReasons, 64).map(r => text(r));
    requireThat(row.photo === null || (typeof row.photo === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}\.(png|jpe?g)$/iu.test(row.photo)), 'invalid-photo-name');
    const photoSha256 = row.photoSha256 === '' && reasons.length ? '' : hash(row.photoSha256);
    const cardSha256 = row.cardSha256 === '' && reasons.length ? '' : hash(row.cardSha256);
    requireThat(reasons.length || row.photo !== null, 'ready-source-needs-photo');
    return { row: integer(row.row, 1, 200), id: reasons.length ? literal(row.id) : id(row.id), sku: literal(row.sku), product: literal(row.product),
      price: literal(row.price), photoSha256, cardSha256, photo: row.photo, upstreamReasons: reasons };
  });
  requireThat(rows.length && new Set(rows.filter(r => !r.upstreamReasons.length).map(r => r.id.toLowerCase())).size === rows.filter(r => !r.upstreamReasons.length).length
    && rows.every((r, i) => i === 0 || r.row > rows[i - 1]!.row), 'source-order-or-id-collision');
  return { version: 1, catalog: localPath(value.catalog), catalogApproval: hash(value.catalogApproval), catalogPlanSha256: hash(value.catalogPlanSha256),
    treeSha256: hash(value.treeSha256), fontSha256: hash(value.fontSha256), productField: field(value.productField), priceField: field(value.priceField), rows };
}
export function status(cells: EditionRelease['rows'][number]['cells']): EditionRelease['rows'][number]['status'] {
  const n = cells.filter(c => c.status === 'ready').length; return n === 4 ? 'included' : n ? 'partial' : 'held';
}
export function channelPath(channel: ChannelId, rowId: string): string { return `${channel}/${id(rowId)}.png`; }
export function fileRecord(file: ReleaseFile): ReleaseFile {
  return { path: file.path, sha256: file.sha256, bytes: file.bytes, kind: file.kind,
    ...(file.kind === 'channel' ? { channel: file.channel!, rowId: file.rowId! } : {}) };
}
export function release(plan: Plan, provenance: SourceRecord, approval: string): EditionRelease {
  return { version: 1, approval, brand: plan.request.brand, catalogApproval: provenance.catalogApproval, files: plan.files.map(fileRecord), rows: plan.rows };
}
export function rect(value: unknown, width: number, height: number): Rect {
  exactKeys(value, ['x', 'y', 'width', 'height']);
  const result = { x: Number(value.x), y: Number(value.y), width: Number(value.width), height: Number(value.height) };
  requireThat(Object.values(value).every(n => typeof n === 'number' && Number.isFinite(n))
    && result.x >= 0 && result.y >= 0 && result.width > 0 && result.height > 0
    && result.x + result.width <= width && result.y + result.height <= height, 'invalid-render-box');
  return result;
}
export function boxes(value: unknown, width: number, height: number): Record<string, Rect> {
  requireThat(isRecord(value), 'invalid-text-boxes');
  exactKeys(value, ['brand', 'product', 'price', 'sku', ...(Object.hasOwn(value, 'priceLabel') ? ['priceLabel'] : [])]);
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, rect(v, width, height)]));
}
export function parsePlan(value: unknown, provenance: SourceRecord): Plan {
  requireThat(isRecord(value), 'invalid-plan');
  exactKeys(value, ['version', 'request', 'sourceSha256', 'rows', 'files', 'pages', ...(value.version === 2 ? ['render'] : [])]);
  const req = request(value.request);
  requireThat((value.version === 1 || value.version === 2) && value.sourceSha256 === digest(provenance) && req.catalog === provenance.catalog
    && req.productField === provenance.productField && req.priceField === provenance.priceField, 'plan-source-binding-mismatch');
  const rows = array(value.rows, CAPS.rows).map((row, i) => {
    exactKeys(row, ['row', 'id', 'sku', 'product', 'price', 'status', 'reasons', 'cells']);
    const original = provenance.rows[i]; requireThat(original, 'unexpected-plan-row');
    for (const key of ['row', 'id', 'sku', 'product', 'price'] as const) requireThat(row[key] === original[key], 'promotion-binding-mismatch');
    const cells = array(row.cells, 4).map((cell, j) => {
      requireThat(isRecord(cell), 'invalid-cell');
      exactKeys(cell, cell.status === 'held' ? ['target', 'status', 'reason'] : ['target', 'status']);
      requireThat(cell.target === TARGETS[j] && (cell.status === 'held' || cell.status === 'ready'), 'invalid-cell-target-or-status');
      return cell.status === 'held' ? { target: TARGETS[j]!, status: 'held' as const, reason: text(cell.reason) }
        : { target: TARGETS[j]!, status: 'ready' as const };
    });
    requireThat(cells.length === 4 && row.status === status(cells), 'incomplete-cell-accounting');
    const reasons = cells.flatMap(c => c.status === 'held' ? [`${c.target}: ${c.reason}`] : []);
    requireThat(json(row.reasons) === json(reasons), 'row-reasons-mismatch');
    if (original.upstreamReasons.length) requireThat(cells.every(c => c.status === 'held'
      && c.reason === original.upstreamReasons.join('; ')), 'upstream-hold-not-preserved');
    requireThat(req.allowHeld || reasons.length === 0, 'held-cells-require-allow-held');
    return { row: original.row, id: original.id, sku: original.sku, product: original.product, price: original.price, status: status(cells), reasons, cells };
  });
  requireThat(rows.length === provenance.rows.length, 'missing-plan-row');
  const expected = rows.flatMap(r => r.cells.filter(c => c.status === 'ready' && c.target !== 'line-sheet').map(c => channelPath(c.target as ChannelId, r.id)));
  const sheetRows = rows.filter(r => r.cells[3]!.status === 'ready').map(r => r.id);
  if (sheetRows.length) expected.push('buyer-line-sheet.pdf');
  const files = array(value.files, CAPS.rows * 3 + 1).map(f => {
    requireThat(isRecord(f), 'invalid-file-record');
    exactKeys(f, f.kind === 'channel' ? ['path', 'sha256', 'bytes', 'kind', 'channel', 'rowId', 'photoBox', 'textBoxes'] : ['path', 'sha256', 'bytes', 'kind']);
    const sha = hash(f.sha256), bytes = integer(f.bytes, 1, f.kind === 'channel' ? CAPS.png : CAPS.pdf);
    if (f.kind === 'channel') {
      requireThat(CHANNELS.includes(f.channel as ChannelId), 'invalid-channel'); const channel = f.channel as ChannelId;
      const rowId = id(f.rowId), size = SIZES[channel];
      requireThat(f.path === channelPath(channel, rowId), 'unsafe-or-wrong-public-path');
      return { path: f.path, sha256: sha, bytes, kind: 'channel' as const, channel, rowId,
        photoBox: rect(f.photoBox, size.width, size.height), textBoxes: boxes(f.textBoxes, size.width, size.height) };
    }
    requireThat(f.kind === 'line-sheet' && f.path === 'buyer-line-sheet.pdf', 'invalid-sheet-path');
    return { path: f.path, sha256: sha, bytes, kind: 'line-sheet' as const };
  });
  requireThat(expected.length > 0 && json(files.map(f => f.path)) === json(expected), 'unexpected-artifact-map');
  requireThat(files.reduce((n, f) => n + f.bytes, 0) <= CAPS.publicBytes, 'public-byte-cap');
  const pages = array(value.pages, Math.ceil(CAPS.rows / 6)).map((p, i) => {
    exactKeys(p, ['page', 'rowIds']); requireThat(p.page === i + 1, 'sheet-page-number-mismatch');
    const rowIds = array(p.rowIds, 6).map(id);
    requireThat(json(rowIds) === json(sheetRows.slice(i * 6, i * 6 + 6)), 'sheet-row-order-mismatch');
    return { page: i + 1, rowIds };
  });
  requireThat(pages.length === Math.ceil(sheetRows.length / 6), 'sheet-pagination-mismatch');
  const base: Plan = { version: 1, request: req, sourceSha256: digest(provenance), rows, files, pages };
  return value.version === 2 ? { ...base, version: 2, render: renderRecord(value.render, base, provenance) } : base;
}
