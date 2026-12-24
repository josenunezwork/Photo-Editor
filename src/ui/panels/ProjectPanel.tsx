import { WaitRows } from '@/ui/primitives/Waiting';
import { ProjectPhotoConflictLink } from '@/ui/projects/projectPhotoConflictPlacement';
import { ProjectDeletionNotice } from '@/ui/projects/ProjectLifecycleArea';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PROJECT_BUSY_REFUSAL, PROJECT_CHANGE_STILL_FINISHING, PROJECT_NO_ACTIVE_DOCUMENT_REFUSAL, PROJECT_NO_DOCUMENTS_REFUSAL, PROJECT_PLACEHOLDER_REFUSAL, refusedProjectControlName } from '@/ui/projects/refusedProjectControlCopy';

import { ExternalLink, FolderKanban, FolderPlus, ImagePlus, MoreHorizontal, StickyNote, X } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';

import { openProjectHub } from '@/lib/shell/projectHub';
import { documentTabHasUnsavedWork, useProjectCollectionSaveStore, useSavedProjectTabIds } from '@/ui/projects/projectCollectionSaveState';
import { useProjectDocumentLinkStore } from '@/ui/projects/projectDocumentLinkState';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { APPLY_PROJECT_LOOK_LABEL, APPLY_PROJECT_LOOK_UNSAVED, requestProjectMethods } from '@/ui/projects/projectMethodsRequest';
import { useProjectSavedLookLabel } from '@/ui/projects/useProjectSavedLookLabel';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_COLOR_HEX } from '@/ui/projects/projectColor';
import { useProjectBatchExportWorkflow } from '@/ui/projects/useProjectBatchExportWorkflow';
import { ProjectBatchExportStatus } from '@/ui/projects/ProjectBatchExportStatus';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';
import { PROJECT_DELETE_FACTS, projectDeleteConfirmationBody } from '@/ui/projects/projectDeleteCopy';
import { useProjectCreationWorkflow } from '@/ui/projects/useProjectCreationWorkflow';
import { ProjectCreateDialog } from '@/ui/projects/ProjectCreateDialog';
import { PROJECT_CREATE_COPY } from '@/ui/projects/projectCreateCopy';
import { useProjectRenameWorkflow } from '@/ui/projects/useProjectRenameWorkflow';
import { ProjectRenameDialog } from '@/ui/projects/ProjectRenameDialog';
import { ConfirmDialog, Dropdown, IconButton, Tooltip, type DropdownItem } from '@/ui/primitives';
import { ConfirmDialogRefusal } from '@/ui/primitives/confirmDialogCopy';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails, DialogEmptyState } from '@/ui/primitives/dialogParts';
import { documentTabLimitMessage } from '@/lib/document/documentTabLimit';
import { downloadBlob } from '@/lib/export/exportFormats';
import { isAnyLinkedSource, linkedFileHandle, readLinkedFile } from '@/lib/library/linkedSource';
import { assessProjectSnapshotCapacity, projectDocumentToFile } from '@/lib/library/projectDocuments';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
// The dock caption is an 11px line with no room for a persistence control, and a
// sentence that flips under the reader as an async promise resolves is worse than
// one that is true in the default case and merely conservative in the rare
// persisted one. So this surface states the best-effort sentence unconditionally;
// the Projects toolbar is where the state is read and the request is offered.
import { LIBRARY_STORAGE_COPY } from '@/lib/library/storageUsage';
import { projectExportTone,
  summarizeProjectExport,
} from '@/lib/library/batchExport';
import {
  getProjectDocumentLink,
  rememberProjectDocumentLink,
  projectDocumentLink,
  projectPhotoIsStale,
} from '@/ui/projects/projectDocumentLinkage';
import { openProjectPhotoWithGuard } from '@/ui/projects/openProjectPhotoGuard';
import { projectEditorSession } from '@/ui/projects/projectEditorSession';
import { PROJECT_OPEN_SESSION_COPY } from '@/ui/projects/projectOpenSessionCopy';
import { LINKED_FILE_PERMISSION_DENIED_ERROR, linkedReadFailureMessage, PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { PROJECT_CLEANUP_COPY } from '@/ui/projects/projectCleanupCopy';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Document as EditorDocument } from '@/model/Document';
import { addCurrentDocument } from '@/ui/projects/addCurrentDocument';
import { ProjectCleanupNotice } from '@/ui/projects/ProjectCleanupNotice';
import { ProjectSnapshotFallbackDialog } from '@/ui/projects/ProjectSnapshotFallbackDialog';
import { ProjectVersionEvictionDialog } from '@/ui/projects/ProjectVersionEvictionDialog';
import { editableSnapshotDecision } from '@/ui/projects/projectSnapshotModel';
import { countNoun } from '@/lib/shell/copyFormat';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { useProjectVersionSaveWorkflow } from '@/ui/projects/useProjectVersionSaveWorkflow';
import { ProjectVersionSaveNotice } from '@/ui/projects/ProjectVersionSaveNotice';
import { claimProjectVersionWorkLease, getProjectVersionWorkLease, releaseProjectVersionWorkLease, subscribeProjectVersionWorkLease } from '@/ui/projects/projectVersionWorkLease';

/** Notes preview shown in the row tooltip — first ~100 chars, whitespace-collapsed. */
function notesPreview(notes: string): string {
  const collapsed = notes.replace(/\s+/g, ' ').trim();
  return collapsed.length > 100 ? collapsed.slice(0, 100) + '…' : collapsed;
}

/** The entry that takes a removed one's place: the next, or the one before it. */
function neighbourId(items: readonly { id: string }[], id: string): string | null {
  const index = items.findIndex(item => item.id === id);
  return index < 0 ? null : (items[index + 1] ?? items[index - 1])?.id ?? null;
}

/** The panel's control marked `data-<name>="<id>"`, or New Project when it has gone. */
function panelControl(name: 'project-overflow' | 'project-document-remove', id: string | null): HTMLElement | null {
  const panel = document.querySelector<HTMLElement>('[data-project-panel]');
  return Array.from(panel?.querySelectorAll<HTMLElement>(`[data-${name}]`) ?? []).find(element => element.getAttribute(`data-${name}`) === id)
    ?? panel?.querySelector<HTMLElement>('[data-project-create]') ?? null;
}

// Capture retains its reservation after presentation retires; releasing it early
// would admit overlapping document work while addCurrentDocument still persists.
interface AddCurrentOwner {
  project: LibraryProject;
  document: EditorDocument;
  revision: number;
  actions: NonNullable<ReturnType<typeof useCanvasActions>>;
  phase: 'assessing' | 'confirming' | 'capturing';
  retired: boolean;
}

/**
 * `ProjectPanel` — the Pro-only Projects dock surface (IMP6 Home & Library).
 * A named collection of documents lives in {@link useLibraryStore}, saved in this
 * browser on this device. Deliberately not "durable": H8-3 found that word printed
 * over storage the app never asked the browser to persist, and this comment is where
 * the next contributor writing user copy would reach for it. `LIBRARY_STORAGE_COPY`
 * in `@/lib/library/storageUsage` holds the two sentences that are true.
 * On top of the project-metadata CRUD (create / rename / delete) this panel adds
 * per-project document rows: capture the active document as a durable tile
 * snapshot ("Add current document"), reopen a stored document into a tab, remove
 * a document (cascading its snapshot), and download each resolved document file
 * ("Export all photos"). It stays UI-only — the snapshot storage, tab
 * hydration, and batch-export plumbing all live in pure/browser lib modules and
 * the pre-existing {@link CanvasActions}. Lazy-loaded from
 * {@link import('@/ui/layout/PanelDock')} behind a fixed-size placeholder,
 * mirroring the AutomationPanel precedent.
 */
export function ProjectPanel() {
  const hydrated = useLibraryStore((state) => state.hydrated);
  const allProjects = useLibraryStore((state) => state.projects);
  const projects = allProjects.filter(project => project.deletedAt === undefined && project.archivedAt === undefined);
  const hydrateLibrary = useLibraryStore((state) => state.hydrateLibrary);
  const deleteProject = useLibraryStore((state) => state.deleteProject);
  const addDocumentToProject = useLibraryStore((state) => state.addDocumentToProject);
  const removeDocumentFromProject = useLibraryStore((state) => state.removeDocumentFromProject);
  const touchProjectOpened = useLibraryStore((state) => state.touchProjectOpened);

  const actions = useCanvasActions();
  const activeDocument = useEditorStore((state) => state.document);
  const editorDirty = useEditorStore((state) => state.dirty);
  const activeTabId = useDocumentTabsStore((state) => state.activeTabId);
  const savedProjectTabIds = useSavedProjectTabIds();
  useProjectCollectionSaveStore((state) => state.epoch);

  const creation = useProjectCreationWorkflow('dock');
  const rename = useProjectRenameWorkflow('dock');
  const batchExport = useProjectBatchExportWorkflow('dock');
  const batchExportOwnerRef = useRef<object | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LibraryProject | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{ project: LibraryProject; ref: LibraryDocumentRef } | null>(null);
  // Re-importing a linked photo stores a copy even while the confirmation is open: describe the photo as it is now.
  const removeProject = removeTarget ? projects.find(project => project.id === removeTarget.project.id) ?? removeTarget.project : null;
  const removeRef = removeTarget ? removeProject?.documents.find(ref => ref.id === removeTarget.ref.id) ?? removeTarget.ref : null;
  // Local admission stays on workingRef; the Save Version lease additionally
  // excludes replacement docks until the original native attempt settles.
  const [localWorking, setWorkingState] = useState(false);
  const workingRef = useRef(false);
  const versionLeaseRef = useRef<symbol | null>(null);
  const versionLease = useSyncExternalStore(subscribeProjectVersionWorkLease, getProjectVersionWorkLease, getProjectVersionWorkLease);
  const working = localWorking || versionLease !== null;
  const documentWorkBusy = () => workingRef.current || getProjectVersionWorkLease() !== null;
  const addCurrentOwnerRef = useRef<AddCurrentOwner | null>(null);
  const mountedRef = useRef(false);
  const [flattenedTarget, setFlattenedTarget] = useState<{
    project: LibraryProject;
    ref?: undefined;
    owner: AddCurrentOwner;
    documentId: string;
    revision: number;
  } | null>(null);

  const setWorking = useCallback((next: boolean): void => {
    workingRef.current = next;
    setWorkingState(next);
  }, []);

  const versionSave = useProjectVersionSaveWorkflow(actions, {
    claim: () => {
      if (documentWorkBusy()) return null;
      const lease = claimProjectVersionWorkLease();
      if (lease === null) return null;
      versionLeaseRef.current = lease;
      setWorking(true);
      return () => {
        try { releaseProjectVersionWorkLease(lease); }
        finally {
          if (versionLeaseRef.current === lease) {
            versionLeaseRef.current = null;
            if (mountedRef.current) setWorking(false);
          }
        }
      };
    },
  }, batchExport.hostRef);

  const isAddCurrentOwnerCurrent = useCallback((owner: AddCurrentOwner): boolean => {
    if (!mountedRef.current || addCurrentOwnerRef.current !== owner || owner.retired) return false;
    const document = useEditorStore.getState().document;
    return document === owner.document && document.revision === owner.revision
      && (owner.phase === 'capturing'
        || useLibraryStore.getState().projects.find((project) => project.id === owner.project.id) === owner.project);
  }, []);

  const releaseAddCurrentOwner = useCallback((owner: AddCurrentOwner): void => {
    if (addCurrentOwnerRef.current !== owner) return;
    owner.retired = true;
    addCurrentOwnerRef.current = null;
    if (!mountedRef.current) return;
    setWorking(false);
    setFlattenedTarget((target) => target && !target.ref && target.owner === owner ? null : target);
  }, [setWorking]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const owner = addCurrentOwnerRef.current;
      if (owner) owner.retired = true;
      addCurrentOwnerRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const owner = addCurrentOwnerRef.current;
    if (!owner || isAddCurrentOwnerCurrent(owner)) return;
    owner.retired = true;
    if (owner.phase !== 'capturing') releaseAddCurrentOwner(owner);
  }, [activeDocument, activeDocument?.revision, projects, isAddCurrentOwnerCurrent, releaseAddCurrentOwner]);

  useEffect(() => {
    if (!hydrated) {
      void hydrateLibrary();
    }
  }, [hydrated, hydrateLibrary]);

  const hasAddableDocument = Boolean(actions && activeDocument);
  const canAddCurrent = hasAddableDocument && !working;
  // Linkage from the active document back to the project snapshot ref it was
  // opened from (recorded at open time in `handleOpenDocument`). Drives the
  // per-project "Save version" button, which is rendered only on the owning
  // project's row. Reading the module-scoped Map here is safe: every code path
  // that mutates it (open) also toggles `working`, forcing a re-render.
  const activeLink = useProjectDocumentLinkStore(() => activeDocument ? getProjectDocumentLink(activeDocument.id) : undefined);
  const activeLinkedProject = activeLink
    ? projects.find((project) => project.id === activeLink.projectId
      && project.documents.some((candidate) => candidate.id === activeLink.refId && candidate.source.kind !== 'placeholder'))
    : undefined;
  const activeSavedLook = useProjectSavedLookLabel(activeLinkedProject?.id ?? null);
  const unsavedInProject = Boolean(activeDocument)
    && !(activeTabId !== null && savedProjectTabIds.has(activeTabId))
    && documentTabHasUnsavedWork({ dirty: editorDirty, session: { document: activeDocument } }, allProjects);

  const focusAfterRemoval = useRef<string | null>(null);
  const removeTargetProjectId = useRef<string | null>(null);
  const confirmDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    // Re-checked here: the dialog may have opened before an export, open or
    // version save started, and deleting would pull the project out from under it.
    if (documentWorkBusy()) throw new ConfirmDialogRefusal(PROJECT_CHANGE_STILL_FINISHING);
    focusAfterRemoval.current = neighbourId(projects, deleteTarget.id);
    await deleteProject(deleteTarget.id);
    setDeleteTarget(null);
  };
  // Returning closes the confirmation, which reads as removed: refuse by throwing, and wait for the write, so focus
  // returns once the row has gone and is never handed to a button about to unmount.
  const confirmRemoveDocument = async () => {
    if (!removeTarget) return;
    if (documentWorkBusy()) throw new ConfirmDialogRefusal(PROJECT_CHANGE_STILL_FINISHING);
    removeTargetProjectId.current = removeTarget.project.id;
    focusAfterRemoval.current = neighbourId(
      projects.find(candidate => candidate.id === removeTarget.project.id)?.documents ?? [], removeTarget.ref.id);
    await removeDocumentFromProject(removeTarget.project.id, removeTarget.ref.id);
  };

  // Reconstruct a document ref into a downloadable File. Snapshot-backed refs
  // rebuild their composite from the durable tile database; linked refs
  // (browser file handles and desktop folder-grant files) read the original
  // file losslessly through `readLinkedFile`.
  const resolveDocumentFile = async (ref: LibraryDocumentRef): Promise<File | null> => {
    if (isAnyLinkedSource(ref.source)) {
      const read = await readLinkedFile(ref.source, { prompt: true });
      if (read.ok) return read.file;
      if (read.reason === 'missing' || read.reason === 'no-access') throw read.error;
      throw new Error(LINKED_FILE_PERMISSION_DENIED_ERROR);
    }

    return projectDocumentToFile(ref);
  };

  const saveCurrentSnapshot = async (owner: AddCurrentOwner, fidelity: 'editable' | 'flattened'): Promise<void> => {
    if (!workingRef.current || !isAddCurrentOwnerCurrent(owner)) {
      releaseAddCurrentOwner(owner);
      return;
    }

    try {
      const ref = await addCurrentDocument({ projectId: owner.project.id, document: owner.document, actions: owner.actions, addDocumentToProject, fidelity });
      if (isAddCurrentOwnerCurrent(owner)) owner.actions.showToast(`Added “${ref.title}” to ${owner.project.name}.`, 'success');
    } catch {
      if (isAddCurrentOwnerCurrent(owner)) owner.actions.showToast(PROJECT_DETAIL_COPY.addDocumentFailed, 'error');
    } finally {
      releaseAddCurrentOwner(owner);
    }
  };

  const handleAddCurrent = async (project: LibraryProject): Promise<void> => {
    if (!actions || !activeDocument || documentWorkBusy()) return;
    const owner: AddCurrentOwner = {
      project, document: activeDocument, revision: activeDocument.revision, actions,
      phase: 'assessing', retired: false,
    };
    addCurrentOwnerRef.current = owner;
    setWorking(true);
    try {
      if (!isAddCurrentOwnerCurrent(owner)) return;
      const choice = editableSnapshotDecision(await assessProjectSnapshotCapacity(owner.document, 'editable'));
      if (!isAddCurrentOwnerCurrent(owner)) return;
      if (choice.kind === 'capture-editable') {
        owner.phase = 'capturing';
        await saveCurrentSnapshot(owner, 'editable');
      } else if (choice.kind === 'confirm-flattened') {
        owner.phase = 'confirming';
        setFlattenedTarget({ project, owner, documentId: owner.document.id, revision: owner.revision });
      } else {
        owner.actions.showToast(choice.message, 'error');
      }
    } catch {
      if (isAddCurrentOwnerCurrent(owner)) owner.actions.showToast(PROJECT_DETAIL_COPY.addDocumentFailed, 'error');
    } finally {
      if (owner.phase !== 'confirming') releaseAddCurrentOwner(owner);
    }
  };

  const handleOpenDocument = async (project: LibraryProject, ref: LibraryDocumentRef): Promise<void> => {
    if (!actions || documentWorkBusy()) {
      return;
    }

    if (ref.source.kind === 'placeholder') {
      actions.showToast('This document is on another device. Download its cloud backup first.', 'refused');
      return;
    }

    setWorking(true);
    // Only a failure of the linked read itself is explained as a missing file or refused access.
    const linkedRead: { failure?: { readonly error: unknown; readonly kind: LibraryDocumentRef['source']['kind'] } } = {};

    try {
      const { tabs, activeTabId } = useDocumentTabsStore.getState();
      const session = projectEditorSession(project.id, ref.id, tabs, activeTabId, useEditorStore.getState().document);
      if (session) {
        if (session.tabId !== activeTabId) await actions.switchDocumentTab(session.tabId);
        return;
      }
      if (!actions.canAddDocumentTab) {
        actions.showToast(documentTabLimitMessage(), 'refused');
        return;
      }
      const guarded = await openProjectPhotoWithGuard({
        project,
        ref,
        closeTab: actions.closeDocumentTab,
        openRef: async activeRef => {
          if (activeRef.source.kind === 'snapshot') {
            const result = await actions.openLibrarySnapshotInTab(activeRef.source.tileDocumentId, activeRef.title);
            if (!result.opened) {
              return {
                opened: false,
                reason: result.reason,
                failureReported: Object.hasOwn(result, 'failureReported') && result.failureReported === true,
              };
            }
            return { opened: true };
          }
          if (!isAnyLinkedSource(activeRef.source)) {
            return { opened: false, reason: PROJECT_DETAIL_COPY.openReplacedWhileOpening };
          }
          let file: File | null;
          try {
            file = await resolveDocumentFile(activeRef);
          } catch (error) {
            linkedRead.failure = { error, kind: activeRef.source.kind };
            throw error;
          }
          if (!file) {
            return { opened: false, reason: PROJECT_DETAIL_COPY.openPixelsUnavailable };
          }
          const opened = await actions.openFileByMode(file, 'open', {}, linkedFileHandle(activeRef.source));
          return opened.opened ? { opened: true } : { opened: false };
        },
        onConfirmedOpen: (confirmedRef, projectCreatedAt) => {
          // Record the in-memory linkage so "Save version" can archive THIS ref's
          // head instead of minting a sibling. Linked files retain their original handle.
          const openedId = useEditorStore.getState().document?.id;
          if (openedId) {
            rememberProjectDocumentLink(openedId, projectDocumentLink(project.id, confirmedRef,
              useEditorStore.getState().document?.revision, projectCreatedAt));
          }
        },
      });
      if (!guarded.opened) {
        if (guarded.reason && guarded.failureReported !== true) {
          actions.showToast(guarded.reason, 'error');
        }
        return;
      }
      // Best-effort open-tracking analytics (never blocks or fails the open).
      void touchProjectOpened(project.id, guarded.ref.id);
    } catch (error) {
      const failure = linkedRead.failure?.error === error ? linkedRead.failure : null;
      const message = (failure ? linkedReadFailureMessage(error, failure.kind, PROJECT_DETAIL_COPY.openLinkedPanelPermissionDenied) : null)
        ?? PROJECT_DETAIL_COPY.openDocumentFailed;
      actions.showToast(message, 'error');
    } finally {
      setWorking(false);
    }
  };

  const handleExportAll = async (project: LibraryProject): Promise<void> => {
    if (!actions || documentWorkBusy() || project.documents.length === 0) {
      return;
    }

    const request = {};
    batchExportOwnerRef.current = request;
    setWorking(true);
    try {
      const result = await batchExport.run(project, PROJECT_BATCH_EXPORT_COPY.all, project.documents, {
        resolveFile: resolveDocumentFile,
        download: (file, fileName) => downloadBlob(file, fileName),
      }, { current: () => mountedRef.current && batchExportOwnerRef.current === request });
      if (result?.termination === 'completed' && result.current()) {
        actions.showToast(summarizeProjectExport(result.summary), projectExportTone(result.summary));
      }
    } finally {
      if (batchExportOwnerRef.current === request) {
        batchExportOwnerRef.current = null;
        if (mountedRef.current) setWorking(false);
      }
    }
  };

  // The row's secondary actions. Each keeps the accessible name its icon button had; a
  // refused one is a disabled item whose reason the kit appends to its name. Items that
  // open a dialog remember the "…" trigger as the opener, so focus returns to it.
  const overflowTrigger = (projectId: string): HTMLButtonElement | null =>
    window.document.querySelector<HTMLButtonElement>('[data-project-overflow="' + projectId + '"]');
  const overflowItems = (project: LibraryProject, linkedRef: LibraryDocumentRef | undefined, stale: boolean): DropdownItem[] => {
    const empty = project.documents.length === 0;
    const items: DropdownItem[] = [{
      label: 'Add current document to ' + project.name,
      disabled: !canAddCurrent,
      disabledReason: canAddCurrent ? undefined : (working ? PROJECT_BUSY_REFUSAL : PROJECT_NO_ACTIVE_DOCUMENT_REFUSAL),
      onSelect: () => { if (!working) void handleAddCurrent(project); },
    }];
    if (linkedRef) {
      items.push({
        label: 'Save a new version of ' + linkedRef.title,
        disabled: stale || working,
        disabledReason: working ? PROJECT_BUSY_REFUSAL : undefined,
        managesFocusOnClose: true,
        onSelect: () => {
          const opener = overflowTrigger(project.id);
          rememberDialogOpener(opener);
          if (!working && opener) versionSave.begin(project, linkedRef, opener);
        },
      });
      if (activeLinkedProject?.id === project.id && activeSavedLook) {
        const disabledReason = working
          ? PROJECT_BUSY_REFUSAL
          : stale
            ? PROJECT_LINKED_COPY.stalePhoto
            : unsavedInProject
              ? APPLY_PROJECT_LOOK_UNSAVED
              : undefined;
        items.push({
          label: APPLY_PROJECT_LOOK_LABEL,
          disabled: working || stale || unsavedInProject,
          disabledReason,
          managesFocusOnClose: true,
          onSelect: () => {
            if (working || stale || unsavedInProject) return;
            const target = {
              section: 'projects' as const,
              projectId: project.id,
              onApplied: () => requestProjectMethods(project.id, { targetPhotoIds: [linkedRef.id] }),
            };
            if (actions?.leaveEditorForProjectHub) void actions.leaveEditorForProjectHub(target);
            else openProjectHub(target);
          },
        });
      }
    }
    items.push({
      label: PROJECT_BATCH_EXPORT_COPY.label(project.name),
      disabled: working || empty,
      disabledReason: working ? PROJECT_BUSY_REFUSAL : (empty ? PROJECT_NO_DOCUMENTS_REFUSAL : undefined),
      onSelect: () => { if (!working) void handleExportAll(project); },
    }, { label: '-' }, {
      label: 'Rename project ' + project.name,
      disabled: rename.busy,
      managesFocusOnClose: true,
      onSelect: () => { rememberDialogOpener(overflowTrigger(project.id)); rename.begin(project.id, project.name); },
    }, {
      label: 'Delete project ' + project.name,
      disabled: working,
      disabledReason: working ? PROJECT_BUSY_REFUSAL : undefined,
      managesFocusOnClose: true,
      onSelect: () => { rememberDialogOpener(overflowTrigger(project.id)); if (!documentWorkBusy()) setDeleteTarget(project); },
    });
    return items;
  };

  return (
    <div className="flex min-h-0 flex-col gap-3 p-3" data-project-panel="true" id="project-panel" ref={batchExport.hostRef}>
      <ProjectDeletionNotice />
      <div className="flex items-center justify-between gap-2">
        <h2 className={DIALOG_SECTION_LABEL_CLASS}>Projects</h2>
        <Tooltip content="Create a new project" side="left">
          <button
            aria-busy={creation.pending}
            className="btn btn-quiet focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11"
            data-project-create="true"
            aria-disabled={creation.busy || undefined}
            onClick={event => { if (!creation.busy) creation.begin(event.currentTarget); }}
            type="button"
          >
            <FolderPlus aria-hidden="true" className="h-3.5 w-3.5" />
            <SteadyLabel busy={creation.pending} rest={PROJECT_CREATE_COPY.title} working={PROJECT_CREATE_COPY.creating} />
          </button>
        </Tooltip>
      </div>
      <DialogDetails summary="How local projects are stored">
        <p className="px-1 text-[11px] leading-4 text-secondary">{LIBRARY_STORAGE_COPY.bestEffort}</p>
      </DialogDetails>

      <ProjectBatchExportStatus view={batchExport.view} onStop={batchExport.stop} onDismiss={batchExport.dismiss} />
      <ProjectCleanupNotice />
      <ProjectVersionSaveNotice view={versionSave.view} resultRef={versionSave.resultRef} onRetry={versionSave.retry} onDismiss={versionSave.dismiss} onViewVersions={versionSave.viewVersions} />

      {!hydrated && projects.length === 0 ? <WaitRows local className="" name="projects" rowClassName="h-10" /> : projects.length === 0 ? (
        <div data-project-empty="true">
          <DialogEmptyState
            spot="projectFolder"
            spotSize={72}
            message="No projects yet. Create one to group related documents."
          />
        </div>
      ) : (
        <ul className="space-y-2" data-project-list="true">
          {projects.map((project) => {
            // The associated item in this project enables Save Version for the active document.
            const linkedRef =
              activeLink && activeLink.projectId === project.id
                ? project.documents.find(
                    (candidate) => candidate.id === activeLink.refId && candidate.source.kind !== 'placeholder',
                  )
                : undefined;
            const stale = !!linkedRef && projectPhotoIsStale(activeDocument, project, linkedRef);

            return (
            <li
              className="rounded-floating bg-control-fill"
              data-project-row={project.id}
              key={project.id}
            >
              <div className="flex flex-col gap-1 border-b border-hairline px-2.5 py-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    {project.colorTag ? (
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-full"
                        data-project-color-dot={project.id}
                        style={{ backgroundColor: PROJECT_COLOR_HEX[project.colorTag] }}
                      />
                    ) : null}
                    <span className="truncate text-[13px] font-medium text-primary" data-project-name="true">
                      {project.name}
                    </span>
                    {project.notes && project.notes.trim().length > 0 ? (
                      <Tooltip content={notesPreview(project.notes)} side="top">
                        <span
                          aria-label={'Notes: ' + notesPreview(project.notes)}
                          className="inline-flex shrink-0 text-muted"
                          data-project-notes-indicator={project.id}
                          role="img"
                        >
                          <StickyNote aria-hidden="true" className="h-3 w-3" />
                        </span>
                      </Tooltip>
                    ) : null}
                  </div>
                </div>
                <div className="flex items-center gap-0.5">
                  <span className="numeric mr-auto whitespace-nowrap text-[11px] tabular-nums text-muted">
                    {countNoun(project.documents.length, 'document')}
                  </span>
                <Tooltip content="Open in the Projects browser" side="left">
                  <button
                    aria-label={'Open ' + project.name + ' in the Projects browser'}
                    className="btn btn-ghost focus-ring mo-press inline-flex h-7 w-7 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                    data-project-open-browser={project.id}
                    onClick={() => {
                      const target = { section: 'projects' as const, projectId: project.id };
                      if (actions?.leaveEditorForProjectHub) void actions.leaveEditorForProjectHub(target);
                      else openProjectHub(target);
                    }}
                    type="button"
                  >
                    <FolderKanban aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
                <Dropdown
                  align="end"
                  items={overflowItems(project, linkedRef, stale)}
                  trigger={
                    <IconButton data-project-overflow={project.id} label={'More actions for ' + project.name} size="sm">
                      <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
                    </IconButton>
                  }
                  triggerTooltip="More actions"
                  triggerTooltipSide="left"
                />
                </div>
              </div>
              {stale ? <div className="px-2.5"><ProjectPhotoConflictLink /></div> : null}

              {project.documents.length === 0 ? (
                <div data-project-documents-empty={project.id}>
                  <DialogEmptyState
                    spot="photoDrop"
                    spotSize={72}
                    message="No documents yet. Open a document, then use “Add current document”."
                  />
                </div>
              ) : (
                <ul className="space-y-1 p-1.5" data-project-document-list={project.id}>
                  {project.documents.map((ref) => {
                    const isPlaceholder = ref.source.kind === 'placeholder';

                    return (
                    <li
                      className="flex items-center gap-2 rounded px-1.5 py-1 transition-colors duration-150 ease-pro hover:bg-hover"
                      data-project-document-row={ref.id}
                      key={ref.id}
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded bg-inset">
                        <LibraryThumbnailImage
                          className="h-full w-full object-cover"
                          data-project-document-thumbnail={ref.id}
                          fallback={<span className="grid h-full w-full place-items-center"><ImagePlus aria-hidden="true" className="h-3.5 w-3.5 text-muted" /></span>}
                          value={ref.thumbnail}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12px] font-medium text-primary" data-project-document-title={ref.id}>
                          {ref.title}
                        </div>
                        <div className="numeric flex items-center gap-1.5 text-[11px] tabular-nums text-muted">
                          <span>
                            {ref.width.toString() + '×' + ref.height.toString()}
                            {ref.source.kind === 'handle' ? ' · linked file' : ''}
                          </span>
                          {isPlaceholder ? (
                            <span
                              className="inline-flex h-6 items-center rounded-full bg-elevated px-2.5 text-[12px] font-medium text-muted"
                              data-project-document-remote={ref.id}
                            >
                              On another device
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <Tooltip
                        content={isPlaceholder ? 'This document is on another device' : PROJECT_OPEN_SESSION_COPY.savedSourceTooltip}
                        side="left"
                      >
                        <button
                          aria-label={refusedProjectControlName('Open ' + ref.title, working ? PROJECT_BUSY_REFUSAL : (isPlaceholder ? PROJECT_PLACEHOLDER_REFUSAL : null))}
                          className="btn btn-ghost focus-ring mo-press inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                          data-project-document-open={ref.id}
                          aria-disabled={working || isPlaceholder || undefined}
                          onClick={() => { if (!working && !isPlaceholder) void handleOpenDocument(project, ref); }}
                          type="button"
                        >
                          <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                        </button>
                      </Tooltip>
                      <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Remove from project'} side="left">
                        <button
                          aria-label={refusedProjectControlName('Remove ' + ref.title + ' from ' + project.name, working ? PROJECT_BUSY_REFUSAL : null)}
                          className="btn btn-ghost focus-ring mo-press inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-danger-surface hover:text-danger"
                          data-project-document-remove={ref.id}
                          aria-disabled={working || undefined}
                          onClick={() => { if (!documentWorkBusy()) setRemoveTarget({ project, ref }); }}
                          type="button"
                        >
                          <X aria-hidden="true" className="h-3.5 w-3.5" />
                        </button>
                      </Tooltip>
                    </li>
                    );
                  })}
                </ul>
              )}
            </li>
            );
          })}
        </ul>
      )}

      {creation.view ? <ProjectCreateDialog nameId="project-panel-create-name" workflow={creation} /> : null}

      {rename.view ? <ProjectRenameDialog workflow={rename} /> : null}

      <ConfirmDialog
        body={deleteTarget ? projectDeleteConfirmationBody(deleteTarget) : ''}
        confirmLabel="Delete Project"
        facts={PROJECT_DELETE_FACTS(deleteTarget?.documents.length ?? 0)}
        icon={Trash2}
        subtitle={deleteTarget?.name}
        tone="danger"
        failureMessage={PROJECT_CLEANUP_COPY.deleteFailed}
        onConfirm={confirmDelete}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
          }
        }}
        open={deleteTarget !== null}
        returnFocusFallback={() => panelControl('project-overflow', focusAfterRemoval.current)}
        title="Delete Project"
      />
      <ProjectSnapshotFallbackDialog
        onConfirm={() => {
          const target = flattenedTarget;
          if (!target) return;
          if (!target.ref) {
            const owner = target.owner;
            if (owner.phase !== 'confirming' || !isAddCurrentOwnerCurrent(owner)) {
              if (owner.phase === 'confirming') releaseAddCurrentOwner(owner);
              return;
            }
            owner.phase = 'capturing';
            setFlattenedTarget((current) => current === target ? null : current);
            void saveCurrentSnapshot(owner, 'flattened');
            return;
          }
        }}
        onOpenChange={(open) => {
          if (open) return;
          if (flattenedTarget && !flattenedTarget.ref) {
            if (flattenedTarget.owner.phase === 'confirming') releaseAddCurrentOwner(flattenedTarget.owner);
          } else {
            setFlattenedTarget((current) => current === flattenedTarget ? null : current);
          }
        }}
        open={flattenedTarget !== null}
      />

      <ProjectSnapshotFallbackDialog
        open={versionSave.view?.phase === 'confirming'}
        onConfirm={() => { if (versionSave.view) versionSave.confirm(versionSave.view); }}
        onOpenChange={open => { if (!open && versionSave.view?.phase === 'confirming') versionSave.dismiss(versionSave.view); }}
      />

      <ProjectVersionEvictionDialog
        open={versionSave.view?.phase === 'confirming-eviction'}
        evicting={versionSave.view?.evictingVersion ?? null}
        onCancel={() => { if (versionSave.view) versionSave.dismiss(versionSave.view); }}
        onKeepForeverAndSave={() => { if (versionSave.view) versionSave.keepForeverAndSave(versionSave.view); }}
        onReplaceOldestAndSave={() => { if (versionSave.view) versionSave.replaceOldestAndSave(versionSave.view); }}
      />

      <ConfirmDialog
        body={removeRef && removeProject ? PROJECT_DOCUMENT_SELECTION_COPY.removeOneBody(removeRef, removeProject) : ''}
        confirmLabel={PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle}
        tone="danger"
        failureMessage={PROJECT_DETAIL_COPY.removeDocumentFailed}
        onConfirm={confirmRemoveDocument}
        onOpenChange={(open) => {
          if (!open) {
            setRemoveTarget(null);
          }
        }}
        open={removeTarget !== null}
        returnFocusFallback={() => (focusAfterRemoval.current ? panelControl('project-document-remove', focusAfterRemoval.current) : null)
          ?? panelControl('project-overflow', removeTargetProjectId.current)}
        title={PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle}
      />
    </div>
  );
}
