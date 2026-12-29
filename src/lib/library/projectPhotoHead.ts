import { isRecord } from '@/lib/guards';
import type {
  LibraryDocumentRef,
  LibraryImportedSnapshotProvenance,
  LibraryPhotoReplacement,
  LibraryPhotoReplacementLineage,
} from './types';

export interface ProjectPhotoHead {
  readonly tileDocumentId: string | null;
  readonly revisionAtAdd: number | null;
}

export type ProjectPhotoConflictOrigin = 'local' | 'peer';

const MAX_REPLACEMENT_ID_LENGTH = 256;
export const MAX_REPLACEMENT_VERSION_IDS = 128;
/** Maximum existing shelf versions before replacing (archiving the current head adds 1 entry). */
export const MAX_REPLACEMENT_PRIOR_VERSIONS = MAX_REPLACEMENT_VERSION_IDS - 1;
export const MAX_REPLACEMENT_EPOCHS = 128;
const MAX_REPLACEMENT_LINEAGE_ENTRIES = 4096;

function isBoundedId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_REPLACEMENT_ID_LENGTH;
}

function isValidReplacementLineage(value: unknown): value is LibraryPhotoReplacementLineage {
  if (!isRecord(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(value);
  if (keys.length !== 3) return false;
  for (const required of ['activeEpoch', 'maxEpoch', 'epochs'] as const) {
    const desc = descriptors[required];
    if (!desc || !desc.enumerable || !('value' in desc)) return false;
  }
  const { activeEpoch, maxEpoch, epochs } = value;
  if (typeof activeEpoch !== 'number' || !Number.isSafeInteger(activeEpoch)
    || typeof maxEpoch !== 'number' || !Number.isSafeInteger(maxEpoch)
    || activeEpoch < 0 || maxEpoch < 1 || activeEpoch > maxEpoch || maxEpoch > MAX_REPLACEMENT_EPOCHS) {
    return false;
  }
  if (!Array.isArray(epochs) || epochs.length < 1 || epochs.length > MAX_REPLACEMENT_LINEAGE_ENTRIES
    || Reflect.ownKeys(epochs).length !== epochs.length + 1) {
    return false;
  }
  const seen = new Set<string>();
  let hasPreReplaceAnchor = activeEpoch === 0;
  for (let index = 0; index < epochs.length; index += 1) {
    const itemDesc = Object.getOwnPropertyDescriptor(epochs, index.toString());
    if (!itemDesc?.enumerable || !('value' in itemDesc)) return false;
    const entry = itemDesc.value;
    if (!Array.isArray(entry) || entry.length !== 2 || Reflect.ownKeys(entry).length !== 3) return false;
    const idDesc = Object.getOwnPropertyDescriptor(entry, '0');
    const epDesc = Object.getOwnPropertyDescriptor(entry, '1');
    if (!idDesc?.enumerable || !('value' in idDesc) || !epDesc?.enumerable || !('value' in epDesc)) return false;
    const id = idDesc.value;
    const ep = epDesc.value;
    if (!isBoundedId(id) || seen.has(id)) return false;
    if (typeof ep !== 'number' || !Number.isSafeInteger(ep) || ep < 0 || ep > maxEpoch) return false;
    if (ep === 0) hasPreReplaceAnchor = true;
    seen.add(id);
  }
  return hasPreReplaceAnchor;
}

export function isValidPhotoReplacement(value: unknown): value is LibraryPhotoReplacement {
  if (!isRecord(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(value);
  const hasLineage = 'lineage' in descriptors;
  if (keys.length !== (hasLineage ? 4 : 3)) return false;
  for (const required of ['tileDocumentId', 'archivedVersionId', 'priorVersionIds'] as const) {
    const desc = descriptors[required];
    if (!desc || !desc.enumerable || !('value' in desc)) return false;
  }
  if (hasLineage) {
    const lineageDesc = descriptors.lineage;
    if (!lineageDesc || !lineageDesc.enumerable || !('value' in lineageDesc)
      || !isValidReplacementLineage(lineageDesc.value)) {
      return false;
    }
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
 * Active replacement epoch for `ref`: `0` when the photo has never been replaced
 * or has been restored to a pre-replace version, `1` for legacy markers without
 * `lineage`, and `lineage.activeEpoch` otherwise.
 */
export function photoReplacementEpoch(
  ref: Pick<LibraryDocumentRef, 'replacedSource'> | undefined,
): number {
  const replacement = readPhotoReplacement(ref);
  if (!replacement) return 0;
  return replacement.lineage?.activeEpoch ?? 1;
}

export function versionEpochInReplacement(replacement: LibraryPhotoReplacement, versionId: string): number {
  if (replacement.lineage) {
    const entry = replacement.lineage.epochs.find(pair => pair[0] === versionId);
    return entry ? entry[1] : replacement.lineage.activeEpoch;
  }
  return replacement.priorVersionIds.includes(versionId) ? 0 : 1;
}

/**
 * The person saved this photo from the editor (here, or before a backup/safety copy brought it over). A replaced file
 * also shelves a version, but is not an edit. The first save of a photo linked to a file shelves none: that file stays
 * its original.
 */
export function photoHasOwnEdit(ref: LibraryDocumentRef): boolean {
  const { source } = ref;
  // An Undo shelves the edit it took back: what counts is the photo as it is now, and this one is its original again.
  if (source.kind === 'handle' || source.kind === 'folder') return false;
  if (source.kind === 'snapshot' && source.tileDocumentId === ref.importedSnapshot?.tileDocumentId) return false;
  const epoch = photoReplacementEpoch(ref);
  if (source.kind === 'snapshot' && (ref.editedBefore || epoch === 0 && (ref.edited === true || ref.originalHandle || ref.originalFolder))) return true;
  // A photo opened by itself and then saved has no link and no version, only the revision it was saved at: 1 as opened,
  // more once changed. An imported file, or an original put back, carries its file's hash and may have any revision.
  if (source.kind === 'snapshot' && epoch === 0 && !ref.importedSnapshot && ref.sourceByteHash === undefined && (ref.revisionAtAdd ?? 1) > 1) return true;
  const versions = ref.versions ?? [];
  const replacement = readPhotoReplacement(ref);
  if (!replacement) return versions.length > 0;
  return versions.some(version => versionEpochInReplacement(replacement, version.id) === epoch);
}

/**
 * Returns the snapshot tile ids belonging to the photo's active epoch once the
 * photo has a replacement marker, or `null` when the photo has never been replaced.
 */
export function postReplaceTileDocumentIds(
  ref: Pick<LibraryDocumentRef, 'source' | 'versions' | 'replacedSource'>,
): ReadonlySet<string> | null {
  const replacement = readPhotoReplacement(ref);
  if (!replacement) return null;
  const activeEpoch = replacement.lineage?.activeEpoch ?? 1;
  const postReplace = new Set<string>([replacement.tileDocumentId]);
  if (ref.source.kind === 'snapshot') {
    postReplace.add(ref.source.tileDocumentId);
  }
  for (const version of ref.versions ?? []) {
    if (versionEpochInReplacement(replacement, version.id) === activeEpoch) {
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

const IMPORTED_SNAPSHOT_HASH_PATTERN = /^[0-9a-f]{64}$/u;

export function isValidImportedSourceFilename(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 1024;
}

export function isValidImportedSnapshotProvenance(value: unknown): value is LibraryImportedSnapshotProvenance {
  if (!isRecord(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const filename = descriptors.sourceFilename;
  if (Reflect.ownKeys(value).length !== (filename ? 6 : 5)
    || (filename && (!filename.enumerable || !('value' in filename) || !isValidImportedSourceFilename(filename.value)))) return false;
  for (const key of ['tileDocumentId', 'revision', 'sourceByteHash', 'byteLength', 'compositeHash'] as const) {
    const desc = descriptors[key];
    if (!desc || !desc.enumerable || !('value' in desc)) return false;
  }
  const { tileDocumentId, revision, sourceByteHash, byteLength, compositeHash } = value;
  return isBoundedId(tileDocumentId)
    && typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0
    && typeof sourceByteHash === 'string' && IMPORTED_SNAPSHOT_HASH_PATTERN.test(sourceByteHash)
    && typeof byteLength === 'number' && Number.isSafeInteger(byteLength) && byteLength >= 0
    && typeof compositeHash === 'string' && IMPORTED_SNAPSHOT_HASH_PATTERN.test(compositeHash);
}
