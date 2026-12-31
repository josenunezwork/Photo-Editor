/**
 * Synchronous row planners for optional Library document-version work.
 *
 * These functions receive a fresh transaction preimage from `libraryDb` and
 * return only the proposed row plus a refusal reason. Database ownership,
 * locking, validation, tile-reference admission, cleanup journals, and writes
 * remain in `libraryDb`. `verifiedVersionPicture` runs before that transaction and only reads.
 */

import type {
  LibraryDocumentRef,
  LibraryDocumentVersion,
  LibraryPhotoReplacement,
  LibraryProject,
  SnapshotFidelity,
} from './types';

import { loadProjectDocuments } from './projectDocumentAccess';
import {
  isValidPhotoReplacement,
  matchesProjectPhotoHead,
  MAX_REPLACEMENT_VERSION_IDS,
  readPhotoReplacement,
  versionEpochInReplacement,
  type ProjectPhotoHead,
} from './projectPhotoHead';

interface ProjectPhotoWriteExpectation {
  readonly expectedHead?: ProjectPhotoHead;
  readonly expectedProjectCreatedAt?: number;
  readonly assertMaySave?: () => boolean;
}

function mayWritePhoto(project: LibraryProject, ref: LibraryDocumentRef, expected?: ProjectPhotoWriteExpectation): boolean {
  return project.deletedAt === undefined
    && (expected?.expectedProjectCreatedAt === undefined || expected.expectedProjectCreatedAt === project.createdAt)
    && (!expected?.expectedHead || matchesProjectPhotoHead(ref, expected.expectedHead));
}

export type CapacitySafeVersionRefusalV1 =
  | 'version-slots-full'
  | 'source-moved'
  | 'context-moved'
  | 'ref-not-snapshot'
  | 'head-moved'
  | 'version-count-moved'
  | 'project-chain-moved'
  | 'version-already-reserved'
  | 'reserved-version-missing';

export type CapacitySafeVersionResultV1 =
  | { readonly status: 'changed'; readonly project: LibraryProject }
  | { readonly status: 'refused'; readonly reason: CapacitySafeVersionRefusalV1 }
  | { readonly status: 'unchanged' };

export interface CapacitySafeVersionOptionsV1 extends ProjectPhotoWriteExpectation {
  /** Live source/Keep fence, evaluated synchronously against the transaction preimage. */
  readonly assertMaySave?: () => boolean;
  readonly mode: 'archive-head' | 'preserve-head' | 'install-head';
  readonly expectedHeadTileDocumentId?: string;
  readonly expectedHeadRevisionAtAdd?: number | null;
  readonly expectedExampleHead?: Readonly<{
    documentRefId: string;
    headTileDocumentId: string;
    revisionAtAdd: number | null;
    versionCount: number;
  }>;
  readonly projectContext?: Readonly<{
    ticket: import('./creativeContinuityDb').ProjectContextTicketV1;
    incarnation: string;
    manifestDigest: string;
  }>;
  readonly expectedVersionCount?: number;
  readonly expectedProjectUpdatedAt?: number;
  readonly reservedVersionId?: string;
}

export interface ProjectDocumentVersionNextV1 {
  tileDocumentId: string;
  estimatedBytes: number;
  fidelity?: SnapshotFidelity;
  thumbnail?: string | null;
  title?: string;
  width?: number;
  height?: number;
  layerCount?: number;
  revision?: number;
  sourceByteHash?: string;
}

export interface VersionSaveEvictionOptionsV1 extends ProjectPhotoWriteExpectation {
  /** Pin this existing version (“keep forever”) in the same transaction so it is never auto-removed. */
  readonly pinVersionId?: string;
  /** Exact unpinned version id confirmed by the user for replacement; mismatches refuse to evict. */
  readonly allowEvictVersionId?: string;
}

function sortVersionsChronological(versions: readonly LibraryDocumentVersion[]): LibraryDocumentVersion[] {
  return [...versions].sort(
    (left, right) => (left.savedAt - right.savedAt) || left.id.localeCompare(right.id),
  );
}

/**
 * Whether saving one more unpinned version would exceed `maxVersions`.
 * Pinned (“keep forever”) versions never consume slots, and an active head that
 * came from a pinned version (`headPinned`) archives pinned too.
 */
export function isVersionShelfFull(
  ref: Pick<LibraryDocumentRef, 'versions' | 'headPinned'>,
  maxVersions: number,
): boolean {
  if (ref.headPinned) return false;
  return (ref.versions ?? []).filter((version) => !version.pinned).length >= maxVersions;
}

/**
 * Returns the oldest unpinned version that saving one new version would evict
 * once unpinned versions exceed `maxVersions`, or `null` when nothing drops.
 * Pinned versions are never eligible for automatic removal.
 */
export function findVersionToEvictOnSave(
  ref: Pick<LibraryDocumentRef, 'versions' | 'headPinned'>,
  maxVersions: number,
): LibraryDocumentVersion | null {
  if (ref.headPinned) return null;
  const unpinned = sortVersionsChronological(ref.versions ?? []).filter((version) => !version.pinned);
  return unpinned.length + 1 > maxVersions ? (unpinned[0] ?? null) : null;
}

export function planProjectDocumentVersionV1(
  project: LibraryProject,
  refId: string,
  next: ProjectDocumentVersionNextV1,
  versionId: string,
  savedAt: number,
  maxVersions: number,
  options?: VersionSaveEvictionOptionsV1,
): LibraryProject | null {
  const ref = project.documents.find((document) => document.id === refId);
  if (!ref || ref.source.kind !== 'snapshot' || !mayWritePhoto(project, ref, options)
    || options?.assertMaySave?.() === false) return null;
  const priorVersions = options?.pinVersionId
    ? (ref.versions ?? []).map((version) =>
        version.id === options.pinVersionId ? { ...version, pinned: true } : version)
    : [...(ref.versions ?? [])];
  if (options?.pinVersionId && !priorVersions.some((version) => version.id === options.pinVersionId && version.pinned)) {
    return null;
  }
  const archivedHead: LibraryDocumentVersion = {
    id: versionId,
    tileDocumentId: ref.source.tileDocumentId,
    savedAt,
    estimatedBytes: ref.storageBytes ?? 0,
    revisionAtSave: ref.revisionAtAdd ?? 0,
    fidelity: ref.source.fidelity,
    title: ref.title,
    width: ref.width,
    height: ref.height,
    layerCount: ref.layerCount,
    ...(ref.headPinned ? { pinned: true } : {}),
    ...(ref.sourceByteHash !== undefined ? { sourceByteHash: ref.sourceByteHash } : {}),
  };
  const combined = sortVersionsChronological([...priorVersions, archivedHead]);
  // Restoring or unpinning a pinned version can leave more unpinned ones than `maxVersions`. Such a shelf only may
  // not grow: asking for its whole surplus would refuse every save, since the person confirms one version at a time.
  const limit = Math.max(maxVersions, (ref.versions ?? []).filter((version) => !version.pinned).length);
  // Chosen among the earlier versions, as `findVersionToEvictOnSave` does: after the clock was set back, the head
  // archived just now would sort as the oldest.
  const unpinned = sortVersionsChronological(priorVersions).filter((version) => !version.pinned);
  const evictCount = archivedHead.pinned ? 0 : Math.max(0, unpinned.length + 1 - limit);
  const evictedIds = new Set(unpinned.slice(0, evictCount).map((version) => version.id));
  // A version is only ever removed by name: no confirmed id, no eviction.
  // A named version that would not be the one to go is a stale choice: refuse it too.
  const named = options?.allowEvictVersionId;
  if ((evictedIds.size > 0 || named !== undefined)
    && (named === undefined || evictedIds.size !== 1 || !evictedIds.has(named))) {
    return null;
  }
  const retainedVersions = evictedIds.size === 0
    ? combined
    : combined.filter((version) => version.pinned || !evictedIds.has(version.id));
  const { sourceByteHash: _priorHash, importedSnapshot: _priorImportedSnapshot, headPinned: _priorHeadPinned, ...refWithoutHash } = ref;
  const updatedRef: LibraryDocumentRef = {
    ...refWithoutHash,
    source: {
      kind: 'snapshot',
      tileDocumentId: next.tileDocumentId,
      fidelity: next.fidelity ?? ref.source.fidelity,
    },
    storageBytes: next.estimatedBytes,
    ...(next.thumbnail !== undefined ? { thumbnail: next.thumbnail } : {}),
    ...(next.sourceByteHash !== undefined ? { sourceByteHash: next.sourceByteHash } : {}),
    title: next.title ?? ref.title,
    width: next.width ?? ref.width,
    height: next.height ?? ref.height,
    layerCount: next.layerCount ?? ref.layerCount,
    revisionAtAdd: next.revision ?? ref.revisionAtAdd,
    versions: retainedVersions,
  };
  return {
    ...project,
    updatedAt: Math.max(savedAt, project.updatedAt + 1),
    documents: project.documents.map((document) => document.id === refId ? updatedRef : document),
  };
}

interface CapacitySafeVersionPlanV1 {
  readonly project: LibraryProject | null;
  readonly refusal: CapacitySafeVersionRefusalV1 | null;
}

export function planCapacitySafeProjectDocumentVersionV1(
  project: LibraryProject,
  refId: string,
  next: ProjectDocumentVersionNextV1,
  versionId: string,
  savedAt: number,
  maxVersions: number,
  options?: CapacitySafeVersionOptionsV1,
): CapacitySafeVersionPlanV1 {
  const ref = project.documents.find((document) => document.id === refId);
  if (!ref) return { project: null, refusal: null };
  if (!mayWritePhoto(project, ref, options)) return { project: null, refusal: 'head-moved' };
  if (ref.source.kind !== 'snapshot') return { project: null, refusal: 'ref-not-snapshot' };

  const retained = ref.versions ?? [];
  if (options?.assertMaySave && !options.assertMaySave()) {
    return { project: null, refusal: 'source-moved' };
  }
  if (options?.expectedExampleHead) {
    const expected = options.expectedExampleHead;
    const example = project.documents.find((document) => document.id === expected.documentRefId);
    if (!example || example.source.kind !== 'snapshot'
      || example.source.tileDocumentId !== expected.headTileDocumentId
      || (example.revisionAtAdd ?? null) !== expected.revisionAtAdd
      || (example.versions?.length ?? 0) !== expected.versionCount) {
      return { project: null, refusal: 'source-moved' };
    }
  }
  if (!matchesProjectPhotoHead(ref, { tileDocumentId: options?.expectedHeadTileDocumentId, revisionAtAdd: options?.expectedHeadRevisionAtAdd })) {
    return { project: null, refusal: 'head-moved' };
  }
  if (options?.expectedVersionCount !== undefined && options.expectedVersionCount !== retained.length) {
    return { project: null, refusal: 'version-count-moved' };
  }
  if (options?.expectedProjectUpdatedAt !== undefined
    && options.expectedProjectUpdatedAt !== project.updatedAt) {
    return { project: null, refusal: 'project-chain-moved' };
  }

  const mode = options?.mode ?? 'archive-head';
  if (mode === 'install-head') {
    const reserved = options?.reservedVersionId === undefined
      ? undefined
      : retained.find((version) => version.id === options.reservedVersionId);
    if (!reserved || reserved.tileDocumentId !== ref.source.tileDocumentId) {
      return { project: null, refusal: 'reserved-version-missing' };
    }
    const { sourceByteHash: _priorInstallHash, importedSnapshot: _priorInstallImportedSnapshot, headPinned: _priorInstallHeadPinned, ...refWithoutInstallHash } = ref;
    const installedRef: LibraryDocumentRef = {
      ...refWithoutInstallHash,
      source: {
        kind: 'snapshot',
        tileDocumentId: next.tileDocumentId,
        fidelity: next.fidelity ?? ref.source.fidelity,
      },
      storageBytes: next.estimatedBytes,
      ...(next.thumbnail !== undefined ? { thumbnail: next.thumbnail } : {}),
      ...(next.sourceByteHash !== undefined ? { sourceByteHash: next.sourceByteHash } : {}),
      title: next.title ?? ref.title,
      width: next.width ?? ref.width,
      height: next.height ?? ref.height,
      layerCount: next.layerCount ?? ref.layerCount,
      revisionAtAdd: next.revision ?? ref.revisionAtAdd,
      versions: retained,
    };
    return {
      refusal: null,
      project: {
        ...project,
        updatedAt: Math.max(savedAt, project.updatedAt + 1),
        documents: project.documents.map((document) => document.id === refId ? installedRef : document),
      },
    };
  }

  const archivedHead: LibraryDocumentVersion = {
    id: versionId,
    tileDocumentId: ref.source.tileDocumentId,
    savedAt,
    estimatedBytes: ref.storageBytes ?? 0,
    revisionAtSave: ref.revisionAtAdd ?? 0,
    fidelity: ref.source.fidelity,
    title: ref.title,
    width: ref.width,
    height: ref.height,
    layerCount: ref.layerCount,
    ...(ref.headPinned ? { pinned: true } : {}),
    ...(ref.sourceByteHash !== undefined ? { sourceByteHash: ref.sourceByteHash } : {}),
  };
  if (mode === 'preserve-head' && retained.some((version) => version.id === versionId)) {
    return { project: null, refusal: 'version-already-reserved' };
  }
  const combined = sortVersionsChronological([...retained, archivedHead]);
  const unpinnedCount = combined.filter((version) => !version.pinned).length;
  if (unpinnedCount > maxVersions) return { project: null, refusal: 'version-slots-full' };

  if (mode === 'preserve-head') {
    if (next.tileDocumentId !== ref.source.tileDocumentId) {
      return { project: null, refusal: 'head-moved' };
    }
    const reservedRef: LibraryDocumentRef = { ...ref, versions: combined };
    return {
      refusal: null,
      project: {
        ...project,
        updatedAt: Math.max(savedAt, project.updatedAt + 1),
        documents: project.documents.map((document) => document.id === refId ? reservedRef : document),
      },
    };
  }

  const { sourceByteHash: _priorHeadHash, importedSnapshot: _priorHeadImportedSnapshot, headPinned: _priorHeadPinned, ...refWithoutHeadHash } = ref;
  const updatedRef: LibraryDocumentRef = {
    ...refWithoutHeadHash,
    source: {
      kind: 'snapshot',
      tileDocumentId: next.tileDocumentId,
      fidelity: next.fidelity ?? ref.source.fidelity,
    },
    storageBytes: next.estimatedBytes,
    ...(next.thumbnail !== undefined ? { thumbnail: next.thumbnail } : {}),
    ...(next.sourceByteHash !== undefined ? { sourceByteHash: next.sourceByteHash } : {}),
    title: next.title ?? ref.title,
    width: next.width ?? ref.width,
    height: next.height ?? ref.height,
    layerCount: next.layerCount ?? ref.layerCount,
    revisionAtAdd: next.revision ?? ref.revisionAtAdd,
    versions: combined,
  };
  return {
    refusal: null,
    project: {
      ...project,
      updatedAt: Math.max(savedAt, project.updatedAt + 1),
      documents: project.documents.map((document) => document.id === refId ? updatedRef : document),
    },
  };
}

export interface RestoreProjectDocumentVersionExpectationV1 {
  readonly expectedProjectIncarnation?: string;
  readonly expectedProjectUpdatedAt?: number;
  readonly expectedProjectCreatedAt?: number;
  readonly expectedHeadTileDocumentId: string | null;
  readonly expectedHeadRevisionAtAdd: number | undefined;
  readonly expectedVersionTileDocumentId: string;
  readonly expectedVersionRevisionAtSave: number;
  readonly expectedVersionSavedAt: number;
}

export type RestoreProjectDocumentVersionConflictV1 =
  | 'project-incarnation-moved'
  | 'open-in-editor'
  | 'project-chain-moved'
  | 'ref-missing'
  | 'ref-not-snapshot'
  | 'head-moved'
  | 'version-missing'
  | 'version-moved'
  | 'archive-id-conflict'
  | 'version-picture-missing';

interface RestoreProjectDocumentVersionPlanV1 {
  readonly project: LibraryProject | null;
  readonly conflict: RestoreProjectDocumentVersionConflictV1 | null;
}

/**
 * Updates `replacedSource` when a version-shelf entry becomes the active head,
 * rewriting `activeEpoch` (including `0` when restoring a pre-replace version)
 * so Keeps from other replacement epochs never count toward the restored head.
 */
function restorePhotoReplacement(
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

export function planRestoreProjectDocumentVersionV1(
  project: LibraryProject,
  refId: string,
  versionId: string,
  archivedHeadId: string,
  savedAt: number,
  expected?: RestoreProjectDocumentVersionExpectationV1,
  assertMayRestore?: () => boolean,
  restoredThumbnail?: string | null,
): RestoreProjectDocumentVersionPlanV1 {
  const ref = project.documents.find((document) => document.id === refId);
  const isLinked = ref?.source.kind === 'handle' || ref?.source.kind === 'folder';
  if (expected) {
    if (assertMayRestore && !assertMayRestore()) return { project: null, conflict: 'open-in-editor' };
    if (project.deletedAt !== undefined
      || expected.expectedProjectCreatedAt !== undefined && project.createdAt !== expected.expectedProjectCreatedAt) {
      return { project: null, conflict: 'project-incarnation-moved' };
    }
    if (expected.expectedProjectUpdatedAt !== undefined && project.updatedAt !== expected.expectedProjectUpdatedAt) {
      return { project: null, conflict: 'project-chain-moved' };
    }
    if (!ref) return { project: null, conflict: 'ref-missing' };
    if (ref.source.kind !== 'snapshot' && !(isLinked && expected.expectedHeadTileDocumentId === null)) {
      return { project: null, conflict: 'ref-not-snapshot' };
    }
    if (!matchesProjectPhotoHead(ref, { tileDocumentId: expected.expectedHeadTileDocumentId,
      revisionAtAdd: expected.expectedHeadRevisionAtAdd ?? null })) {
      return { project: null, conflict: 'head-moved' };
    }
  }
  if (!ref || (ref.source.kind !== 'snapshot' && !isLinked)) return { project: null, conflict: null };

  const target = (ref.versions ?? []).find((version) => version.id === versionId);
  if (expected) {
    if (!target) return { project: null, conflict: 'version-missing' };
    if (target.tileDocumentId !== expected.expectedVersionTileDocumentId
      || target.revisionAtSave !== expected.expectedVersionRevisionAtSave
      || target.savedAt !== expected.expectedVersionSavedAt) {
      return { project: null, conflict: 'version-moved' };
    }
    if (ref.source.kind === 'snapshot' && (!archivedHeadId || (ref.versions ?? []).some((version) => version.id === archivedHeadId))) {
      return { project: null, conflict: 'archive-id-conflict' };
    }
  }
  if (!target) return { project: null, conflict: null };

  if (ref.source.kind === 'handle' || ref.source.kind === 'folder') {
    const {
      replacedSource: _clearedReplacement,
      sourceByteHash: _clearedHash,
      importedSnapshot: _clearedImportedSnapshot,
      headPinned: _clearedHeadPinned,
      ...restoredBase
    } = ref;
    const original = ref.source.kind === 'handle'
      ? { originalHandle: ref.source.handle }
      : { originalFolder: { grantId: ref.source.grantId, path: ref.source.path } };
    const versions = (ref.versions ?? []).filter((version) => version !== target);
    const updatedRef: LibraryDocumentRef = {
      ...restoredBase,
      ...original,
      ...(restoredThumbnail !== undefined ? { thumbnail: restoredThumbnail } : { thumbnail: null }),
      ...(target.sourceByteHash !== undefined ? { sourceByteHash: target.sourceByteHash } : {}),
      ...(target.pinned ? { headPinned: true as const } : {}),
      // The photo keeps the name it has now; bringing back older pixels must not overwrite a later rename.
      title: ref.title,
      width: target.width ?? ref.width,
      height: target.height ?? ref.height,
      layerCount: target.layerCount ?? ref.layerCount,
      source: { kind: 'snapshot', tileDocumentId: target.tileDocumentId, fidelity: target.fidelity },
      storageBytes: target.estimatedBytes,
      revisionAtAdd: target.revisionAtSave,
      versions,
    };
    return {
      conflict: null,
      project: {
        ...project,
        updatedAt: Math.max(savedAt, project.updatedAt + 1),
        documents: project.documents.map((document) => document.id === refId ? updatedRef : document),
      },
    };
  }
  if (ref.source.kind !== 'snapshot') return { project: null, conflict: null };

  const archivedHead: LibraryDocumentVersion = {
    id: archivedHeadId,
    tileDocumentId: ref.source.tileDocumentId,
    savedAt,
    estimatedBytes: ref.storageBytes ?? 0,
    revisionAtSave: ref.revisionAtAdd ?? 0,
    fidelity: ref.source.fidelity,
    title: ref.title,
    width: ref.width,
    height: ref.height,
    layerCount: ref.layerCount,
    ...(ref.headPinned ? { pinned: true } : {}),
    ...(ref.sourceByteHash !== undefined ? { sourceByteHash: ref.sourceByteHash } : {}),
  };
  // By entry, not by id: in a damaged row that holds one id twice, the other entry is a version of its own.
  const versions = (ref.versions ?? []).map((version) => version === target ? archivedHead : version);
  const nextReplacedSource = restorePhotoReplacement(ref, target, archivedHeadId, versions);
  const {
    replacedSource: _clearedReplacement,
    sourceByteHash: _clearedHash,
    importedSnapshot: _clearedImportedSnapshot,
    headPinned: _clearedHeadPinned,
    ...restoredBase
  } = ref;
  const updatedRef: LibraryDocumentRef = {
    ...restoredBase,
    ...(nextReplacedSource !== undefined ? { replacedSource: nextReplacedSource } : {}),
    // Without a picture of the restored version the photo shows none: the one it has is of the head put away.
    ...(restoredThumbnail !== undefined ? { thumbnail: restoredThumbnail }
      : target.tileDocumentId !== ref.source.tileDocumentId ? { thumbnail: null } : {}),
    ...(target.sourceByteHash !== undefined ? { sourceByteHash: target.sourceByteHash } : {}),
    ...(target.pinned ? { headPinned: true as const } : {}),
    // The photo keeps the name it has now; bringing back older pixels must not overwrite a later rename.
    title: ref.title,
    width: target.width ?? ref.width,
    height: target.height ?? ref.height,
    layerCount: target.layerCount ?? ref.layerCount,
    source: { kind: 'snapshot', tileDocumentId: target.tileDocumentId, fidelity: target.fidelity },
    storageBytes: target.estimatedBytes,
    revisionAtAdd: target.revisionAtSave,
    versions,
  };
  return {
    conflict: null,
    project: {
      ...project,
      updatedAt: Math.max(savedAt, project.updatedAt + 1),
      documents: project.documents.map((document) => document.id === refId ? updatedRef : document),
    },
  };
}

/**
 * Whether the version's stored picture can still be read on this device, asked before the write transaction, and its
 * thumbnail, rendered once for every caller. Pixels are read only when the row itself looks restorable (else null), so
 * missing projects and stale expectations keep their exact results.
 */
export async function verifiedVersionPicture(project: LibraryProject, refId: string, versionId: string, archivedHeadId: string,
  savedAt: number, expected: RestoreProjectDocumentVersionExpectationV1 | undefined, thumbnail: string | null | undefined,
): Promise<{ readonly tileDocumentId: string; readonly thumbnail: string | null | undefined } | 'missing' | null> {
  const plan = planRestoreProjectDocumentVersionV1(project, refId, versionId, archivedHeadId, savedAt, expected, undefined, thumbnail);
  const target = plan.project && plan.conflict === null
    ? project.documents.find((entry) => entry.id === refId)?.versions?.find((version) => version.id === versionId) : undefined;
  if (!target) return null;
  const { tileDocumentId } = target;
  const fitted = await loadProjectDocuments()
    .then(({ loadProjectDocumentFittedComposite }) => loadProjectDocumentFittedComposite(tileDocumentId, 192)).catch(() => null);
  if (!fitted) return 'missing';
  if (thumbnail !== undefined || typeof document === 'undefined') return { tileDocumentId, thumbnail };
  // Rendering the thumbnail is best-effort once the stored picture is verified readable.
  const rendered = await import('./thumbnailSizing').then(({ pixelsToLibraryThumbnail }) => pixelsToLibraryThumbnail(fitted.pixels)).catch(() => null);
  return { tileDocumentId, thumbnail: rendered ?? undefined };
}
