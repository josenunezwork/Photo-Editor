import { canonical, hash, TARGETS, type ChangesReport, type EditionRelease, type FieldChange, type ReleaseRow, type RowChange } from './contract';
import { pdfContentDigest } from './pdf';

function fields(previous: Record<string, string>, current: Record<string, string>): FieldChange[] {
  return Object.keys(previous).filter(key => previous[key] !== current[key]).map(field => ({ field, previous: previous[field], current: current[field] }));
}
const facts = (row: ReleaseRow): Record<string, string> => ({ sku: row.sku, product: row.product, price: row.price, status: row.status });
const sheetOrder = (release: EditionRelease): string[] => release.rows.filter(row => row.cells.some(cell => cell.target === 'line-sheet' && cell.status === 'ready')).map(row => row.id);

export function compareReleases(previous: EditionRelease, current: EditionRelease, pdfs: { previous?: Buffer; current?: Buffer }): ChangesReport {
  const oldRows = new Map(previous.rows.map(row => [row.id, row])), newRows = new Map(current.rows.map(row => [row.id, row]));
  const rows: RowChange[] = [...new Set([...oldRows.keys(), ...newRows.keys()])].sort().map(id => {
    const before = oldRows.get(id), after = newRows.get(id);
    const changes = before && after ? fields(facts(before), facts(after)) : [];
    const targets = TARGETS.map(target => ({ target,
      previous: before?.cells.find(cell => cell.target === target)?.status ?? 'absent' as const,
      current: after?.cells.find(cell => cell.target === target)?.status ?? 'absent' as const }));
    return { id, kind: !before ? 'added' : !after ? 'removed' : changes.length || targets.some(cell => cell.previous !== cell.current) ? 'changed' : 'unchanged',
      fields: changes, targets, ...(before ? { previousRow: before.row } : {}), ...(after ? { currentRow: after.row } : {}) };
  });
  const oldFiles = new Map(previous.files.map(file => [file.path, file])), newFiles = new Map(current.files.map(file => [file.path, file]));
  const brandChanges = fields({ ...previous.brand }, { ...current.brand });
  const previousOrder = sheetOrder(previous), currentOrder = sheetOrder(current);
  const order = { previous: previousOrder, current: currentOrder, changed: canonical(previousOrder) !== canonical(currentOrder) };
  const sheetFactsEqual = !order.changed && !brandChanges.length && currentOrder.every(id => {
    const before = oldRows.get(id)!, after = newRows.get(id)!;
    return before.sku === after.sku && before.product === after.product && before.price === after.price;
  });
  const artifacts: ChangesReport['artifacts'] = [...new Set([...oldFiles.keys(), ...newFiles.keys()])].sort().map(path => {
    const before = oldFiles.get(path), after = newFiles.get(path), file = after ?? before!;
    let status: ChangesReport['artifacts'][number]['status'] = !before ? 'added' : !after ? 'removed' : before.sha256 === after.sha256 ? 'unchanged' : 'changed';
    let reason = status === 'removed' ? 'Remove this previously delivered file; it is no longer approved.' : status === 'changed' ? 'The approved file content changed.' : status === 'added' ? 'Newly approved file.' : 'The approved file is byte-identical.';
    if (status === 'changed' && before?.kind === 'line-sheet' && after?.kind === 'line-sheet' && sheetFactsEqual && pdfs.previous && pdfs.current
      && pdfContentDigest(pdfs.previous) === pdfContentDigest(pdfs.current)) {
      status = 'metadata-only'; reason = 'Only validated PDF Info dates differ. Keep the previously delivered PDF.';
    }
    return { path, kind: file.kind, ...(file.channel ? { channel: file.channel } : {}), ...(file.rowId ? { rowId: file.rowId } : {}), status, reason,
      ...(before ? { previousSha256: before.sha256, previousBytes: before.bytes } : {}), ...(after ? { currentSha256: after.sha256, currentBytes: after.bytes } : {}) };
  });
  const included = artifacts.filter(file => file.status === 'added' || file.status === 'changed').map(file => file.path);
  const removals = artifacts.filter(file => file.status === 'removed').map(file => file.path);
  return { version: 1, type: 'campaign-changes', previous: { approval: hash(previous.approval), releaseSha256: hash(canonical(previous)) },
    current: { approval: hash(current.approval), releaseSha256: hash(canonical(current)) }, brandChanges, rows, artifacts, order, included, removals,
    noOp: !included.length && !removals.length && !brandChanges.length && !order.changed && rows.every(row => row.kind === 'unchanged') };
}
