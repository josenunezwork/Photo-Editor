import { isRecord } from '@/lib/guards';
import type {
  LibraryDocumentRef,
  LibraryDocumentVersion,
  LibraryPhotoReplacement,
  LibraryPhotoReplacementLineage,
} from './types';

export interface ProjectPhotoHead {
  readonly tileDocumentId: string | null;
  readonly revisionAtAdd: number | null;
}

export type ProjectPhotoConflictOrigin = 'local' | 'peer';

const MAX_REPLACEMENT_ID_LENGTH = 256;
const MAX_REPLACEMENT_VERSION_IDS = 128;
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

function versionEpochInReplacement(replacement: LibraryPhotoReplacement, versionId: string): number {
  if (replacement.lineage) {
    const entry = replacement.lineage.epochs.find(pair => pair[0] === versionId);
    return entry ? entry[1] : replacement.lineage.activeEpoch;
  }
  return replacement.priorVersionIds.includes(versionId) ? 0 : 1;
}

/**
 * Builds the `replacedSource` marker for an import replacement, preserving
 * per-epoch version lineage when a photo is replaced more than once.
 */
export function buildPhotoReplacementOnUpgrade(
  priorReplacement: LibraryPhotoReplacement | undefined,
  nextTileDocumentId: string,
  archivedVersionId: string,
  versionsAfterArchive: readonly Pick<LibraryDocumentVersion, 'id'>[],
): LibraryPhotoReplacement | null {
  const priorVersionIds = versionsAfterArchive.map(version => version.id);
  if (!priorReplacement) {
    const candidate: LibraryPhotoReplacement = {
      tileDocumentId: nextTileDocumentId,
      archivedVersionId,
      priorVersionIds,
    };
    return isValidPhotoReplacement(candidate) ? candidate : null;
  }
  const priorActiveEpoch = priorReplacement.lineage?.activeEpoch ?? 1;
  const priorMaxEpoch = priorReplacement.lineage?.maxEpoch ?? 1;
  if (priorMaxEpoch >= MAX_REPLACEMENT_EPOCHS) return null;
  const nextEpoch = priorMaxEpoch + 1;
  const epochMap = new Map<string, number>();
  const anchor0 = priorReplacement.lineage
    ? priorReplacement.lineage.epochs.find(entry => entry[1] === 0)?.[0]
    : priorReplacement.archivedVersionId;
  if (anchor0) epochMap.set(anchor0, 0);
  for (const version of versionsAfterArchive) {
    if (version.id === archivedVersionId) {
      epochMap.set(version.id, priorActiveEpoch);
    } else {
      epochMap.set(version.id, versionEpochInReplacement(priorReplacement, version.id));
    }
  }
  const candidate: LibraryPhotoReplacement = {
    tileDocumentId: nextTileDocumentId,
    archivedVersionId,
    priorVersionIds,
    lineage: {
      activeEpoch: nextEpoch,
      maxEpoch: nextEpoch,
      epochs: [...epochMap.entries()],
    },
  };
  return isValidPhotoReplacement(candidate) ? candidate : null;
}

/**
 * Updates `replacedSource` when a version-shelf entry becomes the active head,
 * rewriting `activeEpoch` (including `0` when restoring a pre-replace version)
 * so Keeps from other replacement epochs never count toward the restored head.
 */
export function restorePhotoReplacement(
  ref: Pick<LibraryDocumentRef, 'replacedSource'>,
  restoredVersion: Pick<LibraryDocumentVersion, 'id' | 'tileDocumentId'>,
  archivedHeadId: string,
  versionsAfterRestore: readonly Pick<LibraryDocumentVersion, 'id'>[],
): LibraryPhotoReplacement | undefined {
  const replacement = readPhotoReplacement(ref);
  if (!replacement) return undefined;
  const restoredEpoch = versionEpochInReplacement(replacement, restoredVersion.id);
  const outgoingEpoch = replacement.lineage?.activeEpoch ?? 1;
  const maxEpoch = replacement.lineage?.maxEpoch ?? 1;
  if (!replacement.lineage && outgoingEpoch === 1 && restoredEpoch === 1) {
    const candidate: LibraryPhotoReplacement = {
      tileDocumentId: restoredVersion.tileDocumentId,
      archivedVersionId: replacement.archivedVersionId,
      priorVersionIds: replacement.priorVersionIds,
    };
    return isValidPhotoReplacement(candidate) ? candidate : replacement;
  }
  const epochMap = new Map<string, number>();
  const anchor0 = replacement.lineage
    ? replacement.lineage.epochs.find(entry => entry[1] === 0)?.[0]
    : replacement.archivedVersionId;
  if (anchor0 && anchor0 !== archivedHeadId) epochMap.set(anchor0, 0);
  for (const version of versionsAfterRestore) {
    if (version.id === archivedHeadId) {
      epochMap.set(archivedHeadId, outgoingEpoch);
    } else {
      epochMap.set(version.id, versionEpochInReplacement(replacement, version.id));
    }
  }
  const nonActiveIds: string[] = [];
  for (const version of versionsAfterRestore) {
    if ((epochMap.get(version.id) ?? restoredEpoch) !== restoredEpoch) {
      nonActiveIds.push(version.id);
    }
  }
  const fallbackPriorId = anchor0 ?? replacement.archivedVersionId;
  if (nonActiveIds.length === 0) {
    nonActiveIds.push(fallbackPriorId);
  }
  const priorVersionIds = nonActiveIds.length <= MAX_REPLACEMENT_VERSION_IDS
    ? nonActiveIds
    : [
        ...(anchor0 ? [anchor0] : []),
        ...nonActiveIds.filter(id => id !== anchor0).slice(0, MAX_REPLACEMENT_VERSION_IDS - (anchor0 ? 1 : 0)),
      ];
  const archivedVersionId = priorVersionIds.includes(replacement.archivedVersionId)
    ? replacement.archivedVersionId
    : priorVersionIds[priorVersionIds.length - 1]!;
  const candidate: LibraryPhotoReplacement = {
    tileDocumentId: restoredVersion.tileDocumentId,
    archivedVersionId,
    priorVersionIds,
    lineage: {
      activeEpoch: restoredEpoch,
      maxEpoch,
      epochs: [...epochMap.entries()],
    },
  };
  return isValidPhotoReplacement(candidate) ? candidate : replacement;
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
