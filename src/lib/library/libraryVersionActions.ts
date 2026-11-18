/**
 * Synchronous row planners for optional Library document-version work.
 *
 * These functions receive a fresh transaction preimage from `libraryDb` and
 * return only the proposed row plus a refusal reason. Database ownership,
 * locking, validation, tile-reference admission, cleanup journals, and writes
 * remain in `libraryDb`.
 */

import type {
  LibraryDocumentRef,
  LibraryDocumentVersion,
  LibraryProject,
  SnapshotFidelity,
} from './types';

export interface ProjectPhotoHead {
  readonly tileDocumentId: string | null;
  readonly revisionAtAdd: number | null;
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

interface ProjectPhotoWriteExpectation {
  readonly expectedHead?: ProjectPhotoHead;
  readonly expectedProjectCreatedAt?: number;
  readonly assertMaySave?: () => boolean;
}

function mayWritePhoto(project: LibraryProject, ref: LibraryDocumentRef, expected?: ProjectPhotoWriteExpectation): boolean {
  return (expected?.expectedProjectCreatedAt === undefined || expected.expectedProjectCreatedAt === project.createdAt)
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
 * Returns the oldest unpinned version that saving one new version would evict
 * once unpinned versions exceed `maxVersions`, or `null` when nothing drops.
 * Pinned versions are never eligible for automatic removal.
 */
export function findVersionToEvictOnSave(
  ref: Pick<LibraryDocumentRef, 'versions'>,
  maxVersions: number,
): LibraryDocumentVersion | null {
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
  };
  const combined = sortVersionsChronological([...priorVersions, archivedHead]);
  const unpinned = combined.filter((version) => !version.pinned);
  const evictCount = Math.max(0, unpinned.length - maxVersions);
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
  const updatedRef: LibraryDocumentRef = {
    ...ref,
    source: {
      kind: 'snapshot',
      tileDocumentId: next.tileDocumentId,
      fidelity: next.fidelity ?? ref.source.fidelity,
    },
    storageBytes: next.estimatedBytes,
    ...(next.thumbnail !== undefined ? { thumbnail: next.thumbnail } : {}),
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
    const installedRef: LibraryDocumentRef = {
      ...ref,
      source: {
        kind: 'snapshot',
        tileDocumentId: next.tileDocumentId,
        fidelity: next.fidelity ?? ref.source.fidelity,
      },
      storageBytes: next.estimatedBytes,
      ...(next.thumbnail !== undefined ? { thumbnail: next.thumbnail } : {}),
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

  const updatedRef: LibraryDocumentRef = {
    ...ref,
    source: {
      kind: 'snapshot',
      tileDocumentId: next.tileDocumentId,
      fidelity: next.fidelity ?? ref.source.fidelity,
    },
    storageBytes: next.estimatedBytes,
    ...(next.thumbnail !== undefined ? { thumbnail: next.thumbnail } : {}),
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
  readonly expectedHeadTileDocumentId: string;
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
  | 'archive-id-conflict';

interface RestoreProjectDocumentVersionPlanV1 {
  readonly project: LibraryProject | null;
  readonly conflict: RestoreProjectDocumentVersionConflictV1 | null;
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
  if (expected) {
    if (assertMayRestore && !assertMayRestore()) return { project: null, conflict: 'open-in-editor' };
    if (expected.expectedProjectCreatedAt !== undefined && project.createdAt !== expected.expectedProjectCreatedAt) {
      return { project: null, conflict: 'project-incarnation-moved' };
    }
    if (expected.expectedProjectUpdatedAt !== undefined && project.updatedAt !== expected.expectedProjectUpdatedAt) {
      return { project: null, conflict: 'project-chain-moved' };
    }
    if (!ref) return { project: null, conflict: 'ref-missing' };
    if (ref.source.kind !== 'snapshot') return { project: null, conflict: 'ref-not-snapshot' };
    if (!matchesProjectPhotoHead(ref, { tileDocumentId: expected.expectedHeadTileDocumentId,
      revisionAtAdd: expected.expectedHeadRevisionAtAdd ?? null })) {
      return { project: null, conflict: 'head-moved' };
    }
  }
  if (!ref || ref.source.kind !== 'snapshot') return { project: null, conflict: null };

  const target = (ref.versions ?? []).find((version) => version.id === versionId);
  if (expected) {
    if (!target) return { project: null, conflict: 'version-missing' };
    if (target.tileDocumentId !== expected.expectedVersionTileDocumentId
      || target.revisionAtSave !== expected.expectedVersionRevisionAtSave
      || target.savedAt !== expected.expectedVersionSavedAt) {
      return { project: null, conflict: 'version-moved' };
    }
    if (!archivedHeadId || (ref.versions ?? []).some((version) => version.id === archivedHeadId)) {
      return { project: null, conflict: 'archive-id-conflict' };
    }
  }
  if (!target) return { project: null, conflict: null };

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
  };
  const versions = (ref.versions ?? []).map((version) => version.id === versionId ? archivedHead : version);
  const updatedRef: LibraryDocumentRef = {
    ...ref,
    ...(restoredThumbnail !== undefined ? { thumbnail: restoredThumbnail } : {}),
    title: target.title ?? ref.title,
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
