import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PROJECT_BUSY_REFUSAL, PROJECT_NO_ACTIVE_DOCUMENT_REFUSAL, PROJECT_NO_DOCUMENTS_REFUSAL, PROJECT_PLACEHOLDER_REFUSAL, refusedProjectControlName } from '@/ui/projects/refusedProjectControlCopy';

import { Download, ExternalLink, FolderKanban, FolderPlus, History, ImagePlus, Pencil, StickyNote, Trash2, X } from 'lucide-react';

import { openProjectHub } from '@/lib/shell/projectHub';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_COLOR_HEX } from '@/ui/projects/projectColor';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';
import { projectDeleteConfirmationBody } from '@/ui/projects/projectDeleteCopy';
import { ConfirmDialog, Dialog, DialogButtons, Tooltip } from '@/ui/primitives';
import { downloadBlob } from '@/lib/export/encode';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { assessProjectSnapshotCapacity, projectDocumentToFile } from '@/lib/library/projectDocuments';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
// The dock caption is an 11px line with no room for a persistence control, and a
// sentence that flips under the reader as an async promise resolves is worse than
// one that is true in the default case and merely conservative in the rare
// persisted one. So this surface states the best-effort sentence unconditionally;
// the Projects toolbar is where the state is read and the request is offered.
import { LIBRARY_STORAGE_COPY } from '@/lib/library/storageUsage';
import { projectExportTone,
  runProjectExport,
  summarizeProjectExport,
} from '@/lib/library/batchExport';
import {
  getProjectDocumentLink,
  rememberProjectDocumentLink,
} from '@/ui/projects/projectDocumentLinkage';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Document as EditorDocument } from '@/model/Document';
import type { LibrarySnapshotCaptureRequest } from '@/ui/canvas/CanvasActionsContext';
import { addCurrentDocument } from '@/ui/projects/addCurrentDocument';
import { ProjectCleanupNotice } from '@/ui/projects/ProjectCleanupNotice';
import { ProjectSnapshotFallbackDialog } from '@/ui/projects/ProjectSnapshotFallbackDialog';
import { editableSnapshotDecision, pendingSnapshotMatches } from '@/ui/projects/projectSnapshotModel';
import { countNoun } from '@/lib/shell/copyFormat';

/** Notes preview shown in the row tooltip — first ~100 chars, whitespace-collapsed. */
function notesPreview(notes: string): string {
  const collapsed = notes.replace(/\s+/g, ' ').trim();
  return collapsed.length > 100 ? collapsed.slice(0, 100) + '…' : collapsed;
}

/**
 * Shown when the canvas moved on during a version save. Both save paths below
 * await twice (the capacity assessment, then the GPU readback + durable write)
 * and neither await blocks the editor, so a save that started on revision N can
 * land while the document sits at N+1.
 */
const VERSION_SOURCE_MOVED_COPY =
  'The document changed while the version was being saved. Save it again to capture the latest revision.';

/**
 * Fences a durable Library capture to one exact document object and revision,
 * exactly as {@link addCurrentDocument} does. Passing a bare document id
 * instead lets Canvas capture whatever the document has *become*, which is how
 * freshly-captured pixels end up filed under stale metadata.
 */
function librarySnapshotRequestFor(document: EditorDocument): LibrarySnapshotCaptureRequest {
  return { documentId: document.id, expectedDocument: document, expectedRevision: document.revision };
}

/**
 * The metadata persisted onto a {@link LibraryDocumentRef} must describe the
 * document whose pixels were actually captured — `planProjectDocumentVersionV1`
 * writes these straight onto the durable ref, and `revisionAtAdd` later feeds
 * the capacity-safe push's optimistic-concurrency check.
 */
function versionMetadataFor(document: EditorDocument): {
  title: string;
  width: number;
  height: number;
  layerCount: number;
  revision: number;
} {
  return {
    title: document.name.trim() || 'Untitled',
    width: document.width,
    height: document.height,
    layerCount: document.layers.length,
    revision: document.revision,
  };
}

/**
 * Refuses rather than writes when the live document is no longer the one that
 * was captured. Editor commands replace the `Document` value instead of
 * mutating it in place, so object identity is the whole check — the same
 * primary clause `librarySnapshotIdentityMatches` uses at the Canvas boundary.
 */
function assertVersionSourceStillLive(captured: EditorDocument): void {
  if (useEditorStore.getState().document !== captured) {
    throw new Error(VERSION_SOURCE_MOVED_COPY);
  }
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
 * ("Export all documents"). It stays UI-only — the snapshot storage, tab
 * hydration, and batch-export plumbing all live in pure/browser lib modules and
 * the pre-existing {@link CanvasActions}. Lazy-loaded from
 * {@link import('@/ui/layout/PanelDock')} behind a fixed-size placeholder,
 * mirroring the AutomationPanel precedent.
 */
export function ProjectPanel() {
  const hydrated = useLibraryStore((state) => state.hydrated);
  const projects = useLibraryStore((state) => state.projects);
  const hydrateLibrary = useLibraryStore((state) => state.hydrateLibrary);
  const createProject = useLibraryStore((state) => state.createProject);
  const renameProject = useLibraryStore((state) => state.renameProject);
  const deleteProject = useLibraryStore((state) => state.deleteProject);
  const addDocumentToProject = useLibraryStore((state) => state.addDocumentToProject);
  const removeDocumentFromProject = useLibraryStore((state) => state.removeDocumentFromProject);
  const pushDocumentVersion = useLibraryStore((state) => state.pushDocumentVersion);
  const touchProjectOpened = useLibraryStore((state) => state.touchProjectOpened);

  const actions = useCanvasActions();
  const activeDocument = useEditorStore((state) => state.document);

  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [renameTarget, setRenameTarget] = useState<LibraryProject | null>(null);
  const [renameName, setRenameName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<LibraryProject | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{ project: LibraryProject; ref: LibraryDocumentRef } | null>(null);
  // A single in-flight flag: snapshotting, reopening, and batch export all read
  // the compositor / IndexedDB and should not overlap. It disables every
  // document action button while any one of them runs.
  const [working, setWorkingState] = useState(false);
  const workingRef = useRef(false);
  const addCurrentOwnerRef = useRef<AddCurrentOwner | null>(null);
  const mountedRef = useRef(false);
  const [flattenedTarget, setFlattenedTarget] = useState<{
    project: LibraryProject;
    ref: LibraryDocumentRef;
    documentId: string;
    revision: number;
  } | {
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

  const trimmedCreateName = createName.trim();
  const trimmedRenameName = renameName.trim();
  const canCreate = trimmedCreateName.length > 0;
  const canRename = trimmedRenameName.length > 0 && trimmedRenameName !== renameTarget?.name;
  const canAddCurrent = Boolean(actions && activeDocument) && !working;
  // Linkage from the active document back to the project snapshot ref it was
  // opened from (recorded at open time in `handleOpenDocument`). Drives the
  // per-project "Save version" button, which is rendered only on the owning
  // project's row. Reading the module-scoped Map here is safe: every code path
  // that mutates it (open) also toggles `working`, forcing a re-render.
  const activeLink = activeDocument ? getProjectDocumentLink(activeDocument.id) : undefined;

  const openCreate = () => {
    setCreateName('');
    setCreateOpen(true);
  };
  const submitCreate = () => {
    if (!canCreate) {
      return;
    }
    void createProject(trimmedCreateName).catch((error: unknown) => {
      actions?.showToast(error instanceof Error ? error.message : 'Could not create the project.', 'error');
    });
    setCreateOpen(false);
  };
  const openRename = (project: LibraryProject) => {
    setRenameTarget(project);
    setRenameName(project.name);
  };
  const submitRename = () => {
    if (!renameTarget || !canRename) {
      return;
    }
    void renameProject(renameTarget.id, trimmedRenameName).catch((error: unknown) => {
      actions?.showToast(error instanceof Error ? error.message : 'Could not rename the project.', 'error');
    });
    setRenameTarget(null);
  };
  const confirmDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    await deleteProject(deleteTarget.id);
    setDeleteTarget(null);
  };
  const confirmRemoveDocument = () => {
    if (!removeTarget || workingRef.current) {
      return;
    }
    void removeDocumentFromProject(removeTarget.project.id, removeTarget.ref.id).catch((error: unknown) => {
      actions?.showToast(error instanceof Error ? error.message : 'Could not remove the document from the project.', 'error');
    });
    setRemoveTarget(null);
  };

  // Reconstruct a document ref into a downloadable File. Snapshot-backed refs
  // rebuild their composite from the durable tile database; handle-backed refs
  // re-request read permission then read the original file losslessly.
  const resolveDocumentFile = async (ref: LibraryDocumentRef): Promise<File | null> => {
    if (ref.source.kind === 'handle') {
      const granted = await ensureReadPermission(ref.source.handle);

      if (!granted) {
        throw new Error('Permission to read the file was denied.');
      }

      return ref.source.handle.getFile();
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
    } catch (error) {
      if (isAddCurrentOwnerCurrent(owner)) owner.actions.showToast(error instanceof Error ? error.message : 'Could not add the document.', 'error');
    } finally {
      releaseAddCurrentOwner(owner);
    }
  };

  const handleAddCurrent = async (project: LibraryProject): Promise<void> => {
    if (!actions || !activeDocument || workingRef.current) return;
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
    } catch (error) {
      if (isAddCurrentOwnerCurrent(owner)) owner.actions.showToast(error instanceof Error ? error.message : 'Could not add the document.', 'error');
    } finally {
      if (owner.phase !== 'confirming') releaseAddCurrentOwner(owner);
    }
  };

  // Save the active document as a new version of the snapshot ref it was opened
  // from. Canvas captures direct GPU resources; the store then archives the
  // outgoing head into `versions[]`, refreshes metadata, and prunes at the cap.
  const handleSaveVersion = async (project: LibraryProject, ref: LibraryDocumentRef): Promise<void> => {
    if (!actions || !activeDocument || workingRef.current || ref.source.kind !== 'snapshot') {
      return;
    }

    setWorking(true);
    // One immutable document value owns this whole save. Everything below —
    // the capacity assessment, the capture fence, and the persisted metadata —
    // must describe THIS revision or refuse.
    const captured = activeDocument;

    try {
      const decision = editableSnapshotDecision(await assessProjectSnapshotCapacity(captured, 'editable'));
      if (decision.kind === 'confirm-flattened') {
        setFlattenedTarget({ project, ref, documentId: captured.id, revision: captured.revision });
        return;
      }
      if (decision.kind === 'blocked') {
        actions.showToast(decision.message, 'error');
        return;
      }
      const saved = await actions.captureLibrarySnapshot('editable', librarySnapshotRequestFor(captured));
      assertVersionSourceStillLive(captured);
      await pushDocumentVersion(project.id, ref.id, { ...saved, ...versionMetadataFor(captured) });

      // Report how many versions survived pruning at the cap of 5.
      const kept =
        useLibraryStore
          .getState()
          .projects.find((candidate) => candidate.id === project.id)
          ?.documents.find((candidate) => candidate.id === ref.id)?.versions?.length ?? 0;
      const suffix = kept === 1 ? '1 kept' : kept.toString() + ' kept';
      actions.showToast('Version saved · ' + suffix, 'success');
    } catch (error) {
      actions.showToast(error instanceof Error ? error.message : 'Could not save the version.', 'error');
    } finally {
      setWorking(false);
    }
  };

  const handleOpenDocument = async (project: LibraryProject, ref: LibraryDocumentRef): Promise<void> => {
    if (!actions || workingRef.current) {
      return;
    }

    if (ref.source.kind === 'placeholder') {
      actions.showToast('This document is on another device. Download its cloud backup first.', 'error');
      return;
    }

    if (!actions.canAddDocumentTab) {
      actions.showToast('Document tab limit reached — close a tab before opening another.', 'error');
      return;
    }

    setWorking(true);

    try {
      if (ref.source.kind === 'snapshot') {
        const result = await actions.openLibrarySnapshotInTab(ref.source.tileDocumentId, ref.title);
        if (!result.opened) {
          if (!Object.hasOwn(result, 'failureReported') || result.failureReported !== true) {
            actions.showToast(result.reason, 'error');
          }
          return;
        }
      } else {
        const file = await resolveDocumentFile(ref);

        if (!file) {
          actions.showToast('This document’s pixels are no longer available.', 'error');
          return;
        }

        const opened = await actions.openFileByMode(file, 'open');
        if (!opened.opened) {
          return;
        }
      }
      // Record the in-memory linkage so "Save version" can archive THIS ref's
      // head instead of minting a sibling. Only snapshot refs can hold versions,
      // so handle/placeholder opens deliberately record nothing (button hidden).
      if (ref.source.kind === 'snapshot') {
        const openedId = useEditorStore.getState().document?.id;
        if (openedId) {
          rememberProjectDocumentLink(openedId, { projectId: project.id, refId: ref.id });
        }
      }
      // Best-effort open-tracking analytics (never blocks or fails the open).
      void touchProjectOpened(project.id, ref.id);
    } catch (error) {
      actions.showToast(error instanceof Error ? error.message : 'Could not open the document.', 'error');
    } finally {
      setWorking(false);
    }
  };

  const handleExportAll = async (project: LibraryProject): Promise<void> => {
    if (!actions || workingRef.current || project.documents.length === 0) {
      return;
    }

    setWorking(true);

    try {
      const summary = await runProjectExport(project.documents, {
        resolveFile: resolveDocumentFile,
        download: (file, fileName) => {
          downloadBlob(file, fileName);
        },
      });
      actions.showToast(summarizeProjectExport(summary), projectExportTone(summary));
    } catch (error) {
      actions.showToast(error instanceof Error ? error.message : 'Export failed.', 'error');
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-col gap-3 p-3" data-project-panel="true" id="project-panel">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] leading-4 text-secondary">
          {LIBRARY_STORAGE_COPY.bestEffort}
        </p>
        <Tooltip content="Create a new project" side="left">
          <button
            className="focus-ring inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white"
            data-project-create="true"
            onClick={openCreate}
            type="button"
          >
            <FolderPlus aria-hidden="true" className="h-3.5 w-3.5" />
            New Project
          </button>
        </Tooltip>
      </div>

      <ProjectCleanupNotice />

      {projects.length === 0 ? (
        <div
          className="rounded border border-dashed border-border bg-input px-3 py-6 text-center text-[12px] text-muted"
          data-project-empty="true"
        >
          {hydrated ? 'No projects yet. Create one to group related documents.' : 'Loading projects…'}
        </div>
      ) : (
        <ul className="space-y-2" data-project-list="true">
          {projects.map((project) => {
            // The snapshot ref (in THIS project) the active document was opened
            // from, if any — gates the per-project "Save version" button.
            const linkedRef =
              activeLink && activeLink.projectId === project.id
                ? project.documents.find(
                    (candidate) => candidate.id === activeLink.refId && candidate.source.kind === 'snapshot',
                  )
                : undefined;

            return (
            <li
              className="rounded border border-border bg-panel-raised"
              data-project-row={project.id}
              key={project.id}
            >
              <div className="flex items-center gap-2 border-b border-border px-2.5 py-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {project.colorTag ? (
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-full"
                        data-project-color-dot={project.id}
                        style={{ backgroundColor: PROJECT_COLOR_HEX[project.colorTag] }}
                      />
                    ) : null}
                    <span className="truncate text-[12px] font-medium text-primary" data-project-name="true">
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
                  <div className="numeric text-[10px] text-muted">
                    {countNoun(project.documents.length, 'document')}
                  </div>
                </div>
                <Tooltip content="Open in the Projects browser" side="left">
                  <button
                    aria-label={'Open ' + project.name + ' in the Projects browser'}
                    className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary"
                    data-project-open-browser={project.id}
                    onClick={() => openProjectHub({ section: 'projects', projectId: project.id })}
                    type="button"
                  >
                    <FolderKanban aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
                <Tooltip content={canAddCurrent ? 'Add the current document' : 'Open a document to add it'} side="left">
                  <button
                    aria-label={refusedProjectControlName('Add current document to ' + project.name, canAddCurrent ? null : (working ? PROJECT_BUSY_REFUSAL : PROJECT_NO_ACTIVE_DOCUMENT_REFUSAL))}
                    className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                    data-project-add-document={project.id}
                    disabled={!canAddCurrent}
                    onClick={() => void handleAddCurrent(project)}
                    type="button"
                  >
                    <ImagePlus aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
                {linkedRef ? (
                  <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Save the current document as a new version'} side="left">
                    <button
                      aria-label={refusedProjectControlName('Save a new version of ' + linkedRef.title, working ? PROJECT_BUSY_REFUSAL : null)}
                      className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                      data-project-save-version={project.id}
                      disabled={working}
                      onClick={() => void handleSaveVersion(project, linkedRef)}
                      type="button"
                    >
                      <History aria-hidden="true" className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                ) : null}
                <Tooltip content={working ? PROJECT_BUSY_REFUSAL : (project.documents.length === 0 ? PROJECT_NO_DOCUMENTS_REFUSAL : PROJECT_BATCH_EXPORT_COPY.tooltip)} side="left">
                  <button
                    aria-label={refusedProjectControlName(PROJECT_BATCH_EXPORT_COPY.label(project.name), working ? PROJECT_BUSY_REFUSAL : (project.documents.length === 0 ? PROJECT_NO_DOCUMENTS_REFUSAL : null))}
                    className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                    data-project-export-all={project.id}
                    disabled={working || project.documents.length === 0}
                    onClick={() => void handleExportAll(project)}
                    type="button"
                  >
                    <Download aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
                <Tooltip content={'Rename ' + project.name} side="left">
                  <button
                    aria-label={'Rename project ' + project.name}
                    className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary"
                    data-project-rename={project.id}
                    onClick={() => openRename(project)}
                    type="button"
                  >
                    <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
                <Tooltip content={'Delete ' + project.name} side="left">
                  <button
                    aria-label={'Delete project ' + project.name}
                    className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-danger hover:bg-danger-surface hover:text-danger"
                    data-project-delete={project.id}
                    onClick={() => setDeleteTarget(project)}
                    type="button"
                  >
                    <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
              </div>

              {project.documents.length === 0 ? (
                <div
                  className="px-2.5 py-3 text-center text-[11px] text-muted"
                  data-project-documents-empty={project.id}
                >
                  No documents yet. Open a document, then use “Add current document”.
                </div>
              ) : (
                <ul className="space-y-1 p-1.5" data-project-document-list={project.id}>
                  {project.documents.map((ref) => {
                    const isPlaceholder = ref.source.kind === 'placeholder';

                    return (
                    <li
                      className="flex items-center gap-2 rounded px-1.5 py-1 hover:bg-hover"
                      data-project-document-row={ref.id}
                      key={ref.id}
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-input">
                        {isBoundedLocalLibraryThumbnail(ref.thumbnail) ? (
                          <img
                            alt=""
                            className="h-full w-full object-cover"
                            data-project-document-thumbnail={ref.id}
                            src={ref.thumbnail}
                          />
                        ) : (
                          <ImagePlus aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[11px] font-medium text-primary" data-project-document-title={ref.id}>
                          {ref.title}
                        </div>
                        <div className="numeric flex items-center gap-1.5 text-[10px] text-muted">
                          <span>
                            {ref.width.toString() + '×' + ref.height.toString()}
                            {ref.source.kind === 'handle' ? ' · linked file' : ''}
                          </span>
                          {isPlaceholder ? (
                            <span
                              className="rounded bg-input px-1 py-px text-[9px] font-medium uppercase tracking-wide text-muted"
                              data-project-document-remote={ref.id}
                            >
                              On another device
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <Tooltip
                        content={isPlaceholder ? 'This document is on another device' : 'Open in a new tab'}
                        side="left"
                      >
                        <button
                          aria-label={refusedProjectControlName('Open ' + ref.title, working ? PROJECT_BUSY_REFUSAL : (isPlaceholder ? PROJECT_PLACEHOLDER_REFUSAL : null))}
                          className="focus-ring inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-panel-raised hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                          data-project-document-open={ref.id}
                          disabled={working || isPlaceholder}
                          onClick={() => void handleOpenDocument(project, ref)}
                          type="button"
                        >
                          <ExternalLink aria-hidden="true" className="h-3 w-3" />
                        </button>
                      </Tooltip>
                      <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Remove from project'} side="left">
                        <button
                          aria-label={refusedProjectControlName('Remove ' + ref.title + ' from ' + project.name, working ? PROJECT_BUSY_REFUSAL : null)}
                          className="focus-ring inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-danger hover:bg-danger-surface hover:text-danger disabled:cursor-not-allowed disabled:opacity-40"
                          data-project-document-remove={ref.id}
                          disabled={working}
                          onClick={() => { if (!workingRef.current) setRemoveTarget({ project, ref }); }}
                          type="button"
                        >
                          <X aria-hidden="true" className="h-3 w-3" />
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

      <Dialog onOpenChange={setCreateOpen} open={createOpen} title="New Project">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submitCreate();
          }}
        >
          <div className="grid grid-cols-[72px_1fr] items-center gap-2">
            <label className="text-[11px] text-muted" htmlFor="project-panel-create-name">Name</label>
            <input
              autoFocus
              className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
              data-project-create-name="true"
              id="project-panel-create-name"
              onChange={(event) => setCreateName(event.currentTarget.value)}
              placeholder="Untitled project"
              value={createName}
            />
          </div>
          <DialogButtons actionLabel="Create" disabled={!canCreate} onCancel={() => setCreateOpen(false)} />
        </form>
      </Dialog>

      <Dialog
        onOpenChange={(open) => {
          if (!open) {
            setRenameTarget(null);
          }
        }}
        open={renameTarget !== null}
        title="Rename Project"
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submitRename();
          }}
        >
          <div className="grid grid-cols-[72px_1fr] items-center gap-2">
            <label className="text-[11px] text-muted" htmlFor="project-panel-rename-name">Name</label>
            <input
              autoFocus
              className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
              data-project-rename-name="true"
              id="project-panel-rename-name"
              onChange={(event) => setRenameName(event.currentTarget.value)}
              value={renameName}
            />
          </div>
          <DialogButtons actionLabel="Rename" disabled={!canRename} onCancel={() => setRenameTarget(null)} />
        </form>
      </Dialog>

      <ConfirmDialog
        body={deleteTarget ? projectDeleteConfirmationBody(deleteTarget) : ''}
        confirmLabel="Delete Project"
        onConfirm={confirmDelete}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
          }
        }}
        open={deleteTarget !== null}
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
          if (workingRef.current) return;
          setFlattenedTarget((current) => current === target ? null : current);
          if (!pendingSnapshotMatches(target, activeDocument)) {
            actions?.showToast('The active document changed before the flattened snapshot was confirmed. Review the document and try again.', 'error');
            return;
          }
          const versionRef = target.ref;
          if (!actions || !activeDocument) return;
          // `pendingSnapshotMatches` only proves the document is unchanged at
          // the moment of confirmation; the capture and the durable write both
          // still await afterwards, so this save is fenced the same way.
          const captured = activeDocument;
          void (async () => {
            setWorking(true);
            try {
              const saved = await actions.captureLibrarySnapshot('flattened', librarySnapshotRequestFor(captured));
              assertVersionSourceStillLive(captured);
              await pushDocumentVersion(target.project.id, versionRef.id, { ...saved, ...versionMetadataFor(captured) });
              actions.showToast('Flattened version saved.', 'success');
            } catch (error) {
              actions.showToast(error instanceof Error ? error.message : 'Could not save the version.', 'error');
            } finally {
              setWorking(false);
            }
          })();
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

      <ConfirmDialog
        body={removeTarget
          ? 'Remove “' + removeTarget.ref.title + '” from ' + removeTarget.project.name
            + '? '
            + (removeTarget.ref.source.kind === 'handle'
              ? 'The linked file stays on your device.'
              : 'Its stored snapshot will be deleted.')
          : ''}
        confirmLabel="Remove Document"
        onConfirm={confirmRemoveDocument}
        onOpenChange={(open) => {
          if (!open) {
            setRemoveTarget(null);
          }
        }}
        open={removeTarget !== null}
        title="Remove Document"
      />
    </div>
  );
}
