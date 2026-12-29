import { isVersionShelfFull, planRestoreProjectDocumentVersionV1 } from '@/lib/library/libraryVersionActions';
import type { LibraryDocumentRef, LibraryDocumentSource, LibraryDocumentVersion, LibraryFolderFileLink, LibraryProject, SnapshotFidelity } from '@/lib/library/types';

/**
 * What a set Keep, or an edit given to the set, saved on one project item, so Undo can point the item back at what it was.
 * Undo never deletes or overwrites a stored version or the original file: the kept result is
 * archived as a version and the head pointer moves back.
 */
export type ProjectHeadRevertReceipt =
  | {
      readonly kind: 'version';
      readonly projectId: string;
      readonly refId: string;
      /** The head the Keep installed; Undo refuses once anything else has been saved over it. */
      readonly keptTileDocumentId: string;
      /** The version the Keep archived (the item as it was before the Keep). */
      readonly archivedVersionId: string;
      readonly beforeThumbnail?: string | null;
      readonly beforeImportedSnapshot?: LibraryDocumentRef['importedSnapshot'];
    }
  | {
      readonly kind: 'handle';
      readonly projectId: string;
      readonly refId: string;
      readonly handle: FileSystemFileHandle;
      readonly keptTileDocumentId: string;
      readonly keptFidelity?: SnapshotFidelity;
      readonly keptStorageBytes?: number;
      readonly keptRevision: number;
      readonly beforeThumbnail?: string | null;
      readonly beforeWidth: number;
      readonly beforeHeight: number;
      readonly beforeLayerCount: number;
      readonly beforeRevisionAtAdd?: number;
      readonly beforeStorageBytes?: number;
      /** The sha256 of the file bytes Keep read (the ref's ingest digest after an open-tab Keep); Undo relinks only a match. */
      readonly beforeSourceByteHash?: string;
      /** The byte length of the file Keep read; Undo relinks only a file of this size. */
      readonly beforeFileSize?: number;
      /** Keep could not read the file's bytes: beforeSourceByteHash is the ingest digest, and Undo refuses without one. */
      readonly keepReadFailed?: true;
    }
  /** The 'handle' receipt's twin for a photo linked through a desktop folder grant. */
  | {
      readonly kind: 'folder';
      readonly projectId: string;
      readonly refId: string;
      readonly folder: LibraryFolderFileLink;
      readonly keptTileDocumentId: string;
      readonly keptFidelity?: SnapshotFidelity;
      readonly keptStorageBytes?: number;
      readonly keptRevision: number;
      readonly beforeThumbnail?: string | null;
      readonly beforeWidth: number;
      readonly beforeHeight: number;
      readonly beforeLayerCount: number;
      readonly beforeRevisionAtAdd?: number;
      readonly beforeStorageBytes?: number;
      /** The sha256 of the file bytes Keep read (the ref's ingest digest after an open-tab Keep); Undo relinks only a match. */
      readonly beforeSourceByteHash?: string;
      /** The byte length of the file Keep read; Undo relinks only a file of this size. */
      readonly beforeFileSize?: number;
      /** Keep could not read the file's bytes: beforeSourceByteHash is the ingest digest, and Undo refuses without one. */
      readonly keepReadFailed?: true;
    };

/** Shown when Undo of a linked photo finds its file gone, unreadable or different from the one kept from. */
export const PROJECT_REVERT_LINK_CHANGED_NOTE = 'Not undone: the original file changed or is no longer in its folder, so the kept version stays.';

let linkedRevertChecks = 0;
let archiveLookups = 0;
/** How many times a snapshot Keep looked up the version it archived: a guard test proves Keep reaches it once per Keep. */
export function projectArchiveLookupCount(): number { return archiveLookups; }
/** How many linked-file checks Undo ran: a guard test proves the production Undo reaches the check, and only for linked photos. */
export function projectLinkedRevertCheckCount(): number { return linkedRevertChecks; }

/**
 * Whether a set Keep's Undo may point the photo back at its linked file, returning the verified File so callers
 * can reuse it without reading the file twice. A snapshot photo is not read (`file: null`). A linked photo's file
 * is read query-only (never a permission prompt, nothing written) and must be readable, the size Keep read and,
 * when one was recorded, the sha256 of the bytes Keep read. Any other answer (missing, denied, unavailable,
 * changed or a read error) returns `ok: false`, so the caller refuses and the kept version stays the head.
 * Runs before the Library transaction, which cannot await a file read.
 */
export async function projectRevertLinkVerifiedFile(
  receipt: ProjectHeadRevertReceipt,
): Promise<{ readonly ok: true; readonly file: File | null } | { readonly ok: false }> {
  if (receipt.kind === 'version') return { ok: true, file: null };
  linkedRevertChecks++;
  const source: LibraryDocumentSource = receipt.kind === 'handle' ? { kind: 'handle', handle: receipt.handle }
    : { kind: 'folder', grantId: receipt.folder.grantId, path: receipt.folder.path };
  try {
    const { readLinkedFile } = await import('@/lib/library/linkedSource');
    const read = await readLinkedFile(source, { mustBe: 'whatever-is-there', prompt: false });
    if (!read.ok) return { ok: false };
    if (receipt.beforeFileSize !== undefined && read.file.size !== receipt.beforeFileSize) return { ok: false };
    if (receipt.beforeSourceByteHash === undefined) {
      return receipt.keepReadFailed !== true ? { ok: true, file: read.file } : { ok: false };
    }
    const { sha256Bytes } = await import('@/lib/automation/core/digest');
    const matches = await sha256Bytes(new Uint8Array(await read.file.arrayBuffer())) === receipt.beforeSourceByteHash;
    return matches ? { ok: true, file: read.file } : { ok: false };
  } catch {
    return { ok: false };
  }
}

export async function projectRevertLinkHoldsOriginal(receipt: ProjectHeadRevertReceipt): Promise<boolean> {
  return (await projectRevertLinkVerifiedFile(receipt)).ok;
}

export type ProjectHeadRevertRefusal = 'ref-missing' | 'head-moved' | 'version-missing' | 'version-slots-full';

export type ProjectHeadRevertPlan =
  | { readonly project: LibraryProject; readonly refusal: null }
  | { readonly project: null; readonly refusal: ProjectHeadRevertRefusal };

/** The version a Keep archived is the one holding the item's previous head, wherever the sort put it. */
export function findArchivedHeadVersion(before: LibraryDocumentRef, saved: LibraryDocumentRef): LibraryDocumentVersion | null {
  archiveLookups++;
  if (before.source.kind !== 'snapshot') return null;
  const previousHead = before.source.tileDocumentId;
  const priorIds = new Set((before.versions ?? []).map(version => version.id));
  return (saved.versions ?? []).find(version => version.tileDocumentId === previousHead && !priorIds.has(version.id)) ?? null;
}

/**
 * Plans the per-photo Undo of a set Keep. Pure: the caller runs it inside the project
 * transaction. Nothing is dropped — the kept head always stays as a version.
 */
export function planProjectHeadRevert(
  project: LibraryProject,
  receipt: ProjectHeadRevertReceipt,
  archivedHeadId: string,
  now: number,
  maxVersions: number,
): ProjectHeadRevertPlan {
  const target = project.documents.find(item => item.id === receipt.refId);
  if (!target) return { project: null, refusal: 'ref-missing' };
  if (target.source.kind !== 'snapshot' || target.source.tileDocumentId !== receipt.keptTileDocumentId) {
    return { project: null, refusal: 'head-moved' };
  }

  if (receipt.kind === 'version') {
    // Restoring swaps the archived version and the kept head: both stay stored.
    const plan = planRestoreProjectDocumentVersionV1(project, receipt.refId, receipt.archivedVersionId,
      archivedHeadId, now, undefined, undefined, receipt.beforeThumbnail);
    if (!plan.project) return { project: null, refusal: 'version-missing' };
    const importedSnapshot = receipt.beforeImportedSnapshot;
    return {
      refusal: null,
      project: importedSnapshot ? { ...plan.project, documents: plan.project.documents.map(ref =>
        ref.id === receipt.refId ? { ...ref, importedSnapshot } : ref) } : plan.project,
    };
  }

  const existing = target.versions ?? [];
  // The kept result must stay stored as a version; with no free slot, Undo refuses rather than drop it.
  if (isVersionShelfFull(target, maxVersions)) return { project: null, refusal: 'version-slots-full' };
  const keptVersion: LibraryDocumentVersion = {
    id: archivedHeadId,
    savedAt: now,
    tileDocumentId: receipt.keptTileDocumentId,
    estimatedBytes: receipt.keptStorageBytes ?? target.storageBytes ?? 0,
    ...(receipt.keptFidelity ? { fidelity: receipt.keptFidelity } : {}),
    revisionAtSave: receipt.keptRevision,
    title: target.title,
    width: target.width,
    height: target.height,
    layerCount: target.layerCount,
    ...(target.headPinned ? { pinned: true } : {}),
  };
  const versions = [...existing, keptVersion].sort((left, right) => (left.savedAt - right.savedAt) || left.id.localeCompare(right.id));
  // The link goes back to `source`, so neither retained-original field may stay on the row.
  const { originalFolder: _keptOriginalFolder, headPinned: _clearedHeadPinned, ...targetBase } = target;
  const source: LibraryDocumentSource = receipt.kind === 'handle' ? { kind: 'handle', handle: receipt.handle }
    : { kind: 'folder', grantId: receipt.folder.grantId, path: receipt.folder.path };
  const reverted: LibraryDocumentRef = {
    ...targetBase,
    source,
    originalHandle: undefined,
    thumbnail: receipt.beforeThumbnail !== undefined ? receipt.beforeThumbnail : target.thumbnail,
    width: receipt.beforeWidth,
    height: receipt.beforeHeight,
    layerCount: receipt.beforeLayerCount,
    revisionAtAdd: receipt.beforeRevisionAtAdd,
    storageBytes: receipt.beforeStorageBytes,
    versions,
  };
  return {
    refusal: null,
    project: {
      ...project,
      updatedAt: Math.max(now, project.updatedAt + 1),
      documents: project.documents.map(item => (item.id === receipt.refId ? reverted : item)),
    },
  };
}

/**
 * Redo for a photo `planProjectHeadRevert` pointed back at its file: the version it kept becomes the head again and the
 * link moves aside, as in the save. Null when the photo is no longer its linked file or the version is gone. Ask
 * `projectRevertLinkHoldsOriginal` first: the version belongs to the picture the file held then.
 */
export function planLinkedHeadAgain(project: LibraryProject, refId: string, versionId: string, thumbnail: string | null, now: number): LibraryProject | null {
  const target = project.documents.find(item => item.id === refId);
  const version = target?.versions?.find(item => item.id === versionId);
  if (!target || !version) return null;
  const { source, sourceByteHash: hash, importedSnapshot: _imported, headPinned: _clearedHeadPinned, ...rest } = target;
  const original = source.kind === 'handle' ? { originalHandle: source.handle }
    : source.kind === 'folder' ? { originalFolder: { grantId: source.grantId, path: source.path } } : null;
  if (!original) return null;
  const again: LibraryDocumentRef = {
    ...(hash === undefined ? {} : { linkedFile: { hash } }),
    ...rest,
    ...original,
    ...(version.pinned ? { headPinned: true as const } : {}),
    source: { kind: 'snapshot', tileDocumentId: version.tileDocumentId, fidelity: version.fidelity },
    thumbnail,
    width: version.width ?? target.width,
    height: version.height ?? target.height,
    layerCount: version.layerCount ?? target.layerCount,
    revisionAtAdd: version.revisionAtSave,
    storageBytes: version.estimatedBytes,
    versions: target.versions?.filter(item => item !== version),
  };
  return { ...project, updatedAt: Math.max(now, project.updatedAt + 1), documents: project.documents.map(item => (item.id === refId ? again : item)) };
}
