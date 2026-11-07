import { CHANNELS, digest, fileRecord, json, release, requireThat, type Plan, type SourceRecord } from '../campaignEditions/core/contract';
import type { ProofVersion } from '../campaignEditions/core/proof';
import type { EditionRelease, ReleaseFile } from '../campaignEditions/types';

export type Side = 'previous' | 'current';
export type Row = EditionRelease['rows'][number];
export interface EvidenceSide { root: string; approval: string; plan: Plan; source: SourceRecord; proofVersion: ProofVersion; treeSha256: string }
export interface Evidence { version: 1; previous: EvidenceSide; current: EvidenceSide }
export interface Position { page: number; cell: number; ordinal: number; gridRow: number; column: number }
export interface Asset { path: string; side: Side; sourcePath: string; sha256: string; bytes: number; kind: ReleaseFile['kind']; rowId?: string; channel?: string }

function unique(plan: Plan): void {
  const ids = plan.rows.map(row => row.id.normalize('NFKC').toLowerCase());
  requireThat(new Set(ids).size === ids.length, 'ambiguous-promotion-identity');
}
/** Reuse is an association to this exact predecessor, never a SKU or global hash lookup. */
export function association(evidence: Evidence): void {
  const a = evidence.previous, b = evidence.current;
  unique(a.plan); unique(b.plan);
  if (b.plan.version !== 2 || !b.plan.render.previous) return;
  requireThat(b.plan.render.previous.approval === a.approval
    && b.plan.render.previous.manifestSha256 === digest(release(a.plan, a.source, a.approval)), 'reuse-predecessor-mismatch');
  for (const cell of b.plan.render.cells.filter(c => c.outcome === 'reused')) {
    requireThat(a.plan.version === 2, 'reuse-previous-identity-missing');
    const prior = a.plan.render.cells.find(c => c.id === cell.id && c.channel === cell.channel);
    const file = a.plan.files.find(f => f.rowId === cell.id && f.channel === cell.channel);
    requireThat(prior && prior.outcome !== 'held' && file && file.sha256 === cell.previousSha256
      && prior.key === cell.key && json(prior.input) === json(cell.input)
      && json(a.plan.render.producer) === json(b.plan.render.producer), 'reuse-cell-association-mismatch');
  }
}
function positions(plan: Plan): Map<string, Position> {
  return new Map(plan.pages.flatMap(p => p.rowIds.map((id, i) => [id, {
    page: p.page, cell: i + 1, ordinal: (p.page - 1) * 6 + i + 1, gridRow: Math.floor(i / 2) + 1, column: i % 2 + 1,
  }] as const)));
}
const fields = ['product', 'price', 'sku', 'status', 'cells'] as const;
export function compare(evidence: Evidence) {
  association(evidence);
  const a = evidence.previous.plan, b = evidence.current.plan;
  const oldRows = new Map(a.rows.map(r => [r.id, r])), newRows = new Map(b.rows.map(r => [r.id, r]));
  const oldPositions = positions(a), newPositions = positions(b);
  const brandFields = (['name', 'accent', 'priceLabel'] as const).filter(k => a.request.brand[k] !== b.request.brand[k]);
  const assets: Asset[] = [];
  const retain = (side: Side, file: ReleaseFile, name: string): string => {
    const path = `assets/${side}-${name}`;
    assets.push({ path, side, sourcePath: file.path, sha256: file.sha256, bytes: file.bytes, kind: file.kind,
      ...(file.rowId ? { rowId: file.rowId, channel: file.channel } : {}) }); return path;
  };
  const rows = [...new Set([...b.rows.map(r => r.id), ...a.rows.map(r => r.id)])].map((id, index) => {
    const previous = oldRows.get(id) ?? null, current = newRows.get(id) ?? null;
    const changedFields = previous && current ? fields.filter(k => json(previous[k]) !== json(current[k])) : [];
    const kind = !previous ? 'added' : !current ? 'removed' : changedFields.length ? 'changed' : 'same';
    const previousPosition = oldPositions.get(id) ?? null, currentPosition = newPositions.get(id) ?? null;
    const channels = CHANNELS.map(channel => {
      const oldFile = a.files.find(f => f.rowId === id && f.channel === channel) ?? null;
      const newFile = b.files.find(f => f.rowId === id && f.channel === channel) ?? null;
      const equality = oldFile && newFile ? oldFile.sha256 === newFile.sha256 && oldFile.bytes === newFile.bytes ? 'equal' : 'different'
        : newFile ? 'current-only' : oldFile ? 'previous-only' : 'neither';
      const selected = kind !== 'same' || brandFields.length > 0 || equality === 'different' || equality === 'current-only' || equality === 'previous-only';
      return { channel, equality, previousFile: oldFile ? fileRecord(oldFile) : null, currentFile: newFile ? fileRecord(newFile) : null,
        previousStatus: previous?.cells.find(c => c.target === channel) ?? null,
        currentStatus: current?.cells.find(c => c.target === channel) ?? null,
        production: b.version === 2 ? b.render.cells.find(c => c.id === id && c.channel === channel)?.outcome ?? null : null,
        previousAsset: selected && oldFile ? retain('previous', oldFile, `${index}-${channel}.png`) : null,
        currentAsset: selected && newFile ? retain('current', newFile, `${index}-${channel}.png`) : null };
    });
    const visualChange = channels.some(c => c.equality !== 'equal' && c.equality !== 'neither');
    return { id, index, previous, current, kind, changedFields, channels, previousPosition, currentPosition,
      rowMoved: !!previous && !!current && previous.row !== current.row,
      pageMoved: !!previousPosition && !!currentPosition && previousPosition.page !== currentPosition.page,
      positionMoved: !!previousPosition && !!currentPosition && json(previousPosition) !== json(currentPosition),
      recovery: !!previous && !!current && previous.cells.some((c, i) => c.status === 'held' && current.cells[i]!.status === 'ready'),
      becameHeld: !!previous && !!current && previous.cells.some((c, i) => c.status === 'ready' && current.cells[i]!.status === 'held'),
      attention: kind !== 'same' || visualChange || !!current?.reasons.length || brandFields.length > 0,
      visualChange };
  });
  const pdfs = (['previous', 'current'] as const).map(side => {
    const plan = evidence[side].plan, file = plan.files.find(f => f.kind === 'line-sheet');
    return { side, pages: plan.pages, file: file ?? null, asset: file ? retain(side, file, 'buyer-line-sheet.pdf') : null };
  });
  const cells = rows.flatMap(r => r.channels), shared = rows.filter(r => r.previousPosition && r.currentPosition);
  return { version: 1, brandFields, rows, pdfs, assets, summary: {
    productionRecorded: b.version === 2, reuseDeclared: b.version === 2 && b.render.previous !== null,
    previousRows: a.rows.length, currentRows: b.rows.length, added: rows.filter(r => r.kind === 'added').length,
    removed: rows.filter(r => r.kind === 'removed').length, changed: rows.filter(r => r.kind === 'changed').length,
    same: rows.filter(r => r.kind === 'same').length, offered: cells.filter(c => c.currentFile).length,
    equal: cells.filter(c => c.equality === 'equal').length, different: cells.filter(c => c.equality === 'different').length,
    currentOnly: cells.filter(c => c.equality === 'current-only').length, previousOnly: cells.filter(c => c.equality === 'previous-only').length,
    held: cells.filter(c => c.currentStatus?.status === 'held').length,
    rendered: cells.filter(c => c.production === 'rendered').length, reused: cells.filter(c => c.production === 'reused').length,
    renderedRowIds: rows.filter(r => r.channels.some(c => c.production === 'rendered')).map(r => r.id),
    previousPages: a.pages.length, currentPages: b.pages.length, previousBuyerRows: oldPositions.size, currentBuyerRows: newPositions.size,
    sharedBuyerRows: shared.length, pageMoved: shared.filter(r => r.pageMoved).length, positionMoved: shared.filter(r => r.positionMoved).length,
    equalButRowMoved: rows.filter(r => r.rowMoved && r.channels.every(c => c.equality === 'equal' || c.equality === 'neither')).length,
    copiedPngs: assets.filter(f => f.kind === 'channel').length, copiedPdfs: assets.filter(f => f.kind === 'line-sheet').length,
    copiedBytes: assets.reduce((n, f) => n + f.bytes, 0),
  } };
}
export type Comparison = ReturnType<typeof compare>;
