import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { reserveProjectName } from '@/lib/library/projectNames';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { noticesAreGathered, operationNotificationPolicy, saveFailedPolicy, saveOperation, saveRecoveredPolicy, saveStorageFullPolicy, shownEverywhere, type NotificationAction, type NotificationPolicy } from '@/lib/platform/notifications';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, StorageFullError, storageFullErrorFor } from '@/lib/platform/storageFullCopy';
import { openProjectHub, openProjectsForStorage } from '@/lib/shell/projectHub';
import { useSizeNews } from '@/lib/shell/anotherSizeState';
import { provideSaveAll } from '@/lib/shell/saveAllPort';
import type { Document } from '@/model/Document';
import { LIBRARY_PROJECT_MISSING_ERROR, loadProjectStrict } from '@/lib/library/libraryDb';
import { createId } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { PhotoToSave } from '@/ui/canvas/hooks/photoAtSave';
import { noteSaveHoldsEdits, projectCollectionSavepointMatches, readLinkedProjectSaveAttempt, readProjectCollectionSave, recordLinkedProjectSaveAttempt } from './projectCollectionSaveState';
import { detachedProjectPhotos, getProjectDocumentLink, linkedProjectPhoto, projectDocumentMatchesOpenHead, projectDocumentsAtOpen,
  projectPhotoConflictOrigin, tellOfUnseenLoss, useProjectDocumentLinkStore, type ProjectDocumentLink } from './projectDocumentLinkState';
import { isProjectPhotoConflictMessage, projectLinkedFailureMessage, projectPhotoConflictMessage, PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { claimProjectVersionWorkLease, releaseProjectVersionWorkLease, subscribeProjectVersionWorkLease } from './projectVersionWorkLease';
import { queuePhotoSave } from './savePhotoQueue';
import { photoWhileOpen } from './savePhotoWhileOpen';
import { readSaveTogether, recordSaveTogether } from './saveTogether';

export { pendingPhotoSave } from './savePhotoQueue';

provideSaveAll(async () => (await import('./saveAllPhotos')).saveAllPhotos(undefined, undefined, 'ask'));

type SavePorts = Pick<CanvasActions, 'captureLibrarySnapshot' | 'snapshotComposite' | 'showToast'> & {
  /** Takes the photo as it is at this moment; nothing done afterwards changes what it stores. */
  readonly capturePhotoAtSave: (document: Document) => PhotoToSave;
};
type CurrentSavePorts = SavePorts & Pick<CanvasActions, 'saveProject'> & Partial<Pick<CanvasActions, 'readProjectSaveDestination'>>;
export type LinkedProjectSaveAction = (document: Document, link: ProjectDocumentLink) => Promise<boolean>;

/**
 * The list of notices keeps this function until the window closes, and a function keeps all that the one around it holds.
 * Written inside a save it would keep the photo with its pixels; here it holds one id.
 */
const viewProjectAction = (projectId: string): NotificationAction =>
  ({ label: COPY.viewProject, run: () => openProjectHub({ section: 'projects', projectId }) });

/** Room can be made in Projects; until then a file keeps the work. Both open what File and Projects already offer. */
function storageFullAction(documentId: string, linked: boolean): NotificationAction {
  return {
    label: OPEN_PROJECTS_FOR_STORAGE,
    run: openProjectsForStorage,
    second: {
      label: linked ? COPY.saveCopy : COPY.saveProjectAs,
      run: () => {
        const document = useEditorStore.getState().document;
        if (document?.id === documentId) useProjectDocumentLinkStore.setState({ fileCopyRequest: document });
      },
    },
  };
}

export function canSaveCurrentDocumentInHub(): boolean {
  const document = useEditorStore.getState().document;
  return !!document && (getProjectDocumentLink(document.id) !== undefined || detachedProjectPhotos.has(document.id));
}

export async function saveCurrentDocument(actions: CurrentSavePorts, editorReady?: () => boolean): Promise<boolean> {
  // A stroke just let go is already in the pixels; without its History step the photo saved would be half of each.
  flushPendingRasterCommit();
  const document = useEditorStore.getState().document;
  const link = document && getProjectDocumentLink(document.id);
  if (document && link && await saveLinkedProjectDocument(document, link, actions, editorReady)) return true;
  const detachedFrom = document && detachedProjectPhotos.get(document.id);
  if (detachedFrom) {
    const live = useEditorStore.getState().document;
    if (live?.id === document.id) useProjectDocumentLinkStore.setState({ fileCopyRequest: live });
    else actions.showToast(notSavedElsewhere(document, detachedFrom.projectName, COPY.photoRemoved(detachedFrom.projectName)), 'error');
    return false;
  }
  if (link) return false;
  const destination = actions.readProjectSaveDestination?.().kind;
  if (!document || destination === 'opened-file' || destination === 'correspondence-review') return actions.saveProject();
  const blocked = saveBlockedBy(document, editorReady);
  if (blocked) {
    actions.showToast(blocked === 'hub' ? COPY.firstSaveFromEditor : COPY.finishEditing, blocked === 'hub' ? 'info' : 'refused');
    return false;
  }
  return takePhotoSave(document, undefined, actions);
}

/** Why the photo cannot be taken at this moment: another screen is up, or an edit on it is only half made. */
function saveBlockedBy(document: Document, editorReady: () => boolean = () => true): 'hub' | 'edit' | null {
  const state = useEditorStore.getState();
  const tabs = useDocumentTabsStore.getState();
  // Save All goes through the tabs behind Projects as well: the pixels are there, only not on screen.
  if (state.hubOpen && !noticesAreGathered()) return 'hub';
  return state.document !== document || state.effectDraft || state.opacityDraft || tabs.transitioning || tabs.automationLease
    || tabs.automationIsolation || !editorReady() ? 'edit' : null;
}

/** A photo that another tab is about to replace counts as gone. */
const photoIsOnScreen = (document: Document) => {
  const state = useEditorStore.getState();
  const tabs = useDocumentTabsStore.getState();
  return state.document?.id === document.id && !state.hubOpen && !tabs.busy && !tabs.transitioning;
};

/** With another photo or Projects on screen, a failure has to say which photo it is about. */
const notSavedElsewhere = (document: Document, projectName: string, reason: string) =>
  COPY.notSavedTo(document.name.trim() || 'Untitled', projectName, reason);

const placed = (policy: NotificationPolicy, onScreen: boolean) => onScreen ? policy : shownEverywhere(policy, policy.operation ?? 'save');

/** Takes the photo now and saves it in its turn. What the person does next cannot change or stop that save. */
function takePhotoSave(document: Document, link: ProjectDocumentLink | undefined, actions: SavePorts): Promise<boolean> {
  return queuePhotoSave(document, () => {
    noteSaveHoldsEdits(document, useEditorStore.getState().dirty);
    const isSaved = !!link && projectCollectionSavepointMatches(document, useLibraryStore.getState().projects);
    const photo = isSaved ? null : actions.capturePhotoAtSave(document);
    const bakedAskVisits = link?.projectCreatedAt === undefined ? undefined : readBakedAskVisits(document, link, link.projectCreatedAt);
    recordLinkedProjectSaveAttempt(document, { state: 'saving' });
    return {
      run: () => runPhotoSave({ document, link, photo, bakedAskVisits, actions }),
      replaced: () => { recordLinkedProjectSaveAttempt(document, null); },
    };
  });
}

/** Asked for at Save: an Undo during the save takes the live marks away. */
function readBakedAskVisits(document: Document, link: ProjectDocumentLink, projectCreatedAt: number): Promise<readonly string[] | undefined> {
  return Promise.all([import('./projectAskPhotoMemory'), import('@/lib/library/askPhotoConversations')])
    .then(([memory, conversations]) => memory.bakedAskPhotoVisits(
      conversations.askPhotoConversationKey(link.projectId, projectCreatedAt, link.refId), document.id))
    .catch(() => undefined);
}

interface TakenPhoto {
  readonly document: Document;
  /** The project photo this was when Save was chosen; none for a first save. */
  readonly link: ProjectDocumentLink | undefined;
  /** Null when the project already held the photo as it was; should it turn out not to, the open photo is read instead. */
  readonly photo: PhotoToSave | null;
  readonly bakedAskVisits: Promise<readonly string[] | undefined> | undefined;
  readonly actions: SavePorts;
}

async function runPhotoSave(taken: TakenPhoto): Promise<boolean> {
  const { document } = taken;
  let lease: symbol | null = null;
  try {
    lease = await claimLeaseInTurn();
    // An earlier save in the queue may have made the project, or moved the photo's head to its own version.
    const link = getProjectDocumentLink(document.id);
    if (link) return await savePhotoToItsProject(taken, link, lease !== null);
    if (!taken.link) return await savePhotoToNewProject(taken, lease !== null);
    return detachedProjectPhotos.has(document.id) ? false : failLinkedSave(taken, taken.link, COPY.changed);
  } finally {
    if (lease) releaseProjectVersionWorkLease(lease);
  }
}

const LEASE_WAIT_MS = 60_000;

/** Another project save ends by itself within seconds, and this photo is already taken, so it can wait. */
async function claimLeaseInTurn(): Promise<symbol | null> {
  const deadline = Date.now() + LEASE_WAIT_MS;
  for (;;) {
    const lease = claimProjectVersionWorkLease();
    const left = deadline - Date.now();
    if (lease || left <= 0) return lease;
    await new Promise<void>((resolve) => {
      const go = () => { clearTimeout(timer); stop(); resolve(); };
      const stop = subscribeProjectVersionWorkLease(go);
      const timer = setTimeout(go, left);
    });
  }
}

/** The project the photo lies in, while both are there. */
async function projectWith(documentId: string): Promise<string | null> {
  const link = getProjectDocumentLink(documentId);
  return link && linkedProjectPhoto(await loadProjectStrict(link.projectId).catch(() => null), link) ? link.projectId : null;
}

async function savePhotoToNewProject({ document, photo: atSave, actions }: TakenPhoto, hasLease: boolean): Promise<boolean> {
  const operation = saveOperation(document.id, 'projects');
  const title = document.name.trim() || 'Untitled';
  const sizes = document.sizeLink && await useSizeNews.getState().projectFor?.(document, projectWith);
  const together = document.sizeLink ? null : readSaveTogether(document.id), beside = sizes?.projectId ?? together?.projectId ?? undefined;
  const reservation = reserveProjectName(sizes?.name.trim() || together?.name || title, useLibraryStore.getState().projects.map(project => project.name));
  try {
    if (!hasLease) throw new Error(COPY.saveBusy);
    const [{ discardFreshProjectDocumentSnapshotV1 }, linkage, { captureFittingLibraryThumbnail }] = await Promise.all([
      import('@/lib/library/projectDocuments'),
      import('./projectDocumentLinkage'),
      import('@/lib/library/thumbnailSizing'),
    ]);
    const photo = atSave ?? photoWhileOpen(document, actions);
    const thumbnail = await captureFittingLibraryThumbnail(photo.thumbnail);
    if (!thumbnail) throw new Error(COPY.pictureRefused);
    const saved = await photo.store();
    let committed = false;
    let quota: StorageFullError | null = null;
    try {
      // Ask or the project panel may have put the photo in a project meanwhile; a second project would split it in two.
      if (getProjectDocumentLink(document.id)) throw new Error(COPY.firstSaveChanged);
      const ref: LibraryDocumentRef = {
        id: createId('library-doc-ref'), title, width: document.width, height: document.height, layerCount: document.layers.length,
        thumbnail, source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, fidelity: saved.fidelity },
        addedAt: Date.now(), revisionAtAdd: document.revision, storageBytes: saved.estimatedBytes,
      };
      const library = useLibraryStore.getState();
      const added = beside ? await library.addDocumentToProject(beside, ref).then(() => true, (error: unknown) => {
        if (together && error instanceof Error && error.name === LIBRARY_PROJECT_MISSING_ERROR) return false;
        throw error;
      }) : false;
      const project = added ? useLibraryStore.getState().projects.find(({ id }) => id === beside)! : await library.createProject(reservation.name, [ref], reservation);
      if (together) recordSaveTogether(together, project.id, project.name);
      committed = true;
      const stored = project.documents.find(({ id }) => id === ref.id) ?? project.documents[0];
      linkage.rememberProjectDocumentLink(document.id, linkage.projectDocumentLink(project.id, stored, document.revision, project.createdAt), false);
      linkage.recordProjectDocumentCommit(document, project, stored);
      const action = viewProjectAction(project.id);
      const recovered = saveRecoveredPolicy(document.id, operation), said = added ? COPY.savedIn(project.name) : COPY.savedToProjects(project.name);
      if (recovered) actions.showToast(said, 'success', action, undefined, recovered);
      else actions.showToast(said, 'success', action);
      tellOfUnseenLoss(document, actions.showToast, saved.storedDepth === 16);
      return true;
    } catch (error) {
      quota = error instanceof StorageFullError
        ? error
        : storageFullErrorFor(error, STORAGE_FULL_OPERATION.savePhoto, saved.estimatedBytes);
      throw quota ?? error;
    } finally {
      if (!committed) await discardFreshProjectDocumentSnapshotV1(saved).catch((cleanupError: unknown) => {
        if (!quota) throw cleanupError;
      });
    }
  } catch (error) {
    const reason = projectLinkedFailureMessage(error, COPY.firstSaveFailed);
    const onScreen = photoIsOnScreen(document);
    const message = onScreen ? reason : notSavedElsewhere(document, COPY.projects, reason);
    const failed = saveFailedPolicy(document.id, operation);
    if (error instanceof StorageFullError) {
      actions.showToast(message, 'error', storageFullAction(document.id, false), undefined, placed(saveStorageFullPolicy(document.id, operation), onScreen));
    } else actions.showToast(message, 'error', undefined, undefined, placed(failed, onScreen));
    return false;
  } finally {
    recordLinkedProjectSaveAttempt(document, null);
    reservation.release();
  }
}

/** A failed Library read does not establish that the photo was removed. */
export async function readLinkedProjectSaveTarget(document: Document, link: ProjectDocumentLink, current: () => boolean) {
  const project = await loadProjectStrict(link.projectId);
  const ref = linkedProjectPhoto(project, link);
  if (!current() || getProjectDocumentLink(document.id) !== link) return null;
  if (project && ref) return { project, ref };
  const { forgetProjectDocumentLink } = await import('./projectDocumentLinkage');
  if (!current() || getProjectDocumentLink(document.id) !== link) return null;
  const projectName = project?.createdAt === link.projectCreatedAt ? project?.name : link.projectName;
  detachedProjectPhotos.set(document.id, { ...link, projectName: projectName ?? COPY.project });
  forgetProjectDocumentLink(document.id);
  return null;
}

/** Saves the photo as it is now to its project, whatever happens in the editor before the write is done. */
export async function saveLinkedProjectDocument(
  document: Document, link: ProjectDocumentLink, actions: SavePorts, editorReady?: () => boolean,
): Promise<boolean> {
  const blocked = saveBlockedBy(document, editorReady);
  if (!blocked && getProjectDocumentLink(document.id) === link) return takePhotoSave(document, link, actions);
  // The photo may have left its project; then a copy is offered instead of asking for a finished edit.
  try {
    const target = await readLinkedProjectSaveTarget(document, link, () => useEditorStore.getState().document === document);
    if (detachedProjectPhotos.has(document.id)) return false;
    if (!target || !blocked) return failLinkedSave({ document, actions }, link, COPY.changed);
    actions.showToast(blocked === 'hub' ? COPY.saveFromEditor(target.project.name) : COPY.finishEditing, blocked === 'hub' ? 'info' : 'refused');
    return false;
  } catch (error) {
    return failLinkedSave({ document, actions }, link, projectLinkedFailureMessage(error));
  }
}

const linkedOperation = (document: Document, link: ProjectDocumentLink) => saveOperation(document.id, `${link.projectId}/${link.refId}`);

function failLinkedSave({ document, actions }: Pick<TakenPhoto, 'document' | 'actions'>, link: ProjectDocumentLink, reason: string, storageFull = false): false {
  recordLinkedProjectSaveAttempt(document, { state: 'failed', reason });
  const onScreen = photoIsOnScreen(document);
  const message = onScreen ? reason : notSavedElsewhere(document, link.projectName ?? COPY.project, reason);
  const operation = linkedOperation(document, link);
  const failed = saveFailedPolicy(document.id, operation);
  if (storageFull) {
    actions.showToast(message, 'error', storageFullAction(document.id, true), undefined, placed(saveStorageFullPolicy(document.id, operation), onScreen));
  } else if (!isProjectPhotoConflictMessage(reason)) actions.showToast(message, 'error', undefined, undefined, placed(failed, onScreen));
  // The photo carries its own standing notice about the conflict; elsewhere this is the only word of it.
  else if (!onScreen) actions.showToast(message, 'info', undefined, undefined, placed(operationNotificationPolicy(document.id, 'info', operation), onScreen));
  return false;
}

async function savePhotoToItsProject(taken: TakenPhoto, link: ProjectDocumentLink, hasLease: boolean): Promise<boolean> {
  const { document, actions } = taken;
  const fail = (reason: string, storageFull = false) => failLinkedSave(taken, link, reason, storageFull);
  // Only the photo's place in the project can still stop this save. The commit itself checks the stored version again.
  const holdsLink = () => getProjectDocumentLink(document.id) === link;
  let checkingTarget = true;
  try {
    if (!hasLease) return fail(COPY.saveBusy);
    if (taken.link && (taken.link.projectId !== link.projectId || taken.link.refId !== link.refId)) return fail(COPY.changed);
    const target = await readLinkedProjectSaveTarget(document, link, () => true);
    checkingTarget = false;
    if (!target || target.ref.source.kind === 'placeholder') {
      if (detachedProjectPhotos.has(document.id)) return false;
      return fail(COPY.changed);
    }
    const { project, ref } = target;
    const { refreshProjectPhotoCache, saveProjectEdit } = await import('./saveProjectEdit');
    if (!holdsLink()) return fail(COPY.changed);
    const saved = readProjectCollectionSave(document, [project]);
    const mayBeClean = projectDocumentsAtOpen.has(document) || !!saved;
    if (mayBeClean && link.head && !matchesProjectPhotoHead(ref, link.head)) {
      refreshProjectPhotoCache(project);
      return fail(projectPhotoConflictMessage(projectPhotoConflictOrigin(project, ref, document)));
    }
    if (projectDocumentMatchesOpenHead(document, project, ref) || saved?.refId === ref.id) {
      recordLinkedProjectSaveAttempt(document, null);
      actions.showToast(COPY.alreadySavedIn(project.name), 'info');
      return true;
    }
    const [{ assessProjectSnapshotCapacity }, { editableSnapshotDecision }] = await Promise.all([
      import('@/lib/library/projectDocuments'), import('./projectSnapshotModel'),
    ]);
    const capacity = await assessProjectSnapshotCapacity(document, 'editable');
    const decision = editableSnapshotDecision(capacity);
    if (decision.kind !== 'capture-editable') return fail(decision.message, capacity.decision === 'blocked');
    await saveProjectEdit(project.id, ref, document, actions, 'editable', {
      assertMaySave: holdsLink, bakedAskVisits: taken.bakedAskVisits, ...(taken.photo ? { photo: taken.photo } : {}),
    });
    recordLinkedProjectSaveAttempt(document, null);
    const recovered = saveRecoveredPolicy(document.id, linkedOperation(document, link));
    if (recovered) actions.showToast(COPY.savedIn(project.name), 'success', undefined, undefined, recovered);
    return true;
  } catch (error) {
    const reason = projectLinkedFailureMessage(error);
    // The removal may have won while the photo was being stored.
    if (!checkingTarget && reason === COPY.changed && holdsLink()) {
      await readLinkedProjectSaveTarget(document, link, holdsLink).catch(() => null);
      if (detachedProjectPhotos.has(document.id)) return false;
    }
    return fail(reason, error instanceof StorageFullError);
  } finally {
    if (readLinkedProjectSaveAttempt(document)?.state === 'saving') recordLinkedProjectSaveAttempt(document, null);
  }
}
