import { sha256Bytes } from '@/lib/automation/core/digest';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { documentWithAdjustments } from '@/lib/effect/copiedAdjustments';
import { awaitPendingFullResolutionUpgrade, fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { libraryThumbnailDataUrl, loadProjectStrict, MAX_DOCUMENT_VERSIONS, mutateProjectTileReferences } from '@/lib/library/libraryDb';
import { planRestoreProjectDocumentVersionV1 } from '@/lib/library/libraryVersionActions';
import { readLinkedFile } from '@/lib/library/linkedSource';
import type { ProjectChange, ProjectChangeUndo } from '@/lib/library/projectChangeUndo';
import { findArchivedHeadVersion, planProjectHeadRevert, projectRevertLinkHoldsOriginal, type ProjectHeadRevertReceipt } from '@/lib/library/projectHeadRevert';
import { projectPhotoHead } from '@/lib/library/projectPhotoHead';
import { withProjectPhotoWrite } from '@/lib/library/projectPhotoOpenLock';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createId } from '@/model/Layer';
import type { CopiedAdjustment } from '@/state/adjustmentClipboardStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type DocumentIsolationToken } from '@/state/editorStore';
import type { Command } from '@/state/history';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { recordProjectDocumentCommit } from '@/ui/projects/projectDocumentLinkage';
import { projectEditorSession } from '@/ui/projects/projectEditorSession';
import { projectLinkedFailureMessage } from '@/ui/projects/projectLinkedCopy';
import { refreshProjectPhotoCache, saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { GIVE_EDIT_COPY as COPY } from './giveEditCopy';

export type GiveEditActions = Pick<CanvasActions, 'captureLibrarySnapshot' | 'snapshotComposite' | 'switchDocumentTab'
  | 'withTransientImageDocument' | 'withTransientLibrarySnapshotDocument'>;

/** The edit in the History of a photo that was open in a tab. */
export interface OpenPhotoStep { readonly tabId: string; readonly command: Command }

/** Says why one photo did not get the edit; the others go on. */
class PhotoRefused extends Error {}

export interface GiveEditResult {
  readonly given: readonly ProjectHeadRevertReceipt[];
  /** By photo: the step in the History of one that was open, which Undo takes back there too. */
  readonly steps: ReadonlyMap<string, OpenPhotoStep>;
  readonly refused: readonly { readonly title: string; readonly reason: string }[];
  /** What saving said about some photos, such as a 16-bit one stored in 8, once each. */
  readonly notes: ReadonlySet<string>;
}

export interface GiveEditRun {
  readonly project: Pick<LibraryProject, 'id' | 'createdAt'>;
  readonly photoIds: readonly string[];
  readonly items: readonly CopiedAdjustment[];
  readonly actions: GiveEditActions;
  readonly signal: AbortSignal;
  readonly onDone: (done: number) => void;
}

/** Edits the photo in the editor's hands and saves it as the project's new version. The version before stays stored. */
async function editAndSave(run: GiveEditRun, ref: LibraryDocumentRef, notes: Set<string>, isolationToken?: DocumentIsolationToken): Promise<LibraryDocumentRef> {
  const opened = useEditorStore.getState().document;
  if (!opened) throw new PhotoRefused(COPY.missing);
  if (fullResolutionBlockReason(opened.id) !== null) await awaitPendingFullResolutionUpgrade(opened.id);
  const store = useEditorStore.getState();
  const before = store.document;
  if (before?.id !== opened.id) throw new PhotoRefused(COPY.missing);
  const edited = documentWithAdjustments(before, run.items);
  if (!edited.ok) throw new PhotoRefused(edited.reason === 'already' ? COPY.already : edited.reason === 'lut' ? COPY.lut : COPY.noPicture);
  store.commitDocumentChange(COPY.step, before, edited.document, isolationToken ? { isolationToken } : undefined);
  const after = useEditorStore.getState().document;
  if (!after || after === before) throw new PhotoRefused(COPY.missing);
  const command = store.history === useEditorStore.getState().history ? undefined : useEditorStore.getState().history.undoStack.at(-1);
  try {
    // One notice tells of the whole run, so the save's own words go into it.
    return await saveProjectEdit(run.project.id, ref, after, { ...run.actions, showToast: (message: string) => { notes.add(message); } }, 'editable',
      // A photo in a tab is held to the version that tab opened: an older one must not go over a newer.
      isolationToken ? { expectedHead: projectPhotoHead(ref) ?? undefined } : {});
  } catch (error) {
    // A photo in a tab must not be left with an edit the project does not have.
    if (!isolationToken && command) useEditorStore.getState().undoExpectedCommand(command);
    throw error;
  }
}

/** Everything Undo needs is read before the save: the save replaces the stored small picture. */
async function giveToPhoto(run: GiveEditRun, ref: LibraryDocumentRef, steps: Map<string, OpenPhotoStep>, notes: Set<string>): Promise<ProjectHeadRevertReceipt> {
  const { actions, project } = run;
  const beforeThumbnail = await libraryThumbnailDataUrl(ref.thumbnail);
  const { tabs, activeTabId } = useDocumentTabsStore.getState();
  const open = projectEditorSession(project.id, ref.id, tabs, activeTabId, useEditorStore.getState().document);
  const linked = ref.source.kind === 'handle' || ref.source.kind === 'folder' ? await readLinkedFile(ref.source, { prompt: true }) : null;
  if (linked && !linked.ok) throw new PhotoRefused(COPY.unreadable);
  const hub = { isolateDocument: true, preserveHubOnOpen: true } as const;
  let saved: LibraryDocumentRef;
  if (open) {
    await actions.switchDocumentTab(open.tabId);
    if (useEditorStore.getState().document !== open.document) throw new PhotoRefused(COPY.unsaved);
    saved = await editAndSave(run, ref, notes);
    const command = useEditorStore.getState().history.undoStack.at(-1);
    if (command?.label === COPY.step) steps.set(ref.id, { tabId: open.tabId, command });
  } else if (linked?.ok) {
    saved = await actions.withTransientImageDocument(linked.file, (lease) => editAndSave(run, ref, notes, lease.mutationAuthority.isolationToken), hub);
  } else if (ref.source.kind === 'snapshot') {
    saved = await actions.withTransientLibrarySnapshotDocument({ tileDocumentId: ref.source.tileDocumentId, title: ref.title },
      (lease) => editAndSave(run, ref, notes, lease.mutationAuthority.isolationToken), hub);
  } else throw new PhotoRefused(COPY.placeholder);

  if (saved.source.kind !== 'snapshot') throw new Error(COPY.missing);
  const common = { projectId: project.id, refId: ref.id, keptTileDocumentId: saved.source.tileDocumentId, beforeThumbnail };
  if (ref.source.kind === 'snapshot') {
    const archived = findArchivedHeadVersion(ref, saved);
    if (!archived) throw new Error(COPY.missing);
    return { ...common, kind: 'version', archivedVersionId: archived.id, beforeImportedSnapshot: ref.importedSnapshot };
  }
  const file = linked?.ok ? linked.file : null;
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

/** Gives the edit to one photo after another. Each is stored before the next begins, so Stop keeps what is done. */
export async function giveEditToPhotos(run: GiveEditRun): Promise<GiveEditResult> {
  const given: ProjectHeadRevertReceipt[] = [];
  const steps = new Map<string, OpenPhotoStep>();
  const notes = new Set<string>();
  const refused: { title: string; reason: string }[] = [];
  const homeTabId = useDocumentTabsStore.getState().activeTabId;
  for (const [index, photoId] of run.photoIds.entries()) {
    if (run.signal.aborted) break;
    let title = '';
    try {
      const ref = refOf(await loadProjectStrict(run.project.id), run.project, photoId);
      if (!ref) throw new PhotoRefused(COPY.missing);
      ({ title } = ref);
      const receipt = await withProjectPhotoWrite(run.project.id, photoId, () => automationExecutionGate.runExclusive(() => giveToPhoto(run, ref, steps, notes)));
      if (typeof receipt === 'string') throw new PhotoRefused(COPY.busy);
      given.push(receipt);
    } catch (error) {
      refused.push({ title, reason: error instanceof PhotoRefused ? error.message : projectLinkedFailureMessage(error, COPY.notSaved) });
    }
    run.onDone(index + 1);
  }
  await backToTab(homeTabId, run.actions);
  return { given, refused, steps, notes };
}

/** Where one photo stood when Undo left it, which is what Redo starts from. */
interface TakenBack {
  readonly refId: string;
  readonly headTileDocumentId: string;
  readonly givenVersionId: string;
  readonly givenThumbnail: string | null;
}

const headOf = (ref: LibraryDocumentRef | undefined): string | null => (ref?.source.kind === 'snapshot' ? ref.source.tileDocumentId : null);

/** One step of the project's own Undo for the whole run. */
export function giveEditChange(project: Pick<LibraryProject, 'id' | 'createdAt'>, receipts: readonly ProjectHeadRevertReceipt[],
  steps: GiveEditResult['steps'], actions: Pick<GiveEditActions, 'switchDocumentTab'>): ProjectChange {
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
      const headTileDocumentId = headOf(result.project.documents.find(({ id }) => id === receipt.refId));
      if (headTileDocumentId) takenBack.push({ refId: receipt.refId, headTileDocumentId, givenVersionId, givenThumbnail });
    }
    await backToTab(homeTabId, actions).catch(() => undefined);
    return { status: 'done', restored, changedSince, missing };
  };
  const redo = async (): Promise<ProjectChange | null> => {
    // A photo linked to a file went back to that file, where no earlier version can be put on top.
    if (takenBack.length !== receipts.length) return null;
    const now = Date.now();
    const again: ProjectHeadRevertReceipt[] = [];
    const pictures = new Map<string, string | null>();
    const before = await loadProjectStrict(project.id);
    for (const { refId } of takenBack) pictures.set(refId, await libraryThumbnailDataUrl(before?.documents.find(({ id }) => id === refId)?.thumbnail ?? null));
    const result = await mutateProjectTileReferences(project.id, (fresh) => {
      again.length = 0;
      let next: LibraryProject = fresh;
      for (const { givenThumbnail, givenVersionId, headTileDocumentId, refId } of takenBack) {
        const ref = refOf(next, project, refId);
        if (headOf(ref) !== headTileDocumentId) return null;
        const given = ref?.versions?.find(({ id }) => id === givenVersionId);
        const archivedVersionId = createId('library-doc-version');
        const plan = planRestoreProjectDocumentVersionV1(next, refId, givenVersionId, archivedVersionId, now, undefined, undefined, givenThumbnail);
        if (!plan.project || !given) return null;
        next = plan.project;
        again.push({ kind: 'version', projectId: project.id, refId, keptTileDocumentId: given.tileDocumentId, archivedVersionId,
          beforeThumbnail: pictures.get(refId) ?? null, beforeImportedSnapshot: ref?.importedSnapshot });
      }
      return next;
    }, 'version-eviction', now);
    if (result.status !== 'changed') return null;
    refreshProjectPhotoCache(result.project);
    return giveEditChange(project, again, new Map(), actions);
  };
  return { projectId: project.id, createdAt: project.createdAt, field: 'photos',
    changes: receipts.map(({ refId }) => ({ id: refId, before: null, after: 'given' })), kept: { name: COPY.step, undo, redo } };
}
