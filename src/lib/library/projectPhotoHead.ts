import { isRecord } from '@/lib/guards';
import type { LibraryDocumentRef, LibraryPhotoReplacement } from './types';

export interface ProjectPhotoHead {
  readonly tileDocumentId: string | null;
  readonly revisionAtAdd: number | null;
}

export type ProjectPhotoConflictOrigin = 'local' | 'peer';

const MAX_REPLACEMENT_ID_LENGTH = 256;
const MAX_REPLACEMENT_VERSION_IDS = 128;

function isBoundedId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_REPLACEMENT_ID_LENGTH;
}

export function isValidPhotoReplacement(value: unknown): value is LibraryPhotoReplacement {
  if (!isRecord(value)) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(value);
  if (keys.length !== 3) return false;
  for (const required of ['tileDocumentId', 'archivedVersionId', 'priorVersionIds'] as const) {
    const desc = descriptors[required];
    if (!desc || !desc.enumerable || !('value' in desc)) return false;
  }
  if (!isBoundedId(value.tileDocumentId) || !isBoundedId(value.archivedVersionId)) return false;
  const prior = value.priorVersionIds;
  if (!Array.isArray(prior) || prior.length < 1 || prior.length > MAX_REPLACEMENT_VERSION_IDS
    || Reflect.ownKeys(prior).length !== prior.length + 1) {
    return false;
  }
  const seen = new Set<string>();
  for (let index = 0; index < prior.length; index += 1) {
    const desc = Object.getOwnPropertyDescriptor(prior, index.toString());
    if (!desc?.enumerable || !('value' in desc) || !isBoundedId(desc.value) || seen.has(desc.value)) {
      return false;
    }
    seen.add(desc.value);
  }
  return seen.has(value.archivedVersionId);
}

/** Malformed markers read as absent so a corrupt side field never breaks a photo or project. */
export function readPhotoReplacement(
  ref: Pick<LibraryDocumentRef, 'replacedSource'> | undefined,
): LibraryPhotoReplacement | undefined {
  return ref && isValidPhotoReplacement(ref.replacedSource) ? ref.replacedSource : undefined;
}

/**
 * Returns the snapshot tile ids belonging to the photo's post-replace lineage,
 * or `null` when the photo has not been replaced.
 */
export function postReplaceTileDocumentIds(
  ref: Pick<LibraryDocumentRef, 'source' | 'versions' | 'replacedSource'>,
): ReadonlySet<string> | null {
  const replacement = readPhotoReplacement(ref);
  if (!replacement) return null;
  const priorIds = new Set(replacement.priorVersionIds);
  const postReplace = new Set<string>([replacement.tileDocumentId]);
  if (ref.source.kind === 'snapshot') {
    postReplace.add(ref.source.tileDocumentId);
  }
  for (const version of ref.versions ?? []) {
    if (!priorIds.has(version.id)) {
      postReplace.add(version.tileDocumentId);
    }
  }
  return postReplace;
}

export function projectPhotoHead(ref: LibraryDocumentRef): ProjectPhotoHead | undefined {
  if (ref.source.kind === 'placeholder') return undefined;
  return { tileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null,
    revisionAtAdd: ref.revisionAtAdd ?? null };
}

export function matchesProjectPhotoHead(ref: LibraryDocumentRef | undefined, expected: Partial<ProjectPhotoHead>): boolean {
  const head = ref && projectPhotoHead(ref);
  return !!head && (expected.tileDocumentId === undefined || head.tileDocumentId === expected.tileDocumentId)
    && (expected.revisionAtAdd === undefined || head.revisionAtAdd === expected.revisionAtAdd);
}
