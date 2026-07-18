import { useEffect, useState } from 'react';

import { Download, ExternalLink, FolderKanban, FolderPlus, History, ImagePlus, Pencil, StickyNote, Trash2, X } from 'lucide-react';

import { openProjectHub } from '@/lib/projectHub';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_COLOR_HEX } from '@/ui/projects/projectColor';
import { ConfirmDialog, Dialog, DialogButtons, Tooltip } from '@/ui/primitives';
import { downloadBlob, type PixelBuffer } from '@/lib/export/encode';
import { ensureReadPermission } from '@/lib/fsAccess';
import { MAX_LIBRARY_THUMBNAIL_BYTES } from '@/lib/library/libraryDb';
import {
  projectDocumentToFile,
  saveProjectDocumentSnapshotDetailed,
} from '@/lib/library/projectDocuments';
import {
  projectExportTone,
  runProjectExport,
  summarizeProjectExport,
} from '@/lib/library/batchExport';
import { createId } from '@/model/Layer';
import {
  getProjectDocumentLink,
  rememberProjectDocumentLink,
} from '@/ui/projects/projectDocumentLinkage';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

/** Notes preview shown in the row tooltip — first ~100 chars, whitespace-collapsed. */
function notesPreview(notes: string): string {
  const collapsed = notes.replace(/\s+/g, ' ').trim();
  return collapsed.length > 100 ? collapsed.slice(0, 100) + '…' : collapsed;
}

/**
 * `ProjectPanel` — the Pro-only Projects dock surface (IMP6 Home & Library).
 * A durable, named collection of documents lives in {@link useLibraryStore}.
 * On top of the project-metadata CRUD (create / rename / delete) this panel adds
 * per-project document rows: capture the active document as a durable tile
 * snapshot ("Add current document"), reopen a stored document into a tab, remove
 * a document (cascading its snapshot), and download every document as its own PNG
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
  const [working, setWorking] = useState(false);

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
    void createProject(trimmedCreateName);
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
    void renameProject(renameTarget.id, trimmedRenameName);
    setRenameTarget(null);
  };
  const confirmDelete = () => {
    if (!deleteTarget) {
      return;
    }
    void deleteProject(deleteTarget.id);
    setDeleteTarget(null);
  };
  const confirmRemoveDocument = () => {
    if (!removeTarget) {
      return;
    }
    void removeDocumentFromProject(removeTarget.project.id, removeTarget.ref.id);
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

  const handleAddCurrent = async (project: LibraryProject): Promise<void> => {
    if (!actions || !activeDocument || working) {
      return;
    }

    setWorking(true);

    try {
      // Two composite snapshots: a small one for the stored thumbnail, and a
      // full-resolution one whose pixels back the durable tile snapshot.
      const thumb = await actions.snapshotComposite({ maxEdge: 192 });
      const full = await actions.snapshotComposite({
        maxEdge: Math.max(activeDocument.width, activeDocument.height),
      });

      if (!full) {
        actions.showToast('Could not capture the current document.', 'error');
        return;
      }

      const composite = await decodeCompositePixels(full.blob);
      const { tileDocumentId, estimatedBytes } = await saveProjectDocumentSnapshotDetailed({
        document: activeDocument,
        composite,
        // Composite-only snapshot: reopening flattens to a single layer, so the
        // per-layer pixels are not persisted here.
        readLayerPixels: () => null,
      });

      const thumbnail = thumb && thumb.dataUrl.length <= MAX_LIBRARY_THUMBNAIL_BYTES ? thumb.dataUrl : null;
      const title = activeDocument.name.trim().length > 0 ? activeDocument.name.trim() : 'Untitled';
      const ref: LibraryDocumentRef = {
        id: createId('library-doc-ref'),
        title,
        width: activeDocument.width,
        height: activeDocument.height,
        layerCount: activeDocument.layers.length,
        thumbnail,
        source: { kind: 'snapshot', tileDocumentId },
        addedAt: Date.now(),
        // IMP7 analytics: capture the revision at add time and the snapshot's
        // residency estimate so the Projects browser can report honest, local
        // megapixel/size figures without re-reading the tile database.
        revisionAtAdd: activeDocument.revision,
        storageBytes: estimatedBytes,
      };

      await addDocumentToProject(project.id, ref);
      // Link the live document to the just-captured snapshot ref so "Save
      // version" lights up on this row immediately (mirrors addCurrentDocument).
      rememberProjectDocumentLink(activeDocument.id, { projectId: project.id, refId: ref.id });
      actions.showToast(`Added “${title}” to ${project.name}.`, 'success');
    } catch (error) {
      actions.showToast(error instanceof Error ? error.message : 'Could not add the document.', 'error');
    } finally {
      setWorking(false);
    }
  };

  // Save the active document as a new version of the snapshot ref it was opened
  // from. Runs the exact two-snapshot capture flow as `handleAddCurrent`, then —
  // instead of appending a sibling ref — archives the outgoing head into the
  // ref's `versions[]` via `pushDocumentVersion` (which also refreshes
  // `storageBytes` and prunes at the cap). A budget failure throws out of
  // `saveProjectDocumentSnapshotDetailed` before the mutator runs, so the ref is
  // left untouched and the error surfaces honestly.
  const handleSaveVersion = async (project: LibraryProject, ref: LibraryDocumentRef): Promise<void> => {
    if (!actions || !activeDocument || working || ref.source.kind !== 'snapshot') {
      return;
    }

    setWorking(true);

    try {
      const thumb = await actions.snapshotComposite({ maxEdge: 192 });
      const full = await actions.snapshotComposite({
        maxEdge: Math.max(activeDocument.width, activeDocument.height),
      });

      if (!full) {
        actions.showToast('Could not capture the current document.', 'error');
        return;
      }

      const composite = await decodeCompositePixels(full.blob);
      const { tileDocumentId, estimatedBytes } = await saveProjectDocumentSnapshotDetailed({
        document: activeDocument,
        composite,
        readLayerPixels: () => null,
      });

      await pushDocumentVersion(project.id, ref.id, { tileDocumentId, estimatedBytes });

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
    if (!actions || working) {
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
      const file = await resolveDocumentFile(ref);

      if (!file) {
        actions.showToast('This document’s pixels are no longer available.', 'error');
        return;
      }

      await actions.openFileByMode(file, 'open');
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
    if (!actions || working || project.documents.length === 0) {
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
          Durable, named collections of documents. Metadata is saved on this device.
        </p>
        <Tooltip content="Create a new project" side="left">
          <button
            className="focus-ring inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white"
            data-project-create="true"
            onClick={openCreate}
            type="button"
          >
            <FolderPlus aria-hidden="true" className="h-3.5 w-3.5" />
            New Project
          </button>
        </Tooltip>
      </div>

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
              <div className="flex items-center gap-2 border-b border-border/60 px-2.5 py-2">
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
                    {project.documents.length === 1
                      ? '1 document'
                      : project.documents.length.toString() + ' documents'}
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
                    aria-label={'Add current document to ' + project.name}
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
                  <Tooltip content="Save the current document as a new version" side="left">
                    <button
                      aria-label={'Save a new version of ' + linkedRef.title}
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
                <Tooltip content="Export all documents (PNG)" side="left">
                  <button
                    aria-label={'Export all documents in ' + project.name}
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
                    className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-danger hover:bg-danger/10 hover:text-danger"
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
                        {ref.thumbnail ? (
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
                          aria-label={'Open ' + ref.title}
                          className="focus-ring inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-panel-raised hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                          data-project-document-open={ref.id}
                          disabled={working || isPlaceholder}
                          onClick={() => void handleOpenDocument(project, ref)}
                          type="button"
                        >
                          <ExternalLink aria-hidden="true" className="h-3 w-3" />
                        </button>
                      </Tooltip>
                      <Tooltip content="Remove from project" side="left">
                        <button
                          aria-label={'Remove ' + ref.title + ' from ' + project.name}
                          className="focus-ring inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-danger hover:bg-danger/10 hover:text-danger disabled:cursor-not-allowed disabled:opacity-40"
                          data-project-document-remove={ref.id}
                          disabled={working}
                          onClick={() => setRemoveTarget({ project, ref })}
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
            <span className="text-[11px] text-muted">Name</span>
            <input
              autoFocus
              className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
              data-project-create-name="true"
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
            <span className="text-[11px] text-muted">Name</span>
            <input
              autoFocus
              className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
              data-project-rename-name="true"
              onChange={(event) => setRenameName(event.currentTarget.value)}
              value={renameName}
            />
          </div>
          <DialogButtons actionLabel="Rename" disabled={!canRename} onCancel={() => setRenameTarget(null)} />
        </form>
      </Dialog>

      <ConfirmDialog
        body={deleteTarget
          ? 'Delete the project “' + deleteTarget.name + '”? Its ' + (deleteTarget.documents.length === 1
            ? '1 document reference'
            : deleteTarget.documents.length.toString() + ' document references')
            + ' will be removed. The original files stay on your device.'
          : ''}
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

/**
 * Decode an encoded composite {@link Blob} (from `snapshotComposite`) back into a
 * straight-alpha RGBA {@link PixelBuffer} so it can seed a durable tile snapshot.
 * This is a one-off IO decode (not layer compositing) via a throwaway 2D canvas —
 * the only CPU path from an encoded blob to raw pixels available in the panel.
 */
async function decodeCompositePixels(blob: Blob): Promise<PixelBuffer> {
  const bitmap = await createImageBitmap(blob);

  try {
    const { width, height } = bitmap;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });

    if (!context) {
      throw new Error('A 2D canvas context is required to capture the document.');
    }

    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    return { width, height, data: new Uint8Array(data.buffer.slice(0)) };
  } finally {
    bitmap.close();
  }
}
