import { isRecord } from '@/lib/guards';
import { batchInput, batchRead, refuseHeldOutPath } from './batchJournal';

const role = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const digest = /^[0-9a-f]{64}$/u;
export const COMPARABLE_VIEW_SCHEMA = 'catalogue-comparable-views-v1';
type BindingStatus = 'verified' | 'missing-digest' | 'invalid-digest' | 'source-unavailable' | 'source-mismatch' | 'source-changed-after-analysis';
const approvalReasons: Record<BindingStatus, string> = {
  verified: 'Source matches the approved view and finish.',
  'missing-digest': 'View approval has no source SHA-256.',
  'invalid-digest': 'View approval has an invalid source SHA-256.',
  'source-unavailable': 'Source could not be read to verify its view approval.',
  'source-mismatch': 'Source differs from the approved view and finish.',
  'source-changed-after-analysis': 'Source changed after view analysis.',
};
export interface ComparableViewApproval {
  readonly view: string;
  readonly expectedSourceSha256: string | null;
  readonly status: BindingStatus;
}
interface Label {
  readonly view: string;
  readonly binding?: { expectedSourceSha256: string | null; invalid: boolean };
}

export function approvalReason(approval: ComparableViewApproval | undefined): string | undefined {
  return approval && approval.status !== 'verified' ? approvalReasons[approval.status] : undefined;
}

export function verifyComparableView(label: Label | null | undefined, sha256: string | null | undefined): ComparableViewApproval | undefined {
  if (!label?.binding) return undefined;
  const { expectedSourceSha256, invalid } = label.binding;
  const status = invalid ? 'invalid-digest' : !expectedSourceSha256 ? 'missing-digest'
    : !sha256 ? 'source-unavailable' : expectedSourceSha256 === sha256 ? 'verified' : 'source-mismatch';
  return { view: label.view, expectedSourceSha256, status };
}

export function recheckComparableView(approval: ComparableViewApproval, sha256: string | null): ComparableViewApproval {
  return approval.status === 'verified' && approval.expectedSourceSha256 !== sha256
    ? { ...approval, status: 'source-changed-after-analysis' } : approval;
}

export function effectiveComparableView(label: Label | null | undefined, approval: ComparableViewApproval | undefined): string | null {
  return label?.binding && approval?.status !== 'verified' ? null : label?.view ?? null;
}

export function isComparableViewApproval(value: unknown, sha256: string): value is ComparableViewApproval {
  if (!isRecord(value) || !isComparableViewKey(value.view)) return false;
  const expected = value.expectedSourceSha256;
  switch (value.status) {
    case 'missing-digest':
    case 'invalid-digest': return expected === null;
    case 'verified': return typeof expected === 'string' && digest.test(expected) && expected === sha256;
    case 'source-mismatch': return typeof expected === 'string' && digest.test(expected) && Boolean(sha256) && expected !== sha256;
    case 'source-changed-after-analysis': return typeof expected === 'string' && digest.test(expected) && expected === sha256;
    case 'source-unavailable': return typeof expected === 'string' && digest.test(expected) && !sha256;
    default: return false;
  }
}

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
): Promise<{ schema: typeof COMPARABLE_VIEW_SCHEMA | undefined; labels: ReadonlyMap<string, Label> }> {
  refuseComparableViewPath(await batchInput(refuseComparableViewPath(path)));
  const value: unknown = JSON.parse((await batchRead(path)).toString('utf8'));
  const bound = isRecord(value) && value.schema === COMPARABLE_VIEW_SCHEMA;
  const rows: unknown = bound ? value.labels : value;
  if (!Array.isArray(rows) || !rows.length) throw new Error('Comparable views must be a nonempty JSON array or a versioned approval file with labels');
  const views = new Map<string, Label>();
  for (const row of rows) {
    if (!isRecord(row) || Object.keys(row).some(key => !['path', 'view', 'finish'].includes(key) && !(bound && key === 'sourceSha256'))
      || typeof row.path !== 'string'
      || typeof row.view !== 'string' || typeof row.finish !== 'string'
      || !isComparableViewKey(row.view + '/' + row.finish)) {
      throw new Error('Each comparable view needs path, view and finish, with lowercase hyphenated role labels');
    }
    const source = refuseComparableViewPath(row.path);
    if (!sourcePaths.has(source)) throw new Error('Unknown comparable view source: ' + source);
    if (views.has(source)) throw new Error('Duplicate comparable view source: ' + source);
    const sha256 = row.sourceSha256;
    const expectedSourceSha256 = typeof sha256 === 'string' && digest.test(sha256) ? sha256 : null;
    views.set(source, { view: row.view + '/' + row.finish,
      ...(bound ? { binding: { expectedSourceSha256, invalid: sha256 !== undefined && expectedSourceSha256 === null } } : {}),
    });
  }
  return { schema: bound ? COMPARABLE_VIEW_SCHEMA : undefined, labels: views };
}

export async function readComparableViews(
  path: string,
  sources: readonly { path: string; productGroup: string | null }[],
): Promise<{ schema: typeof COMPARABLE_VIEW_SCHEMA | undefined; labels: ReadonlyMap<string, Label | null> }> {
  const { schema, labels } = await readComparableViewLabels(path, new Set(sources.map(source => source.path)));
  const views = new Map<string, Label | null>(labels);
  const mixed = new Set(sources.filter(source => labels.has(source.path)).map(source => source.productGroup));
  // An unknown view in a declared cohort cannot inherit the old SKU-wide subject target.
  for (const { path, productGroup } of sources) {
    if (productGroup && mixed.has(productGroup) && !views.has(path)) views.set(path, null);
  }
  return { schema, labels: views };
}
