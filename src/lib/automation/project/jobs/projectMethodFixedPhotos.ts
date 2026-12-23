import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectMethodCoverage, ProjectPhotoLookState } from './projectMethodCoverage';

/**
 * A person's recorded resolution of one run result. It is not a Keep: it writes
 * no History and never counts as kept. The ledger that stores these records lives on the device
 * (`src/ui/projects/projectMethodFixes.ts`); this module only reads them against the current photos.
 */
export type ProjectMethodFixKind = 'by-hand' | 'ask' | 'original' | 'left-out';

export const PROJECT_METHOD_FIX_KINDS: readonly ProjectMethodFixKind[] = Object.freeze(['by-hand', 'ask', 'original', 'left-out']);
/**
 * Fixes that make a photo a result, so a look's own export may add it beside the kept photos. What the project's other
 * exports send, originals included, is decided in `photoStanding.ts`.
 */
export const PROJECT_METHOD_EXPORTED_FIX_KINDS: readonly ProjectMethodFixKind[] = Object.freeze(['by-hand', 'ask']);

export interface ProjectMethodFixHead {
  readonly tileDocumentId: string | null;
  readonly revisionAtAdd: number | null;
  readonly versionCount: number;
}

export interface ProjectMethodFix {
  readonly jobId: string;
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly kind: ProjectMethodFixKind;
  /** The head the run recorded for this photo. */
  readonly recordedHead: ProjectMethodFixHead;
  /** The head the photo had when the person finished the fix. */
  readonly fixedHead: ProjectMethodFixHead;
  readonly decidedAt: number;
}

/**
 * `fixed` ranks above `ready` and `needs-check` and below `kept`. `held` is display only: a `ready` result the
 * person held in Review. Neither is ever recorded; exports and counts read the recorded states.
 */
export type ProjectPhotoResolvedLookState = ProjectPhotoLookState | 'fixed' | 'held';

export function projectMethodFixHead(ref: LibraryDocumentRef): ProjectMethodFixHead | undefined {
  if (ref.source.kind === 'placeholder') return undefined;
  return {
    tileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null,
    revisionAtAdd: ref.revisionAtAdd ?? null,
    versionCount: ref.versions?.length ?? 0,
  };
}

export function sameProjectMethodFixHead(left: ProjectMethodFixHead, right: ProjectMethodFixHead): boolean {
  return left.tileDocumentId === right.tileDocumentId && left.revisionAtAdd === right.revisionAtAdd
    && left.versionCount === right.versionCount;
}

/**
 * A fix is valid only while the photo still has the head it had when the fix finished; any later save, restore or
 * replacement makes the photo unresolved again until the person records a new fix.
 */
export function validFixedPhotoIds(
  documents: readonly LibraryDocumentRef[],
  fixes: readonly ProjectMethodFix[],
  kinds: readonly ProjectMethodFixKind[] = PROJECT_METHOD_FIX_KINDS,
): ReadonlySet<string> {
  const fixed = new Set<string>();
  if (!fixes.length) return fixed;
  const refs = new Map(documents.map(ref => [ref.id, ref]));
  for (const fix of fixes) {
    if (!kinds.includes(fix.kind)) continue;
    const ref = refs.get(fix.documentRefId);
    const head = ref && projectMethodFixHead(ref);
    if (head && sameProjectMethodFixHead(head, fix.fixedHead)) fixed.add(fix.documentRefId);
  }
  return fixed;
}

/** Returns `states` itself when no photo is fixed, so a project without fixes reads exactly as before. */
export function resolveFixedLookStates(
  states: ReadonlyMap<string, ProjectPhotoLookState>,
  fixedPhotoIds: ReadonlySet<string>,
): ReadonlyMap<string, ProjectPhotoResolvedLookState> {
  if (!fixedPhotoIds.size) return states;
  const resolved = new Map<string, ProjectPhotoResolvedLookState>(states);
  for (const id of fixedPhotoIds) if (states.get(id) !== 'kept') resolved.set(id, 'fixed');
  return resolved;
}

/**
 * Reads each `ready` photo in `heldPhotoIds` as `held`; kept, fixed and every other state are left as they are.
 * Returns `resolved` itself when no ready photo is held, so a project without holds reads exactly as before.
 */
export function resolveHeldLookStates(
  resolved: ReadonlyMap<string, ProjectPhotoResolvedLookState>,
  heldPhotoIds: ReadonlySet<string>,
): ReadonlyMap<string, ProjectPhotoResolvedLookState> {
  const held = [...heldPhotoIds].filter(id => resolved.get(id) === 'ready');
  if (!held.length) return resolved;
  const next = new Map(resolved);
  for (const id of held) next.set(id, 'held');
  return next;
}

/**
 * Removes fixed photos from each look's waiting photos, so default run scopes never put a look over a person's fix.
 * Returns `coverage` itself when nothing changes.
 */
export function withoutFixedPhotos(
  coverage: ReadonlyMap<string, ProjectMethodCoverage>,
  fixedPhotoIds: ReadonlySet<string>,
): ReadonlyMap<string, ProjectMethodCoverage> {
  if (!fixedPhotoIds.size || ![...coverage.values()].some(entry => entry.newPhotoIds.some(id => fixedPhotoIds.has(id)))) {
    return coverage;
  }
  return new Map([...coverage].map(([id, entry]) => [id, entry.newPhotoIds.some(photo => fixedPhotoIds.has(photo))
    ? { ...entry, newPhotoIds: entry.newPhotoIds.filter(photo => !fixedPhotoIds.has(photo)) }
    : entry]));
}

/**
 * A reviewed kept-look export may add fixed photos after the photos it was asked for, and nothing else: the request's
 * photos stay first, in order, and every addition is a distinct fixed photo the request did not hold. With no fixed
 * photos this is an exact element-by-element match.
 */
export function reviewedExportKeepsRequest<T extends { readonly id: string }>(
  requested: readonly T[],
  reviewed: readonly T[],
  fixedPhotoIds: ReadonlySet<string> | undefined,
): boolean {
  if (reviewed.length < requested.length || requested.some((photo, index) => reviewed[index] !== photo)) return false;
  const seen = new Set(requested.map(photo => photo.id));
  for (const photo of reviewed.slice(requested.length)) {
    if (!fixedPhotoIds?.has(photo.id) || seen.has(photo.id)) return false;
    seen.add(photo.id);
  }
  return true;
}
