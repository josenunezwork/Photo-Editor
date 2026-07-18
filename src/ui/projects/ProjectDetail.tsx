import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ArrowLeft, Download, ExternalLink, HardDrive, ImageIcon, ImagePlus, Trash2, X } from 'lucide-react';

import { downloadBlob } from '@/lib/export/encode';
import { ensureReadPermission } from '@/lib/fsAccess';
import { MAX_LIBRARY_PROJECT_NOTES_CHARS } from '@/lib/library/libraryDb';
import { projectDocumentToFile, snapshotBytesForRefs } from '@/lib/library/projectDocuments';
import {
  editsSinceAdded,
  formatMegapixels,
  formatProjectBytes,
  projectRollup,
} from '@/lib/library/projectStats';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import {
  estimateBrowserStorage,
  storageMeterMeta,
  type BrowserStorageEstimate,
} from '@/lib/library/storageUsage';
import type { LibraryDocumentRef, LibraryProject, ProjectColorTag } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { getProjectSyncBackend, useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useHostedAccess } from '@/ui/hosted/HostedAccessGate';
import { ConfirmDialog, Dialog, Tooltip } from '@/ui/primitives';

import { addCurrentDocument } from './addCurrentDocument';
import { PROJECT_COLOR_HEX } from './projectColor';
import { CloudBackupSection, PlaceholderDownloadButton } from './SyncControls';
import { buildMetadataRows, documentSourceBadge, shouldShowNotesCounter } from './detailModel';

/** The eight fixed color-tag swatches in swatch-row order (keys of the hex map). */
const PROJECT_COLOR_TAGS = Object.keys(PROJECT_COLOR_HEX) as ProjectColorTag[];

/** Debounce window for the notes autosave, per the brief (~600 ms). */
const NOTES_SAVE_DELAY_MS = 600;

interface ProjectDetailProps {
  project: LibraryProject;
  /** Returns to the projects grid (`selectHubProject(null)`). */
  onBack: () => void;
  /**
   * Notifies the parent section whether a confirm dialog owned by this view is
   * open. Retained from the overlay era for API stability; the hub shell owns Esc
   * now, so the flag is informational (each dialog owns its own Esc via Radix).
   */
  onDialogOpenChange: (open: boolean) => void;
}

/**
 * `ProjectDetail` — the interior of the Projects hub section shown when a project
 * is selected (`hubProjectId`). Free in both editions. It renders the project
 * header (inline title, color swatches, delete), an autosaved Notes textarea, a
 * Metadata row, an honest local Analytics strip, and the documents grid with
 * per-tile Open / Remove / Export. Split behind its own `lazy()` boundary in
 * {@link ProjectsSection} (it pulls in SyncControls + detailModel).
 *
 * All heavy state lives in {@link useLibraryStore}; snapshot capture and file
 * re-open reuse the pre-existing {@link CanvasActions} and library lib modules.
 */
export function ProjectDetail({ project, onBack, onDialogOpenChange }: ProjectDetailProps) {
  const renameProject = useLibraryStore((state) => state.renameProject);
  const setProjectNotes = useLibraryStore((state) => state.setProjectNotes);
  const setProjectColor = useLibraryStore((state) => state.setProjectColor);
  const deleteProject = useLibraryStore((state) => state.deleteProject);
  const addDocumentToProject = useLibraryStore((state) => state.addDocumentToProject);
  const removeDocumentFromProject = useLibraryStore((state) => state.removeDocumentFromProject);
  const touchProjectOpened = useLibraryStore((state) => state.touchProjectOpened);
  const setHubOpen = useEditorStore((state) => state.setHubOpen);

  const actions = useCanvasActions();
  const activeDocument = useEditorStore((state) => state.document);
  const hosted = useHostedAccess();

  const [titleDraft, setTitleDraft] = useState(project.name);
  const [notesDraft, setNotesDraft] = useState(project.notes ?? '');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<LibraryDocumentRef | null>(null);
  // Cloud-delete state for the delete-project dialog (item 4). Default ON so a
  // backed-up project's cloud copy is removed alongside the local one unless the
  // user opts to keep it. `deleteError` surfaces a failed remote delete inline.
  const [alsoDeleteCloud, setAlsoDeleteCloud] = useState(true);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  // True while the Cloud-backup section's disable dialog is open (Esc-guard coord).
  const [cloudDialogOpen, setCloudDialogOpen] = useState(false);
  // Single in-flight flag: snapshotting, reopening, and export read the compositor
  // / IndexedDB and must not overlap. Disables every document action while any runs.
  const [working, setWorking] = useState(false);

  const [sizeBytes, setSizeBytes] = useState<number | null>(null);
  const [storage, setStorage] = useState<BrowserStorageEstimate | null>(null);

  const rollup = useMemo(() => projectRollup(project), [project]);
  const metadataRows = useMemo(() => buildMetadataRows(project), [project]);

  // --- Notes autosave (debounced, flushed on unmount / project switch / blur) ---
  const notesTimer = useRef<number | null>(null);
  const pendingNotes = useRef<{ projectId: string; notes: string } | null>(null);

  const flushNotes = useCallback(() => {
    if (notesTimer.current !== null) {
      window.clearTimeout(notesTimer.current);
      notesTimer.current = null;
    }
    const pending = pendingNotes.current;
    if (pending) {
      pendingNotes.current = null;
      void setProjectNotes(pending.projectId, pending.notes);
    }
  }, [setProjectNotes]);

  const handleNotesChange = (value: string) => {
    const clamped = value.slice(0, MAX_LIBRARY_PROJECT_NOTES_CHARS);
    setNotesDraft(clamped);
    pendingNotes.current = { projectId: project.id, notes: clamped };
    if (notesTimer.current !== null) {
      window.clearTimeout(notesTimer.current);
    }
    notesTimer.current = window.setTimeout(() => {
      notesTimer.current = null;
      flushNotes();
    }, NOTES_SAVE_DELAY_MS);
  };

  // Re-seed the local drafts when the shown project changes, flushing any pending
  // notes for the outgoing project first (the cleanup runs before the next effect,
  // and `pendingNotes` carries the correct projectId).
  useEffect(() => {
    setTitleDraft(project.name);
    setNotesDraft(project.notes ?? '');
    return () => {
      flushNotes();
    };
    // Intentionally keyed on the project id only — re-seeding on every `project`
    // identity change (e.g. a re-sort after our own save) would clobber typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  // Notify the parent when any dialog owned by this view is open (Esc-guard coord).
  useEffect(() => {
    onDialogOpenChange(deleteOpen || removeTarget !== null || cloudDialogOpen);
  }, [deleteOpen, removeTarget, cloudDialogOpen, onDialogOpenChange]);
  useEffect(() => () => onDialogOpenChange(false), [onDialogOpenChange]);

  // --- Analytics: "Size on this device" (async) + device-storage meter ---
  useEffect(() => {
    let cancelled = false;
    setSizeBytes(null);
    // Sum snapshot residency bytes (tile-store `estimatedBytes`) and combine with
    // the exact metadata figure the library budget enforces. `null` (tile DB
    // unavailable) renders as an em dash rather than a misleading zero.
    void snapshotBytesForRefs(project.documents).then((snap) => {
      if (cancelled) {
        return;
      }
      setSizeBytes(snap === null ? null : snap + rollup.metadataBytes);
    });
    return () => {
      cancelled = true;
    };
  }, [project.documents, rollup.metadataBytes]);

  useEffect(() => {
    let cancelled = false;
    void estimateBrowserStorage().then((estimate) => {
      if (!cancelled) {
        setStorage(estimate);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [project.id, project.documents]);

  const canAddCurrent = Boolean(actions && activeDocument) && !working;

  const commitTitle = () => {
    const next = titleDraft.trim();
    if (next.length === 0 || next === project.name) {
      setTitleDraft(project.name);
      return;
    }
    void renameProject(project.id, next);
  };

  // The delete dialog offers the cloud checkbox only for a backed-up project on a
  // hosted, signed-in build (item 4). Standalone / local-only projects keep the
  // plain ConfirmDialog with no cloud copy referenced anywhere.
  const showCloudDeleteOption = Boolean(
    hosted.enabled &&
      hosted.grant &&
      (project.sync?.enabled || typeof project.sync?.syncedAt === 'number'),
  );

  const openDeleteDialog = () => {
    setAlsoDeleteCloud(true);
    setDeleteError(null);
    setDeleteBusy(false);
    setDeleteOpen(true);
  };

  const confirmDelete = async () => {
    // Best-effort cloud delete first — a remote failure aborts the local delete so
    // the user is not left with an orphaned cloud copy they meant to remove.
    if (showCloudDeleteOption && alsoDeleteCloud) {
      const backend = getProjectSyncBackend();
      if (backend) {
        setDeleteBusy(true);
        try {
          await backend.deleteRemoteProject(project.id);
        } catch (error) {
          setDeleteError(error instanceof Error ? error.message : 'Could not delete the cloud backup.');
          setDeleteBusy(false);
          return;
        }
        setDeleteBusy(false);
      }
    }
    await deleteProject(project.id);
    setDeleteOpen(false);
    onBack();
  };

  const confirmRemoveDocument = () => {
    if (!removeTarget) {
      return;
    }
    void removeDocumentFromProject(project.id, removeTarget.id);
    setRemoveTarget(null);
  };

  const handleAddCurrent = async () => {
    if (!actions || !activeDocument || working) {
      return;
    }
    setWorking(true);
    try {
      await addCurrentDocument({ projectId: project.id, document: activeDocument, actions, addDocumentToProject });
      actions.showToast(`Added “${activeDocument.name.trim() || 'Untitled'}” to ${project.name}.`, 'success');
    } catch (error) {
      actions.showToast(error instanceof Error ? error.message : 'Could not add the document.', 'error');
    } finally {
      setWorking(false);
    }
  };

  // Reconstruct a document ref into a File. Snapshot refs rebuild their composite
  // from the durable tile database; handle refs re-request read permission then
  // read the original file losslessly (mirrors ProjectPanel.resolveDocumentFile).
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

  const handleOpenDocument = async (ref: LibraryDocumentRef) => {
    if (!actions || working || ref.source.kind === 'placeholder') {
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
      void touchProjectOpened(project.id, ref.id);
      // Opening a document is an "enter the editor" path: leave the hub now that a
      // live document exists (setHubOpen(false) is guarded on document !== null).
      setHubOpen(false);
    } catch (error) {
      actions.showToast(error instanceof Error ? error.message : 'Could not open the document.', 'error');
    } finally {
      setWorking(false);
    }
  };

  const handleExportDocument = async (ref: LibraryDocumentRef) => {
    if (!actions || working || ref.source.kind === 'placeholder') {
      return;
    }
    setWorking(true);
    try {
      // Handle-aware resolution so a linked-file ref exports its original bytes;
      // snapshot refs rebuild + encode a PNG via `projectDocumentToFile`.
      const file = await resolveDocumentFile(ref);
      if (!file) {
        actions.showToast('This document’s pixels are no longer available.', 'error');
        return;
      }
      downloadBlob(file, file.name);
    } catch (error) {
      actions.showToast(error instanceof Error ? error.message : 'Export failed.', 'error');
    } finally {
      setWorking(false);
    }
  };

  const meter = storage ? storageMeterMeta(storage.usageBytes, storage.quotaBytes) : null;
  const notesLength = notesDraft.length;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4" data-project-detail={project.id}>
      {/* Header: Back, inline title, color swatches, Delete */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          aria-label="Back to all projects"
          className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-panel-raised px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover"
          data-project-detail-back="true"
          onClick={onBack}
          type="button"
        >
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
          All projects
        </button>
        <input
          aria-label="Project title"
          className="focus-ring h-8 min-w-0 flex-1 rounded border border-transparent bg-transparent px-2 text-[15px] font-semibold text-primary hover:border-border focus:border-border focus:bg-input"
          data-project-detail-title="true"
          onBlur={commitTitle}
          onChange={(event) => setTitleDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === 'Escape') {
              // Revert and swallow so the hub's Esc handler does not also fire
              // (which would drop back out of the detail view to the grid).
              event.stopPropagation();
              setTitleDraft(project.name);
              event.currentTarget.blur();
            }
          }}
          value={titleDraft}
        />
        <button
          aria-label="Delete project"
          className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-danger hover:bg-danger/10 hover:text-danger"
          data-project-detail-delete="true"
          onClick={openDeleteDialog}
          type="button"
        >
          <Trash2 aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>

      {/* Color swatch row (+ none) */}
      <div className="mt-3 flex items-center gap-1.5" data-project-color-row="true" role="group" aria-label="Project color">
        {PROJECT_COLOR_TAGS.map((tag) => (
          <button
            aria-label={`Set project color ${tag}`}
            aria-pressed={project.colorTag === tag}
            className={
              'focus-ring h-5 w-5 rounded-full border transition-transform duration-150 ease-pro hover:scale-110 ' +
              (project.colorTag === tag ? 'border-primary ring-2 ring-accent' : 'border-border')
            }
            data-project-color={tag}
            key={tag}
            onClick={() => void setProjectColor(project.id, tag)}
            style={{ backgroundColor: PROJECT_COLOR_HEX[tag] }}
            type="button"
          />
        ))}
        <button
          aria-label="Set project color none"
          aria-pressed={!project.colorTag}
          className={
            'focus-ring grid h-5 w-5 place-items-center rounded-full border text-muted transition-transform duration-150 ease-pro hover:scale-110 ' +
            (!project.colorTag ? 'border-primary ring-2 ring-accent' : 'border-border')
          }
          data-project-color-none="true"
          onClick={() => void setProjectColor(project.id, null)}
          type="button"
        >
          <X aria-hidden="true" className="h-3 w-3" />
        </button>
      </div>

      {/* Notes */}
      <div className="mt-4">
        <div className="mb-1 flex items-center justify-between">
          <label className="text-[11px] font-medium text-secondary" htmlFor="project-notes-input">
            Notes
          </label>
          {shouldShowNotesCounter(notesLength) ? (
            <span className="numeric text-[10px] text-muted" data-project-notes-counter="true">
              {notesLength.toString()} / {MAX_LIBRARY_PROJECT_NOTES_CHARS.toString()}
            </span>
          ) : null}
        </div>
        <textarea
          aria-label="Project notes"
          className="focus-ring min-h-[72px] w-full resize-y rounded border border-border bg-input px-2.5 py-2 text-[12px] leading-5 text-primary placeholder:text-muted"
          data-project-notes="true"
          id="project-notes-input"
          maxLength={MAX_LIBRARY_PROJECT_NOTES_CHARS}
          onBlur={flushNotes}
          onChange={(event) => handleNotesChange(event.currentTarget.value)}
          placeholder="Add notes about this project…"
          value={notesDraft}
        />
      </div>

      {/* Metadata */}
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-4" data-project-metadata="true">
        {metadataRows.map((row) => (
          <div key={row.key}>
            <dt className="text-[10px] uppercase tracking-wide text-muted">{row.label}</dt>
            {row.tooltip ? (
              <Tooltip content={row.tooltip}>
                <dd className="numeric text-[12px] text-primary" tabIndex={0}>
                  {row.value}
                </dd>
              </Tooltip>
            ) : (
              <dd className="numeric text-[12px] text-primary">{row.value}</dd>
            )}
          </div>
        ))}
      </dl>

      {/* Analytics strip — honest, local ("On this device") */}
      <section aria-label="On this device" className="mt-4" data-project-analytics="true">
        <h3 className="mb-2 text-[11px] font-medium text-secondary">On this device</h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <AnalyticsTile label="Documents" value={rollup.documentCount.toString()} />
          <AnalyticsTile label="Layers" value={rollup.layerCount.toString()} />
          <AnalyticsTile label="Megapixels" value={formatMegapixels(rollup.totalPixels)} />
          <AnalyticsTile label="Size here" value={sizeBytes === null ? '—' : formatProjectBytes(sizeBytes)} />
        </div>
        {meter ? (
          <div
            aria-label={meter.ariaLabel}
            className="mt-2 flex items-center gap-2 rounded border border-border bg-input px-2.5 py-1.5"
            data-project-storage-meter="true"
            tabIndex={0}
          >
            <HardDrive aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="shrink-0 text-[10px] text-muted">Device storage</span>
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-border">
              <div
                className={
                  'h-full rounded-full ' +
                  (meter.percent >= 90 ? 'bg-danger' : meter.percent >= 70 ? 'bg-accent-hover' : 'bg-accent')
                }
                style={{ width: meter.percent.toString() + '%' }}
              />
            </div>
            <span className="numeric shrink-0 text-[10px] text-muted">
              {meter.usageLabel} / {meter.quotaLabel}
            </span>
          </div>
        ) : null}
      </section>

      {/* Cloud backup — hosted + signed-in only; renders null otherwise. */}
      <CloudBackupSection onDialogOpenChange={setCloudDialogOpen} project={project} />

      {/* Documents grid */}
      <div className="mt-5 flex items-center justify-between gap-2">
        <h3 className="text-[12px] font-semibold text-primary">Documents</h3>
        <Tooltip content={canAddCurrent ? 'Add the current document' : 'Open a document to add it'} side="left">
          <button
            aria-label="Add current document"
            className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            data-project-add-current="true"
            disabled={!canAddCurrent}
            onClick={() => void handleAddCurrent()}
            type="button"
          >
            <ImagePlus aria-hidden="true" className="h-3.5 w-3.5" />
            Add current document
          </button>
        </Tooltip>
      </div>

      {project.documents.length === 0 ? (
        <div
          className="mt-2 rounded border border-dashed border-border bg-input px-3 py-6 text-center text-[12px] text-muted"
          data-project-documents-empty="true"
        >
          No documents yet. Open a document, then use “Add current document”.
        </div>
      ) : (
        <div
          className="mt-2 grid gap-3"
          data-project-doc-grid="true"
          style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}
        >
          {project.documents.map((ref) => {
            const isPlaceholder = ref.source.kind === 'placeholder';
            // Best-effort "edits since added": only derivable against a live open
            // document, matched conservatively by title + dimensions so an
            // unrelated tab never colours another ref's figure.
            const matchesActive = Boolean(
              activeDocument &&
                activeDocument.name.trim() === ref.title &&
                activeDocument.width === ref.width &&
                activeDocument.height === ref.height,
            );
            const edits = editsSinceAdded(ref, matchesActive ? activeDocument?.revision : undefined);

            return (
              <div
                className="flex flex-col overflow-hidden rounded border border-border bg-panel-raised"
                data-project-doc-tile={ref.id}
                key={ref.id}
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-input">
                  {ref.thumbnail ? (
                    <img
                      alt=""
                      className="h-full w-full object-cover"
                      data-project-doc-thumbnail={ref.id}
                      src={ref.thumbnail}
                    />
                  ) : (
                    <div className="grid h-full w-full place-items-center text-muted">
                      <ImageIcon aria-hidden="true" className="h-7 w-7" />
                    </div>
                  )}
                  <span
                    className="absolute left-1.5 top-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[9px] font-medium text-white"
                    data-project-doc-badge={ref.source.kind}
                  >
                    {documentSourceBadge(ref)}
                  </span>
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5 p-2.5">
                  <span className="truncate text-[12px] font-medium text-primary" data-project-doc-title={ref.id}>
                    {ref.title}
                  </span>
                  <span className="numeric text-[10px] text-muted">
                    {ref.width.toString()}×{ref.height.toString()} ·{' '}
                    {ref.layerCount === 1 ? '1 layer' : `${ref.layerCount.toString()} layers`}
                  </span>
                  {typeof ref.lastOpenedAt === 'number' ? (
                    <span className="text-[10px] text-muted">Opened {formatRecentRelativeTime(ref.lastOpenedAt)}</span>
                  ) : null}
                  {edits !== null && edits > 0 ? (
                    <span className="text-[10px] text-muted" data-project-doc-edits={ref.id}>
                      {edits === 1 ? '1 edit since added' : `${edits.toString()} edits since added`}
                    </span>
                  ) : null}
                  <div className="mt-1.5 flex items-center gap-1">
                    <Tooltip content={isPlaceholder ? 'This file lives on another device' : 'Open in a new tab'} side="top">
                      <button
                        aria-label={`Open ${ref.title}`}
                        className="focus-ring inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                        data-project-doc-open={ref.id}
                        disabled={working || isPlaceholder}
                        onClick={() => void handleOpenDocument(ref)}
                        type="button"
                      >
                        <ExternalLink aria-hidden="true" className="h-3 w-3" />
                      </button>
                    </Tooltip>
                    {isPlaceholder ? (
                      <PlaceholderDownloadButton documentId={ref.id} projectId={project.id} title={ref.title} />
                    ) : null}
                    {!isPlaceholder ? (
                      <Tooltip content="Export this document" side="top">
                        <button
                          aria-label={`Export ${ref.title}`}
                          className="focus-ring inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                          data-project-doc-export={ref.id}
                          disabled={working}
                          onClick={() => void handleExportDocument(ref)}
                          type="button"
                        >
                          <Download aria-hidden="true" className="h-3 w-3" />
                        </button>
                      </Tooltip>
                    ) : null}
                    <Tooltip content="Remove from project" side="top">
                      <button
                        aria-label={`Remove ${ref.title} from project`}
                        className="focus-ring ml-auto inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-danger hover:bg-danger/10 hover:text-danger disabled:cursor-not-allowed disabled:opacity-40"
                        data-project-doc-remove={ref.id}
                        disabled={working}
                        onClick={() => setRemoveTarget(ref)}
                        type="button"
                      >
                        <X aria-hidden="true" className="h-3 w-3" />
                      </button>
                    </Tooltip>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showCloudDeleteOption ? (
        <Dialog
          description={
            'Delete the project “' +
            project.name +
            '”? Its ' +
            (project.documents.length === 1
              ? '1 document reference'
              : project.documents.length.toString() + ' document references') +
            ' will be removed. The original files stay on your device.'
          }
          descriptionClassName="rounded border border-border bg-input px-3 py-2 text-[12px] leading-5 text-secondary"
          dismissable={!deleteBusy}
          onOpenChange={(open) => {
            if (!deleteBusy) {
              setDeleteOpen(open);
            }
          }}
          open={deleteOpen}
          role="alertdialog"
          showCloseButton={!deleteBusy}
          title="Delete Project"
        >
          <label className="mt-3 flex cursor-pointer items-start gap-2 text-[11px] leading-4 text-secondary">
            <input
              checked={alsoDeleteCloud}
              className="mt-0.5"
              data-project-delete-cloud="true"
              disabled={deleteBusy}
              onChange={(event) => setAlsoDeleteCloud(event.currentTarget.checked)}
              type="checkbox"
            />
            Also delete the cloud backup. Leave unchecked to keep an “In cloud” copy in your account.
          </label>
          {deleteError ? (
            <p className="mt-3 text-[11px] text-danger" data-project-delete-error="true" role="alert">
              {deleteError}
            </p>
          ) : null}
          <div className="mt-4 flex justify-end gap-2">
            <button
              className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:opacity-40"
              disabled={deleteBusy}
              onClick={() => setDeleteOpen(false)}
              type="button"
            >
              Cancel
            </button>
            <button
              className="focus-ring-danger h-8 rounded border border-danger bg-danger px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={deleteBusy}
              onClick={() => void confirmDelete()}
              type="button"
            >
              {deleteBusy ? 'Deleting…' : 'Delete Project'}
            </button>
          </div>
        </Dialog>
      ) : (
        <ConfirmDialog
          body={
            'Delete the project “' +
            project.name +
            '”? Its ' +
            (project.documents.length === 1
              ? '1 document reference'
              : project.documents.length.toString() + ' document references') +
            ' will be removed. The original files stay on your device.'
          }
          confirmLabel="Delete Project"
          onConfirm={confirmDelete}
          onOpenChange={setDeleteOpen}
          open={deleteOpen}
          title="Delete Project"
        />
      )}

      <ConfirmDialog
        body={
          removeTarget
            ? 'Remove “' +
              removeTarget.title +
              '” from ' +
              project.name +
              '? ' +
              (removeTarget.source.kind === 'snapshot'
                ? 'Its stored snapshot will be deleted.'
                : 'The reference is removed; your file stays on your device.')
            : ''
        }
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

function AnalyticsTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col justify-center gap-0.5 rounded border border-border bg-input px-2.5 py-2">
      <span className="text-[10px] uppercase tracking-wide text-muted">{label}</span>
      <span className="numeric truncate text-[13px] font-semibold text-primary">{value}</span>
    </div>
  );
}
