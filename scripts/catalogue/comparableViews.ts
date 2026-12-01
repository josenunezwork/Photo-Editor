import { isRecord } from '@/lib/guards';
import { batchInput, batchRead, refuseHeldOutPath } from './batchJournal';

const role = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

export function refuseComparableViewPath(path: string): string {
  if (/held[-_]out|hold[-_]out/iu.test(path)) throw new Error('Batch processing refuses held-out paths');
  return refuseHeldOutPath(path);
}

export function isComparableViewKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parts = value.split('/');
  return parts.length === 2 && parts.every(part => part.length <= 64 && role.test(part));
}

export async function readComparableViewLabels(
  path: string,
  sourcePaths: ReadonlySet<string>,
): Promise<ReadonlyMap<string, string>> {
  refuseComparableViewPath(await batchInput(refuseComparableViewPath(path)));
  const value: unknown = JSON.parse((await batchRead(path)).toString('utf8'));
  if (!Array.isArray(value) || !value.length) throw new Error('Comparable views must be a nonempty JSON array');
  const views = new Map<string, string>();
  for (const row of value) {
    if (!isRecord(row) || Object.keys(row).length !== 3 || typeof row.path !== 'string'
      || typeof row.view !== 'string' || typeof row.finish !== 'string'
      || !isComparableViewKey(row.view + '/' + row.finish)) {
      throw new Error('Each comparable view needs path, view and finish, with lowercase hyphenated role labels');
    }
    const source = refuseComparableViewPath(row.path);
    if (!sourcePaths.has(source)) throw new Error('Unknown comparable view source: ' + source);
    if (views.has(source)) throw new Error('Duplicate comparable view source: ' + source);
    views.set(source, row.view + '/' + row.finish);
  }
  return views;
}

export async function readComparableViews(
  path: string,
  sources: readonly { path: string; productGroup: string | null }[],
): Promise<ReadonlyMap<string, string | null>> {
  const labels = await readComparableViewLabels(path, new Set(sources.map(source => source.path)));
  const views = new Map<string, string | null>(labels);
  const mixed = new Set(sources.filter(source => labels.has(source.path)).map(source => source.productGroup));
  // An unknown view in a declared cohort cannot inherit the old SKU-wide subject target.
  for (const { path, productGroup } of sources) {
    if (productGroup && mixed.has(productGroup) && !views.has(path)) views.set(path, null);
  }
  return views;
}
