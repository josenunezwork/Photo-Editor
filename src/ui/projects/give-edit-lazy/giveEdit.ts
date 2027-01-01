import type { Compositor } from '@/engine/Compositor';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { documentWithAdjustments } from '@/lib/effect/copiedAdjustments';
import { awaitPendingFullResolutionUpgrade, fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { libraryThumbnailDataUrl, loadProjectStrict, MAX_DOCUMENT_VERSIONS, mutateProjectTileReferences } from '@/lib/library/libraryDb';
import { planRestoreProjectDocumentVersionV1 } from '@/lib/library/libraryVersionActions';
import { readLinkedFile } from '@/lib/library/linkedSource';
import type { ProjectChange, ProjectChangeUndo } from '@/lib/library/projectChangeUndo';
import { findArchivedHeadVersion, planLinkedHeadAgain, planProjectHeadRevert, projectRevertLinkHoldsOriginal, type ProjectHeadRevertReceipt } from '@/lib/library/projectHeadRevert';
import { projectPhotoHead } from '@/lib/library/projectPhotoHead';
import { loadProjectDocumentSnapshotHeaders } from '@/lib/library/projectDocuments';
import { withProjectPhotoWrite } from '@/lib/library/projectPhotoOpenLock';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { LayersLeftOutError, reasonLeftAlone } from '@/lib/project/layersLeftOut';
import { beginHubKeep } from '@/lib/shell/agentWorkspaceLayout';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { CopiedAdjustment, PutOnPhoto } from '@/state/adjustmentClipboardStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type DocumentIsolationToken } from '@/state/editorStore';
import type { Command } from '@/state/history';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { documentWithPutOn, drawPutOn, effectOfPutOn, isPrice, loadFontsOf, type PutOnEffect } from '@/ui/dialogs/putOnPhoto';
import { recordProjectDocumentCommit } from '@/ui/projects/projectDocumentLinkage';
import { photosByReason } from '@/ui/projects/photosByReason';
import { projectEditorSession, projectSessionHasUnsavedEdit } from '@/ui/projects/projectEditorSession';
import { projectLinkedFailureMessage } from '@/ui/projects/projectLinkedCopy';
import { refreshProjectPhotoCache, saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { GIVE_EDIT_COPY as COPY } from './giveEditCopy';
import { createOffscreenPhotos, opensOffscreen, type OffscreenPhoto, type OffscreenPhotos } from './offscreenGiveEdit';

export type GiveEditActions = Pick<CanvasActions, 'captureLibrarySnapshot' | 'snapshotComposite' | 'switchDocumentTab'
  | 'withTransientImageDocument' | 'withTransientLibrarySnapshotDocument'>;

/** The edit in the History of a photo that was open in a tab. */
export interface OpenPhotoStep { readonly tabId: string; readonly command: Command }

/** Says why one photo did not get the edit; the others go on. */
export class PhotoRefused extends Error {}

/** Why this one photo is left as it is, or null for a failure that says nothing about it. */
export const reasonOfPhoto = (error: unknown): string | null => (error instanceof PhotoRefused ? error.message
  : error instanceof LayersLeftOutError ? COPY.layered : reasonLeftAlone(error));

/** Why a photo cannot get an edit now, or null. */
export function photoRefusal(project: LibraryProject, ref: LibraryDocumentRef): string | null {
  if (ref.source.kind === 'placeholder') return COPY.placeholder;
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  const open = projectEditorSession(project.id, ref.id, tabs, activeTabId, useEditorStore.getState().document);
  return projectSessionHasUnsavedEdit(ref, open) ? COPY.unsaved : null;
}

/** A photo as its project has it now, and the file it is linked to, if it is. */
export interface PhotoNow { readonly ref: LibraryDocumentRef; readonly file: File | null }

/** What a run does to each of its photos. */
export interface PhotosEdit {
  /** The step's name in Edit > Undo, in each photo's History and in the project's own Undo. */
  readonly name: string;
  /** A photo that is in no tab: its document with the edit, whose pixels may be made on the canvas it was opened on. */
  readonly offscreen: (photo: OffscreenPhoto, now: PhotoNow) => Document | Promise<Document>;
  /** Another file to put a stored photo's edit on, instead of opening the photo as it is. Such a photo is never edited in its tab. */
  readonly fileFor?: (ref: LibraryDocumentRef) => Promise<File>;
  /** The photo in the editor's hands: puts the edit there with `commit`, or with a step of the editor's own under the same name. */
  readonly inEditor: (document: Document, now: PhotoNow, commit: (after: Document) => void) => void | Promise<void>;
}

export interface GiveEditResult {
  readonly given: readonly ProjectHeadRevertReceipt[];
  /** By photo: the step in the History of one that was open, which Undo takes back there too. */
  readonly steps: ReadonlyMap<string, OpenPhotoStep>;
  readonly refused: readonly { readonly title: string; readonly reason: string }[];
  /** What saving said about some photos, such as a 16-bit one stored in 8, once each with their names. */
  readonly notes: readonly string[];
}

export interface PhotosEditRun {
  readonly project: Pick<LibraryProject, 'id' | 'createdAt'>;
  readonly photoIds: readonly string[];
  readonly edit: PhotosEdit;
  readonly actions: GiveEditActions;
  readonly signal: AbortSignal;
  /** After each photo: how many are finished, and how many of those did not get the edit. */
  readonly onDone: (done: number, refused: number) => void;
  /** Three unless told otherwise. An edit that keeps the page or the graphics card busy takes one after another. */
  readonly atOnce?: number;
}

export interface GiveEditRun extends Omit<PhotosEditRun, 'edit'> { readonly items: readonly CopiedAdjustment[]; readonly putOn?: readonly PutOnPhoto[] }

/** `isMore`: something is put on the photo as well, so it need not lack the adjustments. */
function withEdit(document: Document, items: readonly CopiedAdjustment[], isMore: boolean): Document {
  if (isMore && items.length === 0) return document;
  const edited = documentWithAdjustments(document, items);
  if (!edited.ok && edited.reason === 'already' && isMore) return document;
  if (!edited.ok) throw new PhotoRefused(edited.reason === 'already' ? COPY.already : edited.reason === 'lut' ? COPY.lut : COPY.noPicture);
  return edited.document;
}

/** The save's own words go into the result of the whole run. */
const quietly = (run: PhotosEditRun, notes: Set<string>) => ({ ...run.actions, showToast: (message: string) => { notes.add(message); } });

/** Edits a photo that is in no tab on a canvas of its own, so the editor and the page stay calm and the next photo may begin while this one is stored. */
async function editOffscreen(run: PhotosEditRun, photos: OffscreenPhotos, ref: LibraryDocumentRef, file: File | null, notes: Set<string>): Promise<LibraryDocumentRef> {
  const opened = await photos.open(ref, file);
  let photo;
  try { photo = opened.take(await run.edit.offscreen(opened, { ref, file })); } finally { opened.release(); }
  return saveProjectEdit(run.project.id, ref, photo.document, quietly(run, notes), 'editable',
    { photo, expectedHead: projectPhotoHead(ref) ?? undefined, assertMaySave: () => !run.signal.aborted });
}

/** Edits the photo in the editor's hands and saves it as the project's new version. The version before stays stored. */
async function editAndSave(run: PhotosEditRun, now: PhotoNow, notes: Set<string>, isolationToken?: DocumentIsolationToken): Promise<LibraryDocumentRef> {
  const { ref } = now;
  const opened = useEditorStore.getState().document;
  if (!opened) throw new PhotoRefused(COPY.missing);
  if (fullResolutionBlockReason(opened.id) !== null) await awaitPendingFullResolutionUpgrade(opened.id);
  const store = useEditorStore.getState();
  const before = store.document;
  if (before?.id !== opened.id) throw new PhotoRefused(COPY.missing);
  await run.edit.inEditor(before, now, (edited) => { store.commitDocumentChange(run.edit.name, before, edited, isolationToken ? { isolationToken } : undefined); });
  const after = useEditorStore.getState().document;
  if (!after || after === before) throw new PhotoRefused(COPY.missing);
  const command = store.history === useEditorStore.getState().history ? undefined : useEditorStore.getState().history.undoStack.at(-1);
  try {
    return await saveProjectEdit(run.project.id, ref, after, quietly(run, notes), 'editable',
      // A photo in a tab is held to the version that tab opened: an older one must not go over a newer.
      isolationToken ? { expectedHead: projectPhotoHead(ref) ?? undefined } : {});
  } catch (error) {
    // A photo in a tab must not be left with an edit the project does not have.
    if (!isolationToken && command) useEditorStore.getState().undoExpectedCommand(command);
    throw error;
  }
}

/** Everything Undo needs is read before the save: the save replaces the stored small picture. */
async function giveToPhoto(run: PhotosEditRun, { inEditor, readFile, offscreen }: GiveEditPlaces, ref: LibraryDocumentRef, steps: Map<string, OpenPhotoStep>, notes: Set<string>): Promise<ProjectHeadRevertReceipt> {
  const { actions, project } = run;
  const beforeThumbnail = await libraryThumbnailDataUrl(ref.thumbnail);
  const { tabs, activeTabId } = useDocumentTabsStore.getState();
  const open = projectEditorSession(project.id, ref.id, tabs, activeTabId, useEditorStore.getState().document);
  const { source } = ref;
  const linked = source.kind === 'handle' || source.kind === 'folder' ? await readFile(() => readLinkedFile(source, { mustBe: ref, prompt: true })) : null;
  if (linked && !linked.ok) throw new PhotoRefused(linked.reason === 'replaced' ? linked.error.message : COPY.unreadable);
  const file = linked?.ok ? linked.file : await run.edit.fileFor?.(ref) ?? null;
  if (run.edit.fileFor && (open || !opensOffscreen(file))) throw new PhotoRefused(open ? COPY.unsaved : COPY.unreadable);
  const hub = { isolateDocument: true, preserveHubOnOpen: true } as const;
  let saved: LibraryDocumentRef;
  if (open) {
    saved = await inEditor(async () => {
      await actions.switchDocumentTab(open.tabId);
      if (useEditorStore.getState().document !== open.document) throw new PhotoRefused(COPY.unsaved);
      const kept = await editAndSave(run, { ref, file }, notes);
      const command = useEditorStore.getState().history.undoStack.at(-1);
      if (command?.label === run.edit.name) steps.set(ref.id, { tabId: open.tabId, command });
      return kept;
    });
  } else if (linked?.ok && !opensOffscreen(linked.file)) {
    saved = await inEditor(() => actions.withTransientImageDocument(linked.file, (lease) => editAndSave(run, { ref, file }, notes, lease.mutationAuthority.isolationToken), hub));
  } else if (linked?.ok || source.kind === 'snapshot') {
    saved = await editOffscreen(run, await offscreen(), ref, file, notes);
  } else throw new PhotoRefused(COPY.placeholder);

  if (saved.source.kind !== 'snapshot') throw new Error(COPY.missing);
  const common = { projectId: project.id, refId: ref.id, keptTileDocumentId: saved.source.tileDocumentId, beforeThumbnail };
  if (ref.source.kind === 'snapshot') {
    const archived = findArchivedHeadVersion(ref, saved);
    if (!archived) throw new Error(COPY.missing);
    return { ...common, kind: 'version', archivedVersionId: archived.id, beforeImportedSnapshot: ref.importedSnapshot };
  }
  const original = {
    ...common, keptFidelity: saved.source.fidelity, keptStorageBytes: saved.storageBytes, keptRevision: saved.revisionAtAdd ?? 0,
    beforeWidth: ref.width, beforeHeight: ref.height, beforeLayerCount: ref.layerCount, beforeRevisionAtAdd: ref.revisionAtAdd,
    beforeStorageBytes: ref.storageBytes, beforeFileSize: file?.size,
    // Undo goes back to the file only while it still holds these bytes.
    beforeSourceByteHash: file ? await file.arrayBuffer().then((bytes) => sha256Bytes(new Uint8Array(bytes))).catch(() => ref.sourceByteHash) : ref.sourceByteHash,
  };
  return ref.source.kind === 'handle' ? { ...original, kind: 'handle', handle: ref.source.handle }
    : { ...original, kind: 'folder', folder: { grantId: (ref.source as { grantId: string }).grantId, path: (ref.source as { path: string }).path } };
}

const refOf = (project: LibraryProject | null, { createdAt }: Pick<LibraryProject, 'createdAt'>, id: string) =>
  (project && project.createdAt === createdAt && project.deletedAt === undefined ? project.documents.find((ref) => ref.id === id) : undefined);

async function backToTab(tabId: string | null, { switchDocumentTab }: Pick<GiveEditActions, 'switchDocumentTab'>): Promise<void> {
  if (tabId !== null && useDocumentTabsStore.getState().activeTabId !== tabId) await switchDocumentTab(tabId);
}

/**
 * Takes the edit out of a photo that is still open, so its tab shows what the project holds again. One edited further
 * keeps its steps, and the editor says that the project's photo is another.
 */
async function takeBackInTab({ command, tabId }: OpenPhotoStep, project: LibraryProject, refId: string, actions: Pick<GiveEditActions, 'switchDocumentTab'>): Promise<void> {
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  const history = tabId === activeTabId ? useEditorStore.getState().history : tabs.find(({ id }) => id === tabId)?.session?.history;
  if (history?.undoStack.at(-1) !== command) return;
  await backToTab(tabId, actions);
  if (useEditorStore.getState().undoExpectedCommand(command).code !== 'undone') return;
  const { document } = useEditorStore.getState();
  const ref = project.documents.find(({ id }) => id === refId);
  if (document && ref) recordProjectDocumentCommit(document, project, ref, 'restore');
}

/** Where the photos of one run are worked on. */
interface GiveEditPlaces {
  /** One at a time, with the page on screen held still: the editor has one photo in its hands. */
  readonly inEditor: <T>(work: () => Promise<T>) => Promise<T>;
  /** One at a time: a file may need the person's permission. */
  readonly readFile: <T>(read: () => Promise<T>) => Promise<T>;
  readonly offscreen: () => Promise<OffscreenPhotos>;
}

const PHOTOS_AT_ONCE = 3;
/** The pixels that may wait in memory for their save, counting the layers and the finished picture: about 640 MB. */
const PIXELS_AT_ONCE = 160_000_000;

const pixelsOf = (ref: LibraryDocumentRef | undefined): number => (ref ? ref.width * ref.height * (Math.max(1, ref.layerCount) + 1) : 0);

/** Runs what it is given one after another. */
export function oneAtATime(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (work) => {
    const next = last.then(work);
    last = next.catch(() => undefined);
    return next;
  };
}

/** Puts one edit on a few photos at a time. Each is stored on its own; Stop keeps the stored ones and drops the rest. */
export async function editPhotos(run: PhotosEditRun, createOffscreen: () => Promise<OffscreenPhotos> = createOffscreenPhotos): Promise<GiveEditResult> {
  const given = new Map<string, ProjectHeadRevertReceipt>();
  const steps = new Map<string, OpenPhotoStep>();
  const said = new Map<string, { title: string; notes: ReadonlySet<string> }>();
  const refused = new Map<string, { title: string; reason: string }>();
  let opened: Promise<OffscreenPhotos> | null = null;
  const editorTurn = oneAtATime();
  const places: GiveEditPlaces = {
    readFile: oneAtATime(),
    offscreen: () => (opened ??= createOffscreen()),
    inEditor: (work) => editorTurn(async () => {
      const endCalm = beginHubKeep();
      try { return await automationExecutionGate.runExclusive(work); } finally { endCalm(); }
    }),
  };
  const homeTabId = useDocumentTabsStore.getState().activeTabId;
  let done = 0;
  const giveTo = async (photoId: string) => {
    let title = '';
    try {
      const ref = refOf(await loadProjectStrict(run.project.id), run.project, photoId);
      if (!ref) throw new PhotoRefused(COPY.missing);
      ({ title } = ref);
      const notes = new Set<string>();
      const receipt = await withProjectPhotoWrite(run.project.id, photoId, () => giveToPhoto(run, places, ref, steps, notes));
      if (typeof receipt === 'string') throw new PhotoRefused(COPY.busy);
      given.set(photoId, receipt);
      said.set(photoId, { title, notes });
    } catch (error) {
      // Dropped by Stop, not refused.
      if (run.signal.aborted) return;
      refused.set(photoId, { title, reason: reasonOfPhoto(error) ?? projectLinkedFailureMessage(error, COPY.notSaved) });
    }
    done += 1;
    run.onDone(done, refused.size);
  };
  const sizes = new Map((await loadProjectStrict(run.project.id))?.documents.map((ref) => [ref.id, pixelsOf(ref)]));
  const working = new Map<Promise<void>, number>();
  const inMemory = () => [...working.values()].reduce((sum, pixels) => sum + pixels, 0);
  for (const photoId of run.photoIds) {
    const pixels = sizes.get(photoId) ?? 0;
    while (working.size > 0 && (working.size >= (run.atOnce ?? PHOTOS_AT_ONCE) || inMemory() + pixels > PIXELS_AT_ONCE)) await Promise.race(working.keys());
    if (run.signal.aborted) break;
    const work = giveTo(photoId).finally(() => working.delete(work));
    working.set(work, pixels);
  }
  await Promise.all(working.keys());
  await (opened as Promise<OffscreenPhotos> | null)?.then((photos) => { photos.dispose(); }, () => undefined);
  await backToTab(homeTabId, run.actions);
  const inOrder = <T>(byPhoto: ReadonlyMap<string, T>): T[] => run.photoIds.flatMap((id) => byPhoto.get(id) ?? []);
  return { given: inOrder(given), refused: inOrder(refused), steps,
    notes: photosByReason(inOrder(said).flatMap(({ notes, title }) => [...notes].map((reason) => ({ title, reason })))) };
}

/** Why nobody can say before the run what happens to the things on a photo. */
export type NotLookedAt = 'unread' | 'linked' | 'linked-price';

/**
 * By photo, what `putOn` would take away or cover there, read from the stored layers without a pixel. A linked file is too
 * slow to read for that, and only one with layers can hold something that goes. A price in a Photoshop file may be a
 * picture, which stays.
 */
export async function effectsOfPutOn(photos: readonly LibraryDocumentRef[], putOn: readonly PutOnPhoto[]): Promise<ReadonlyMap<string, PutOnEffect | NotLookedAt>> {
  const found = new Map<string, PutOnEffect | NotLookedAt>();
  if (putOn.length === 0) return found;
  const tiles = photos.flatMap(({ source }) => (source.kind === 'snapshot' ? [source.tileDocumentId] : []));
  const headers = await Promise.all([loadProjectDocumentSnapshotHeaders(tiles), loadFontsOf(putOn)]).then(([read]) => read, () => null);
  for (const { id, layerCount, source } of photos) {
    if (source.kind === 'snapshot') {
      const document = headers?.get(source.tileDocumentId)?.document;
      found.set(id, 'unread');
      try { if (document) found.set(id, effectOfPutOn(document, putOn)); } catch { /* It stays unread, and the window says so. */ }
    } else if (layerCount > 1) {
      found.set(id, putOn.some(isPrice) ? 'linked-price' : 'linked');
    }
  }
  return found;
}

/** Gives the copied adjustments, and what was put on the photo they come from, to photos. */
export async function giveEditToPhotos({ items, putOn = [], ...run }: GiveEditRun, createOffscreen?: () => Promise<OffscreenPhotos>): Promise<GiveEditResult> {
  if (putOn.length > 0) await loadFontsOf(putOn);
  const went = new Map<string, readonly { readonly title: string; readonly reason: string }[]>();
  const given = (document: Document, { id, title }: LibraryDocumentRef, renderer: () => Compositor): Document => {
    const edited = withEdit(document, items, putOn.length > 0);
    if (putOn.length === 0) return edited;
    const { document: after, toDraw } = documentWithPutOn(edited, putOn);
    drawPutOn(renderer(), toDraw);
    went.set(id, COPY.putOnDid(effectOfPutOn(edited, putOn)).map((reason) => ({ title, reason })));
    return after;
  };
  const result = await editPhotos({ ...run, edit: {
    name: COPY.step,
    offscreen: ({ document, renderer }, { ref }) => given(document, ref, () => renderer),
    inEditor: (document, { ref }, commit) => commit(given(document, ref, () => {
      const renderer = shopReadyPort()?.renderer();
      if (!renderer) throw new PhotoRefused(COPY.unavailable);
      return renderer;
    })),
  } }, createOffscreen);
  const replaced = result.given.flatMap(({ refId }) => went.get(refId) ?? []);
  return replaced.length === 0 ? result : { ...result, notes: [...result.notes, COPY.byPhoto(replaced).join('. ')] };
}

/** Where one photo stood when Undo left it, which is what Redo starts from. */
interface TakenBack {
  readonly receipt: ProjectHeadRevertReceipt;
  /** Null for a photo that is its linked file again. */
  readonly headTileDocumentId: string | null;
  readonly givenVersionId: string;
  readonly givenThumbnail: string | null;
}

const headOf = (ref: LibraryDocumentRef | undefined): string | null => (ref?.source.kind === 'snapshot' ? ref.source.tileDocumentId : null);

/** One step of the project's own Undo for the whole run. */
export function giveEditChange(project: Pick<LibraryProject, 'id' | 'createdAt'>, receipts: readonly ProjectHeadRevertReceipt[],
  steps: GiveEditResult['steps'], actions: Pick<GiveEditActions, 'switchDocumentTab'>, name: string = COPY.step): ProjectChange {
  const takenBack: TakenBack[] = [];
  const undo = async (): Promise<ProjectChangeUndo> => {
    const none = { restored: 0, changedSince: 0, missing: 0 };
    const stored = await loadProjectStrict(project.id);
    if (!stored || stored.createdAt !== project.createdAt) return { status: 'gone', ...none };
    if (stored.deletedAt !== undefined) return { status: 'deleted', ...none };
    let restored = 0, changedSince = 0, missing = 0;
    const homeTabId = useDocumentTabsStore.getState().activeTabId;
    for (const receipt of receipts) {
      const givenRef = stored.documents.find(({ id }) => id === receipt.refId);
      if (!givenRef) { missing += 1; continue; }
      const givenThumbnail = await libraryThumbnailDataUrl(givenRef.thumbnail);
      const givenVersionId = createId('library-doc-version');
      const now = Date.now();
      const result = await projectRevertLinkHoldsOriginal(receipt) ? await withProjectPhotoWrite(project.id, receipt.refId, () => mutateProjectTileReferences(project.id,
        (fresh) => (refOf(fresh, project, receipt.refId) ? planProjectHeadRevert(fresh, receipt, givenVersionId, now, MAX_DOCUMENT_VERSIONS).project : null), 'version-eviction', now)) : null;
      if (!result || typeof result === 'string' || result.status !== 'changed') { changedSince += 1; continue; }
      restored += 1;
      refreshProjectPhotoCache(result.project);
      const step = steps.get(receipt.refId);
      // The project is back either way: a tab that cannot follow now offers the project's photo itself.
      if (step) await takeBackInTab(step, result.project, receipt.refId, actions).catch(() => undefined);
      takenBack.push({ receipt, headTileDocumentId: headOf(result.project.documents.find(({ id }) => id === receipt.refId)), givenVersionId, givenThumbnail });
    }
    await backToTab(homeTabId, actions).catch(() => undefined);
    return { status: 'done', restored, changedSince, missing };
  };
  const redo = async (): Promise<ProjectChange | null> => {
    if (takenBack.length !== receipts.length) return null;
    const now = Date.now();
    const again: ProjectHeadRevertReceipt[] = [];
    const pictures = new Map<string, string | null>();
    const before = await loadProjectStrict(project.id);
    for (const { receipt } of takenBack) {
      // A linked file may hold another picture by now, which the edit was not made on.
      if (!await projectRevertLinkHoldsOriginal(receipt)) return null;
      pictures.set(receipt.refId, await libraryThumbnailDataUrl(before?.documents.find(({ id }) => id === receipt.refId)?.thumbnail ?? null));
    }
    const result = await mutateProjectTileReferences(project.id, (fresh) => {
      again.length = 0;
      let next: LibraryProject = fresh;
      for (const { givenThumbnail, givenVersionId, headTileDocumentId, receipt } of takenBack) {
        const { refId } = receipt;
        const ref = refOf(next, project, refId);
        if (!ref || headOf(ref) !== headTileDocumentId) return null;
        if (receipt.kind !== 'version') {
          const linked = planLinkedHeadAgain(next, refId, givenVersionId, givenThumbnail, now);
          if (!linked) return null;
          next = linked;
          again.push(receipt);
          continue;
        }
        const given = ref.versions?.find(({ id }) => id === givenVersionId);
        const archivedVersionId = createId('library-doc-version');
        const plan = planRestoreProjectDocumentVersionV1(next, refId, givenVersionId, archivedVersionId, now, undefined, undefined, givenThumbnail);
        if (!plan.project || !given) return null;
        next = plan.project;
        again.push({ kind: 'version', projectId: project.id, refId, keptTileDocumentId: given.tileDocumentId, archivedVersionId,
          beforeThumbnail: pictures.get(refId) ?? null, beforeImportedSnapshot: ref.importedSnapshot });
      }
      return next;
    }, 'version-eviction', now);
    if (result.status !== 'changed') return null;
    refreshProjectPhotoCache(result.project);
    return giveEditChange(project, again, new Map(), actions, name);
  };
  return { projectId: project.id, createdAt: project.createdAt, field: 'photos',
    changes: receipts.map(({ refId }) => ({ id: refId, before: null, after: 'given' })), kept: { name, undo, redo } };
}
