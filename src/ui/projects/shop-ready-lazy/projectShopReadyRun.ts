import { sha256Blob } from '@/lib/automation/core/digest';
import { linkedFileFacts, readLinkedFile } from '@/lib/library/linkedSource';
import { planCapacitySafeProjectDocumentVersionV1 } from '@/lib/library/libraryVersionActions';
import { libraryThumbnailDataUrl, MAX_DOCUMENT_VERSIONS, mutateProjectTileReferences } from '@/lib/library/libraryDb';
import type { ProjectChange, ProjectChangeUndo } from '@/lib/library/projectChangeUndo';
import { discardFreshProjectDocumentSnapshotV1, ProjectSnapshotCapacityError } from '@/lib/library/projectDocuments';
import { matchesProjectPhotoHead, projectPhotoHead } from '@/lib/library/projectPhotoHead';
import { isProjectPhotoOpenInThisTab, withProjectPhotoWrite } from '@/lib/library/projectPhotoOpenLock';
import { askToKeepProjectsAfterSave } from '@/lib/library/storagePersistence';
import { captureFittingLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { STORAGE_FULL_OPERATION, storageFullErrorFor } from '@/lib/platform/storageFullCopy';
import { reasonLeftAlone } from '@/lib/project/layersLeftOut';
import { createId } from '@/model/Layer';
import { recordedWrite, retireProjectChange } from '@/state/projectUndoStack';
import type { PhotoToSave } from '@/ui/canvas/hooks/photoAtSave';
import { unseenLossNotes } from '@/ui/projects/projectDocumentLinkState';
import { refreshProjectPhotoCache } from '@/ui/projects/saveProjectEdit';

import { CannotRun, createOffscreenShopReady, HeldBack, type FoundPhoto } from './offscreenShopReady';
import { PROJECT_SHOP_READY_COPY as COPY } from './projectShopReadyCopy';

export interface ShopReadyResult {
  readonly id: string; readonly title: string; readonly before: string | null; readonly after: string;
  /** What the made photo holds less than its file. */
  readonly notes: readonly string[];
}
export interface ShopReadyHeld { readonly id: string; readonly title: string; readonly before: string | null; readonly reason: string }
export interface ProjectShopReadyProgress {
  readonly finished: number;
  readonly made: readonly ShopReadyResult[];
  readonly held: readonly ShopReadyHeld[];
}
export interface ProjectShopReadyOutcome {
  /** The whole run as one step of the project's Undo; null when it changed nothing. */
  readonly change: ProjectChange | null;
  /** Why it ended before the last photo. */
  readonly stopped: string | null;
}

/** One saved photo: what it was, and the head that replaced it. */
interface Kept {
  readonly before: LibraryDocumentRef;
  readonly tileDocumentId: string;
  readonly thumbnail: string;
  readonly fileDigest: string | null;
  readonly storedDepth?: 16;
}

/** Photos whose pixels may wait in memory for their save while the next one is made. */
const SAVES_AT_ONCE = 2;

/** Saves one made photo as its newest version. The one before stays: as a version, or as the linked file. */
async function keep(project: LibraryProject, ref: LibraryDocumentRef, photo: PhotoToSave, fileDigest: string | null, signal: AbortSignal): Promise<Kept> {
  const head = projectPhotoHead(ref);
  const thumbnail = await captureFittingLibraryThumbnail(photo.thumbnail);
  // Undo puts the old picture back after its own record is gone, so it is held as bytes.
  const oldThumbnail = await libraryThumbnailDataUrl(ref.thumbnail).catch(() => null);
  if (!head || !thumbnail) throw new HeldBack(COPY.reasons.failed);
  const saved = await photo.store();
  const { document } = photo;
  let before: LibraryDocumentRef | null = null, refusal: string = COPY.reasons.changed, committed = false;
  try {
    const now = Date.now();
    const result = await mutateProjectTileReferences(project.id, (fresh) => {
      const target = fresh.documents.find(({ id }) => id === ref.id);
      if (signal.aborted || fresh.createdAt !== project.createdAt || fresh.deletedAt !== undefined || !target || !matchesProjectPhotoHead(target, head)) return null;
      before = { ...target, thumbnail: oldThumbnail };
      const size = { width: document.width, height: document.height, layerCount: document.layers.length };
      if (target.source.kind === 'snapshot') {
        const plan = planCapacitySafeProjectDocumentVersionV1(fresh, ref.id, { ...saved, ...size, thumbnail, revision: document.revision },
          createId('library-doc-version'), now, MAX_DOCUMENT_VERSIONS);
        if (plan.refusal === 'version-slots-full') refusal = COPY.reasons.versions;
        return plan.project;
      }
      const { importedSnapshot: _snapshot, source, sourceByteHash: _hash, ...rest } = target;
      const original = source.kind === 'handle' ? { originalHandle: source.handle }
        : source.kind === 'folder' ? { originalFolder: { grantId: source.grantId, path: source.path } } : null;
      const linkedFile = linkedFileFacts(target);
      return original && { ...fresh, updatedAt: Math.max(now, fresh.updatedAt + 1), documents: fresh.documents.map((item) => (item.id === ref.id ? {
        ...rest, ...original, ...(linkedFile ? { linkedFile } : {}), ...size, thumbnail, source: { kind: 'snapshot' as const, tileDocumentId: saved.tileDocumentId, fidelity: saved.fidelity },
        storageBytes: saved.estimatedBytes, revisionAtAdd: document.revision,
      } : item)) };
    }, 'version-eviction', now);
    committed = result.status === 'changed';
    if (result.status === 'changed') refreshProjectPhotoCache(result.project);
  } finally {
    if (!committed) await discardFreshProjectDocumentSnapshotV1(saved).catch(() => undefined);
  }
  if (!committed || !before) throw new HeldBack(refusal);
  return { before, tileDocumentId: saved.tileDocumentId, thumbnail, fileDigest, storedDepth: saved.storedDepth };
}

/** What a save changed in a photo's record. Everything else may be newer than the save and stays. */
const SAVED_FIELDS = ['source', 'originalHandle', 'originalFolder', 'importedSnapshot', 'sourceByteHash', 'headPinned', 'storageBytes', 'thumbnail', 'width', 'height',
  'layerCount', 'revisionAtAdd'] as const satisfies readonly (keyof LibraryDocumentRef)[];

/** The photo's record as it was, or null when it was saved again since or its earlier version is gone. */
export function photoPutBack(now: LibraryDocumentRef, { before, tileDocumentId }: Pick<Kept, 'before' | 'tileDocumentId'>): LibraryDocumentRef | null {
  if (now.source.kind !== 'snapshot' || now.source.tileDocumentId !== tileDocumentId) return null;
  const earlier = before.source.kind === 'snapshot' ? before.source.tileDocumentId : null;
  if (earlier !== null && !now.versions?.some((version) => version.tileDocumentId === earlier)) return null;
  const back: Record<string, unknown> = { ...now };
  for (const field of SAVED_FIELDS) {
    if (before[field] === undefined) delete back[field];
    else back[field] = before[field];
  }
  if (earlier !== null) {
    const versions = now.versions?.filter((version) => version.tileDocumentId !== earlier) ?? [];
    if (versions.length || before.versions) back.versions = versions;
    else delete back.versions;
  }
  return back as unknown as LibraryDocumentRef;
}

/** Linked files read at once for the check. */
const CHECKS_AT_ONCE = 6;

/** Photos whose linked file is gone or another one by now. Going back to it would leave nothing of the picture, so they keep the made version. */
async function lostOriginals(kept: readonly Kept[]): Promise<ReadonlySet<string>> {
  const lost = new Set<string>(), linked = kept.filter(({ fileDigest }) => fileDigest !== null);
  const check = async ({ before, fileDigest }: Kept) => {
    const read = await readLinkedFile(before.source, { mustBe: before, prompt: true }).catch(() => null);
    const digest = read?.ok ? await sha256Blob(read.file).catch(() => null) : null;
    if (digest !== fileDigest) lost.add(before.id);
  };
  for (let at = 0; at < linked.length; at += CHECKS_AT_ONCE) await Promise.all(linked.slice(at, at + CHECKS_AT_ONCE).map(check));
  return lost;
}

async function putBack(project: LibraryProject, kept: readonly Kept[]): Promise<ProjectChangeUndo> {
  const none = { restored: 0, changedSince: 0, missing: 0 };
  let outcome: ProjectChangeUndo = { status: 'gone', ...none };
  const lost = await lostOriginals(kept);
  const now = Date.now();
  const result = await mutateProjectTileReferences(project.id, (fresh) => {
    if (fresh.createdAt !== project.createdAt) return null;
    if (fresh.deletedAt !== undefined) { outcome = { status: 'deleted', ...none }; return null; }
    const byId = new Map(kept.map((photo) => [photo.before.id, photo]));
    let restored = 0, found = 0;
    const documents = fresh.documents.map((ref) => {
      const photo = byId.get(ref.id);
      if (!photo) return ref;
      found += 1;
      const back = lost.has(ref.id) ? null : photoPutBack(ref, photo);
      if (back) restored += 1;
      return back ?? ref;
    });
    outcome = { status: 'done', restored, changedSince: found - restored, missing: kept.length - found };
    return restored ? { ...fresh, updatedAt: Math.max(now, fresh.updatedAt + 1), documents } : null;
  }, 'version-eviction', now);
  if (result.status === 'changed') refreshProjectPhotoCache(result.project);
  return outcome;
}

function stepOf(project: LibraryProject, kept: readonly Kept[]): ProjectChange {
  const change: ProjectChange = {
    projectId: project.id, createdAt: project.createdAt, field: 'photos',
    changes: kept.map(({ before }) => ({ id: before.id, before: null, after: null })),
    kept: {
      name: COPY.step,
      undo: async () => {
        const outcome = await putBack(project, kept);
        // The made versions go with it, so there is nothing for Redo to bring back: the command makes them again.
        if (outcome.restored > 0) retireProjectChange(change);
        return outcome;
      },
      redo: () => null,
    },
  };
  return change;
}

/**
 * Makes the photos one after another, each saved as soon as it is made. A stop by `signal` puts back what was made, so
 * the project is as it was. Never leaves a photo half made: a save either names the whole new version or nothing.
 */
export async function runProjectShopReady(project: LibraryProject, refs: readonly LibraryDocumentRef[], signal: AbortSignal,
  show: (progress: ProjectShopReadyProgress) => void): Promise<ProjectShopReadyOutcome> {
  if (project.unreadablePhotos) return { change: null, stopped: COPY.unreadable };
  const maker = createOffscreenShopReady();
  const stop = new AbortController(), ends = AbortSignal.any([signal, stop.signal]);
  const kept: Kept[] = [], made: ShopReadyResult[] = [], held: ShopReadyHeld[] = [];
  const order = new Map(refs.map(({ id }, index) => [id, index]));
  const inOrder = <T extends { readonly id: string }>(photos: readonly T[]) => [...photos].sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  let stopped: string | null = null;
  const tell = () => { if (!signal.aborted) show({ finished: made.length + held.length, made: inOrder(made), held: inOrder(held) }); };
  const settle = (ref: LibraryDocumentRef, error: unknown) => {
    if (ends.aborted) return;
    const own = error instanceof HeldBack ? error.message : reasonLeftAlone(error);
    const full = storageFullErrorFor(error, STORAGE_FULL_OPERATION.savePhoto);
    if (own === null && (error instanceof CannotRun || error instanceof ProjectSnapshotCapacityError || full)) {
      stopped = (full ?? error as Error).message;
      stop.abort();
      return;
    }
    held.push({ id: ref.id, title: ref.title, before: ref.thumbnail, reason: own ?? COPY.reasons.failed });
    tell();
  };
  const save = async (ref: LibraryDocumentRef, photo: PhotoToSave, fileDigest: string | null) => {
    try {
      const result = await withProjectPhotoWrite(project.id, ref.id, async () => (
        // The write lock refuses other tabs only; this tab may have opened the photo since it was found.
        isProjectPhotoOpenInThisTab(project.id, ref.id) ? 'editor-busy' as const : keep(project, ref, photo, fileDigest, ends)));
      if (typeof result === 'string') throw new HeldBack(COPY.reasons.open);
      kept.push(result);
      made.push({ id: ref.id, title: ref.title, before: result.before.thumbnail, after: result.thumbnail, notes: unseenLossNotes(photo.document, result.storedDepth === 16) });
      tell();
    } catch (error) { settle(ref, error); }
  };
  const find = (ref: LibraryDocumentRef | undefined) => {
    if (!ref || ends.aborted) return null;
    const finding = isProjectPhotoOpenInThisTab(project.id, ref.id) ? Promise.reject(new HeldBack(COPY.reasons.open)) : maker.find(ref, ends);
    // It is awaited once the photo before it is made.
    finding.catch(() => undefined);
    return finding;
  };
  const saving = new Set<Promise<void>>();
  let next = find(refs[0]);
  try {
    for (const [index, ref] of refs.entries()) {
      if (!next) break;
      let photo: FoundPhoto | null = null;
      try { photo = await next; } catch (error) { settle(ref, error); }
      next = find(refs[index + 1]);
      if (!photo) continue;
      // Lets the next product's search begin and the progress line move before the main thread is busy with this one.
      await new Promise((resolve) => { setTimeout(resolve); });
      try {
        const pending = save(ref, maker.make(photo), photo.fileDigest).finally(() => saving.delete(pending));
        saving.add(pending);
      } catch (error) { settle(ref, error); } finally { photo.release(); }
      if (saving.size >= SAVES_AT_ONCE) await Promise.race(saving);
    }
  } finally {
    await Promise.all(saving);
    await next?.then((photo) => photo.release(), () => undefined);
    maker.dispose();
  }
  if (!kept.length) return { change: null, stopped };
  if (signal.aborted) {
    const { changedSince } = await putBack(project, kept);
    return { change: null, stopped: changedSince ? COPY.notAllBack(changedSince) : null };
  }
  askToKeepProjectsAfterSave();
  const { change } = await recordedWrite(project.id, () => Promise.resolve(), () => stepOf(project, kept));
  return { change, stopped };
}
