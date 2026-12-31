import { createElement, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { clearRunningProjectExport, publishRunningProjectExport } from './runningProjectExports';
import { batchExportFirstFailureDetail } from '@/lib/library/batchExportCopy';
import { runControlledProjectExport, type ControlledProjectExportProgress, type ControlledProjectExportResult, type ProjectExportDeliveryKind, type ProjectExportDeps } from '@/lib/library/batchExport';
import { batchExportBaseName } from '@/lib/library/batchExportNames';
import type { ProjectKeyV1 } from '@/lib/automation/project/record/recordPrimitives';
import type { Sha256Hex } from '@/lib/automation/core/digest';
import {
  createExportRecordStream,
  exportContentKeysFromRecord,
  writeExportRecord,
  type ExportRecordPort,
} from '@/lib/library/exportRecord/exportRecordWriter';
import { teeProjectExport, type ExportTee } from '@/lib/library/exportRecord/exportTee';
import { captureDeliveryHeads, deliveredPhotoIds, leaveProjectDeliveryHeads, recordProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { readLastProjectExport, recordProjectExportReceipt } from '@/lib/library/lastProjectExports';
import { beginProjectExportInFlight, newProjectExportReceiptId, type ProjectExportActivityOutcome, type ProjectExportInFlight, type ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { createRunWakeLock, type RunWakeLock } from '@/lib/platform/runWakeLock';
import { browserRunFinishEnvironment, createRunFinishNotifier, type RunFinishNotifier } from '@/lib/platform/runFinishNotice';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { openProjectHub } from '@/lib/shell/projectHub';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import type { ConfiguredBatchExportInput } from './batch-export-review-lazy/batchExportDelivery';
import type { ConfirmedBatchExportReview } from './batch-export-review-lazy/ProjectBatchExportReviewDialog';
import type { ProjectDocumentBatchResult } from './projectDocumentBatch';
import { PROJECT_BATCH_EXPORT_COPY as COPY, projectBatchExportUnconfirmedDetail } from './projectBatchExportCopy';
import { addExportPaceSample, exportPace, isExportFinishing, type ExportFinishing, type ExportPace, type ExportPaceSample } from './projectBatchExportPace';
import { sayIfMarksAreNotSaved } from '@/ui/projects/deliveredMarksNotice';

type Destination = 'detail' | 'dock' | 'ask' | 'hub';
export interface ProjectExportReservation { current: () => boolean; }
export interface ProjectBatchExportView extends Omit<ControlledProjectExportProgress, 'finishing'> {
  projectId: string;
  projectName: string;
  scope: string;
  /** True while this run is one preset of a multi-preset batch, so progress shows `scope` ("Preset 2 of 3: …"). */
  presetBatch?: true;
  phase: 'running' | 'stopping' | 'completed' | 'stopped' | 'unconfirmed';
  unrequested: number;
  firstFailure?: string;
  delivery?: ProjectExportDeliveryKind;
  /** A folder export's folder, kept in memory for the words on screen; the receipt and the record never carry it. */
  folderName?: string;
  /** Photos a minute and time left while running; null until enough photos are done to say. */
  pace?: ExportPace | ExportFinishing | null;
  /**
   * Set only when a completed export saved its photos into Downloads (one file each, or one ZIP saved now): the count
   * and the name of the last file saved, so the page can say so and offer Show in Finder on desktop.
   */
  saved?: ProjectExportSaved;
}
export interface ProjectExportSaved { count: number; fileName: string }
export interface ProjectBatchExportOutcome extends ControlledProjectExportResult {
  current: () => boolean;
  /** As on the view: for the words on screen only. */
  folderName?: string;
}
export interface HeldPresetExportSettlement {
  readonly receipt: ProjectExportReceipt;
  readonly deliveryHeads: ReadonlyMap<string, string>;
  readonly port: () => Promise<ExportRecordPort>;
  readonly project: ProjectKeyV1;
  readonly projectPhotoIds: readonly string[];
  readonly askedIds: readonly string[];
  readonly tee: ExportTee;
  readonly contentKeys: Promise<ReadonlyMap<string, Sha256Hex | null>>;
  readonly result: ControlledProjectExportResult | null;
}
/**
 * Holds per-preset export receipts, delivery heads and export records during a multi-preset run so the batch can emit
 * ONE aggregate receipt, ONE delivery-heads update and ONE `export-finished` record when all presets settle, or drop
 * them when a ZIP is stopped or fails to save.
 */
export interface ProjectExportRecordHold {
  /** `receipt` is passed with an export receipt's write, so a dropped archive can still say it was tried. */
  hold: (write: () => void, receipt?: ProjectExportReceipt) => void;
  /** Captures one preset's structured settlement for aggregate settlement across the batch. */
  capture?: (settlement: HeldPresetExportSettlement) => void;
  release: () => void;
  drop: () => void;
  /** Every export receipt held since the last release or drop, oldest first (one per preset that settled). */
  receipts: () => readonly ProjectExportReceipt[];
  /** One running-export record for the whole batch: the first preset starts it, and release or drop ends it. */
  inFlight?: (begin: () => ProjectExportInFlight) => void;
  /** Every structured preset settlement captured since the last release or drop, oldest first. */
  settlements?: () => readonly HeldPresetExportSettlement[];
}
/** How one export ended, told even when its page is gone. `delivered` holds only photos known to be handed over. */
export interface SettledProjectExport {
  readonly receiptId: string;
  /** Null when the export ended without a complete result. */
  readonly result: ControlledProjectExportResult | null;
  readonly delivered: readonly string[];
}
/**
 * Builds the status band's `exportRun` input from the workflow's view and the selection's merged result.
 * Includes `view.scope` while running a multi-preset batch ("Preset 2 of 3: Thumb · …") and marks `problem: true`
 * whenever `selectionResult` (from `mergePresetOutcomes`) carries failures/skips/unattempted photos even if the final
 * preset itself completed cleanly.
 */
export function projectBandExportRun(
  exportView: ProjectBatchExportView | null,
  selectionResult: ProjectDocumentBatchResult | null,
  exportResultInBand: boolean,
  canRetryRemaining: boolean,
): {
  readonly pending: boolean;
  readonly stopping: boolean;
  readonly label: string;
  readonly problem: boolean;
  readonly canRetryRemaining?: boolean;
  readonly skippedExisting?: number;
} | null {
  const exportOutcomes = selectionResult?.operation.kind === 'export' ? selectionResult.outcomes : null;
  const problemOutcomes = exportOutcomes?.filter(outcome => !outcome.skippedExisting && (
    outcome.status === 'unconfirmed' || outcome.status === 'skipped' || outcome.status === 'not-attempted'
    || outcome.status === 'missing' || outcome.status === 'absent')) ?? [];
  const selectionProblem = problemOutcomes.length > 0;
  if (!exportView && exportResultInBand) {
    return {
      pending: false,
      stopping: false,
      label: '',
      problem: selectionProblem,
      ...(canRetryRemaining ? { canRetryRemaining: true } : {}),
    };
  }
  if (!exportView) return null;
  const pending = exportView.phase === 'running' || exportView.phase === 'stopping';
  if (pending) {
    const line = exportView.phase === 'stopping'
      ? COPY.stoppingLine(exportView.processed, exportView.total)
      : COPY.runningLine(exportView.processed, exportView.total, exportView.pace, exportView.current?.title);
    return {
      pending: true,
      stopping: exportView.phase === 'stopping',
      label: exportView.presetBatch ? `${exportView.scope} · ${line}` : line,
      problem: false,
      ...(canRetryRemaining ? { canRetryRemaining: true } : {}),
    };
  }
  const skippedExisting = exportView.skippedExisting ?? 0;
  const viewProblem = !(exportView.phase === 'completed' && exportView.failed === 0 && exportView.unrequested === 0);
  const problem = viewProblem || selectionProblem;
  let label: string;
  if (exportView.phase === 'unconfirmed') {
    label = projectBatchExportUnconfirmedDetail(exportView.delivery);
  } else if (!problem && skippedExisting > 0) {
    label = COPY.skippedExistingResult(exportView.requested, skippedExisting);
  } else if (!viewProblem && selectionProblem && exportOutcomes) {
    const succeeded = exportOutcomes.filter(o => o.status === 'written' || o.status === 'download-requested').length;
    const unrequested = exportOutcomes.filter(o => o.status === 'not-attempted').length;
    const alreadyThere = exportOutcomes.filter(o => o.skippedExisting === true).length;
    const failed = exportOutcomes.length - succeeded - unrequested - alreadyThere;
    const firstReason = problemOutcomes.find(o => o.reason)?.reason;
    const base = COPY.result(succeeded, failed, unrequested);
    label = firstReason ? `${base} ${firstReason}` : base;
  } else {
    label = exportView.firstFailure
      ? `${COPY.result(exportView.requested, exportView.failed, exportView.unrequested)} ${exportView.firstFailure}`
      : COPY.result(exportView.requested, exportView.failed, exportView.unrequested);
  }
  return {
    pending: false,
    stopping: false,
    label,
    problem,
    ...(canRetryRemaining ? { canRetryRemaining: true } : {}),
    ...(!problem && skippedExisting > 0 ? { skippedExisting } : {}),
  };
}
interface ExportOwner {
  pending: boolean;
  presentation: boolean;
  stopped: boolean;
  view: ProjectBatchExportView;
  unsubscribe: () => void;
  current: () => boolean;
  /** Progress readings for this attempt only; emptied once it stops running. */
  paceSamples: ExportPaceSample[];
  /** Keeps the screen awake while this attempt runs or stops; released on every ending. */
  wakeLock: RunWakeLock;
  /** The receipt id, also this attempt's entry in Activity's running exports. */
  receiptId: string;
  /** The exported project's creation time, so a reused project id is not shown as this project. */
  createdAt: number;
}

function editorSurface(destination: Destination, editor: ReturnType<typeof useEditorStore.getState>): boolean {
  if (destination === 'ask') return true;
  if (destination === 'hub') return editor.hubOpen;
  return destination === 'detail' ? editor.hubOpen
    : !editor.hubOpen && editor.experienceMode === 'pro' && !editor.zenMode && !editor.collapsedPanels.project;
}
function librarySurface(destination: Destination, projectId: string, library: ReturnType<typeof useLibraryStore.getState>): boolean {
  if (destination === 'ask') return library.cullRequest === null && library.projectAutomationProjectId === null;
  if (destination === 'hub') {
    return library.cullRequest === null && library.projectAutomationProjectId === null
      && library.hubSection === 'projects' && library.hubProjectId === null;
  }
  return library.cullRequest === null && library.projectAutomationProjectId === null
    && (destination === 'dock' || (library.hubSection === 'projects' && library.hubProjectId === projectId));
}
async function sameLinkedFile(previous: FileSystemFileHandle, next: FileSystemFileHandle): Promise<boolean> {
  try { return await previous.isSameEntry(next); }
  catch { return false; }
}

function sourceMatches(captured: LibraryDocumentRef, live: LibraryDocumentRef | undefined): boolean | Promise<boolean> {
  if (!live || captured.addedAt !== live.addedAt || captured.revisionAtAdd !== live.revisionAtAdd) return false;
  const source = captured.source;
  const next = live.source;
  if (source.kind === 'handle') {
    if (next.kind !== 'handle') return false;
    if (source.handle === next.handle) return true;
    // IndexedDB can give the same file a new JavaScript wrapper after a project refresh.
    return typeof source.handle.isSameEntry === 'function' && sameLinkedFile(source.handle, next.handle);
  }
  if (source.kind === 'folder') return next.kind === 'folder' && source.grantId === next.grantId && source.path === next.path;
  return source.kind === 'snapshot' ? next.kind === 'snapshot' && source.tileDocumentId === next.tileDocumentId && source.fidelity === next.fidelity
    : next.kind === 'placeholder' && source.reason === next.reason;
}

/** Execution keeps its reservation through settlement; departure only revokes future requests. */
export function useProjectBatchExportWorkflow(destination: Destination, projectId?: string) {
  const mounted = useRef(false);
  const owner = useRef<ExportOwner | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ProjectBatchExportView | null>(null);
  // Marks the tab title (and, only with permission already granted, sends a notice) when an export ends while hidden.
  const notifierRef = useRef<RunFinishNotifier | null>(null);
  const awayNotifier = (): RunFinishNotifier => notifierRef.current ??= createRunFinishNotifier(browserRunFinishEnvironment());

  useLayoutEffect(() => {
    mounted.current = true;
    setView(null);
    return () => {
      mounted.current = false;
      notifierRef.current?.dispose();
      notifierRef.current = null;
      const attempt = owner.current;
      if (attempt) {
        attempt.wakeLock.release();
        attempt.presentation = false;
        attempt.stopped = true;
        attempt.unsubscribe();
        clearRunningProjectExport(attempt.receiptId);
      }
    };
  }, [destination, projectId]);

  // Stop Export for one attempt: the project page's button and Activity's row both land here.
  const stopAttempt = (attempt: ExportOwner) => {
    if (owner.current !== attempt || !attempt.pending || !attempt.current() || attempt.stopped) return;
    attempt.stopped = true;
    attempt.paceSamples = [];
    attempt.view = { ...attempt.view, phase: 'stopping', pace: null };
    setView(attempt.view);
    publishRunning(attempt);
  };
  // Mirrors a pending, presented attempt's counts into Activity; memory only.
  const publishRunning = (attempt: ExportOwner) => {
    if (!attempt.pending || !attempt.presentation) return;
    publishRunningProjectExport({ id: attempt.receiptId, projectId: attempt.view.projectId, projectCreatedAt: attempt.createdAt,
      processed: attempt.view.processed, total: attempt.view.total, stopping: attempt.view.phase === 'stopping',
      stop: () => stopAttempt(attempt) });
  };

  const run = async (project: Pick<LibraryProject, 'id' | 'name' | 'createdAt'>, scope: string,
    documents: readonly LibraryDocumentRef[], deps: ProjectExportDeps, reservation: ProjectExportReservation,
    onProgress?: (done: number) => void, recordHold?: ProjectExportRecordHold,
    onSettled?: (settled: SettledProjectExport) => void): Promise<ProjectBatchExportOutcome | null> => {
    const { id: targetId, name: targetName, createdAt } = project;
    if (!mounted.current || owner.current?.pending || documents.length === 0 || !reservation.current()
      || useCreativeStudioLayoutStore.getState().open
      || !editorSurface(destination, useEditorStore.getState()) || !librarySurface(destination, targetId, useLibraryStore.getState())) return null;
    const sheet = destination === 'dock' ? hostRef.current?.closest('[data-narrow-panel-sheet]') : null;
    if (sheet && sheet.getAttribute('data-narrow-panel-sheet') !== 'open') return null;
    const liveProject = useLibraryStore.getState().projects.find(entry => entry.id === targetId);
    if (!liveProject || liveProject.createdAt !== createdAt) return null;
    owner.current?.unsubscribe();
    // Source witnesses omit thumbnails and versions; the native resolver still receives its original ref.
    let captured = documents.map(ref => ({ id: ref.id, title: ref.title, width: ref.width, height: ref.height,
      layerCount: ref.layerCount, thumbnail: null, addedAt: ref.addedAt, revisionAtAdd: ref.revisionAtAdd, source: { ...ref.source } }));
    const unavailable = new Set<string>();
    const sourceChecks = new Map<string, Promise<void>>();
    let workCurrent: (() => boolean) | null = reservation.current;
    // Counts seen by the export itself, kept even after this view stops presenting progress.
    let settledCounts = { requested: 0, failed: 0, skippedExisting: 0 };
    let receiptRecorded = false;
    const receiptId = newProjectExportReceiptId();
    // Finishing a folder export that broke off: a photo "Skip it" finds there was written by that export, so it counts as delivered.
    const newest = readLastProjectExport({ projectId: targetId, projectCreatedAt: createdAt });
    const brokenOffAt = newest?.outcome === 'interrupted' && newest.delivery === 'folder' && deps.delivery?.kind === 'folder' ? newest.at : null;
    // Head witnesses as the export started; settlement records only the photos it delivered.
    const deliveryHeads = captureDeliveryHeads(documents);
    // The record of which files went out (ADR 0307): a tee on the export's own hand-offs, streamed for folder exports
    // so a closed browser still leaves durable `exported` rows naming the photos already saved.
    const recordDb = () => import('@/lib/automation/project/record/projectRecordHandle').then(m => m.projectRecord());
    const projectKey = { projectId: targetId, projectCreatedAt: createdAt };
    const folderName = deps.delivery?.folderName;
    const contentAtStart = exportContentKeysFromRecord(recordDb)(projectKey, documents).catch(() => new Map<string, string | null>());
    const stream = deps.delivery?.kind === 'folder' && !recordHold
      ? createExportRecordStream({
        port: recordDb,
        project: projectKey,
        receiptId,
        contentKeys: contentAtStart,
        onFlushed: delivered => {
          void recordProjectDeliveryHeads({ projectId: targetId, projectCreatedAt: createdAt, receiptId, at: Date.now(), heads: deliveryHeads, delivered });
        },
      })
      : null;
    const tee = teeProjectExport(deps, undefined, undefined, stream?.push);
    const onPageHide = () => {
      if (!stream) return;
      void stream.flush();
      const unrecorded = [...stream.seenIds].filter(id => !stream.writtenIds.has(id));
      if (unrecorded.length > 0) {
        leaveProjectDeliveryHeads({ projectId: targetId, projectCreatedAt: createdAt, receiptId, at: Date.now(), heads: deliveryHeads, delivered: unrecorded });
      }
    };
    if (stream && typeof window !== 'undefined') window.addEventListener('pagehide', onPageHide);
    const projectPhotoIds = liveProject.documents.map(ref => ref.id);
    // Written now, or held for an archive saved later (several presets in one ZIP); built now either way.
    const record = (write: () => void, receipt?: ProjectExportReceipt) => { if (recordHold) recordHold.hold(write, receipt); else write(); };
    const writeRecord = (outcome: 'completed' | 'stopped' | 'unconfirmed', result: ControlledProjectExportResult | null) => record(() => {
      stream?.close();
      void writeExportRecord({ port: recordDb, project: projectKey, receiptId, destination: deps.delivery?.kind ?? 'downloads', outcome,
        projectPhotoIds, askedIds: documents.map(ref => ref.id), result, tee, contentKeys: contentAtStart,
        ...(stream ? { alreadyWritten: stream.writtenIds } : {}) });
    });
    // One local receipt per attempt, written at settlement and before any departure return.
    const recordReceipt = (outcome: ProjectExportActivityOutcome, counts: { requested: number; skippedExisting?: number; failed: number; unrequested: number }) => {
      if (receiptRecorded) return null;
      receiptRecorded = true;
      const receipt: ProjectExportReceipt = { id: receiptId, projectId: targetId, projectCreatedAt: createdAt, at: Date.now(),
        delivery: deps.delivery?.kind ?? 'downloads', total: documents.length, outcome, ...counts };
      record(() => { recordProjectExportReceipt(receipt); }, receipt);
      return receipt;
    };
    let reportProgress = onProgress;
    // The last name handed to Downloads, for the saved line's Show in Finder; a folder delivery never sets it.
    let lastDownloadName = null as string | null;
    const teed = tee.deps;
    const runDeps: ProjectExportDeps = teed.download
      ? { ...teed, download: async (file: File, fileName: string) => { await teed.download?.(file, fileName); lastDownloadName = fileName; } }
      : teed;
    // A ZIP saved by this run (not held for a later archive) lands in Downloads under the project's name.
    if (deps.delivery?.kind === 'zip' && !recordHold) lastDownloadName = `${batchExportBaseName(targetName)}.zip`;
    const attempt: ExportOwner = {
      pending: true, presentation: true, stopped: false, unsubscribe: () => {}, current: () => false,
      view: { projectId: targetId, projectName: targetName, scope, ...(recordHold ? { presetBatch: true as const } : {}),
        total: captured.length, processed: 0, requested: 0, failed: 0, current: null, delivery: deps.delivery?.kind, ...(folderName ? { folderName } : {}), phase: 'running',
        unrequested: captured.length, pace: null },
      paceSamples: [{ at: Date.now(), processed: 0 }],
      wakeLock: createRunWakeLock(),
      receiptId, createdAt,
    };
    owner.current = attempt;
    // A new export here replaces the last one's done marker and notice.
    notifierRef.current?.clear();
    const noticeAway = (ending: { outcome: 'completed' | 'stopped' | 'unconfirmed'; exported: number; toCheck: number }) => {
      // The progress leaves the tab title before the done marker goes on it.
      clearRunningProjectExport(receiptId);
      if (mounted.current) awayNotifier().notify(`export-${receiptId}`, { kind: 'export', ...ending }, targetName, () => {
        // Runs at click time and reads stores only; a deleted project leaves the window as it was.
        if (!useLibraryStore.getState().projects.some(entry => entry.id === targetId)) return;
        openProjectHub({ section: 'projects', projectId: targetId });
      });
    };
    const retire = () => {
      attempt.presentation = false;
      attempt.stopped = true;
      attempt.unsubscribe();
      clearRunningProjectExport(receiptId);
      if (mounted.current && owner.current === attempt) setView(null);
    };
    let inspectedProject: WeakRef<LibraryProject> | null = null;
    const inspectSources = (library: ReturnType<typeof useLibraryStore.getState>) => {
      const live = library.projects.find(entry => entry.id === targetId);
      if (!live || live.createdAt !== createdAt) { retire(); return; }
      if (captured.length === 0 || inspectedProject?.deref() === live) return;
      inspectedProject = new WeakRef(live);
      const byId = new Map(live.documents.map(ref => [ref.id, ref]));
      for (const ref of captured) {
        const { id } = ref;
        if (unavailable.has(id)) continue;
        const matches = sourceMatches(ref, byId.get(id));
        if (typeof matches === 'boolean') {
          if (!matches) unavailable.add(id);
          continue;
        }
        // Every observed replacement can revoke the witness, including one that briefly appeared.
        const check = Promise.all([sourceChecks.get(id), matches]).then(([, same]) => {
          if (attempt.pending && !same) unavailable.add(id);
          if (sourceChecks.get(id) === check) sourceChecks.delete(id);
        });
        sourceChecks.set(id, check);
      }
    };
    const observer = sheet ? new MutationObserver(records => {
      if (records.some(record => record.oldValue !== 'open') || sheet.getAttribute('data-narrow-panel-sheet') !== 'open') retire();
    }) : null;
    if (observer && sheet) observer.observe(sheet, { attributes: true, attributeFilter: ['data-narrow-panel-sheet'], attributeOldValue: true });
    attempt.current = () => {
      const records = observer?.takeRecords() ?? [];
      if (!mounted.current || owner.current !== attempt || !attempt.presentation) return false;
      if (records.some(record => record.oldValue !== 'open') || (sheet && sheet.getAttribute('data-narrow-panel-sheet') !== 'open')
        || useCreativeStudioLayoutStore.getState().open
        || (attempt.pending && !workCurrent?.()) || !editorSurface(destination, useEditorStore.getState())
        || !librarySurface(destination, targetId, useLibraryStore.getState())) { retire(); return false; }
      inspectSources(useLibraryStore.getState());
      return attempt.presentation;
    };
    const unsubscribeLibrary = useLibraryStore.subscribe((next, previous) => {
      if (!librarySurface(destination, targetId, previous) || !librarySurface(destination, targetId, next)) { retire(); return; }
      if (next.projects !== previous.projects) { inspectSources(previous); inspectSources(next); }
      attempt.current();
    });
    const unsubscribeEditor = useEditorStore.subscribe((next, previous) => {
      if (!editorSurface(destination, next) || !editorSurface(destination, previous)
        || (destination === 'dock' && next.showPanels !== previous.showPanels)) retire();
      else attempt.current();
    });
    const unsubscribeStudio = useCreativeStudioLayoutStore.subscribe((next, previous) => {
      if (previous.open || next.open || useCreativeStudioLayoutStore.getState().open) retire();
      else attempt.current();
    });
    attempt.unsubscribe = () => { unsubscribeLibrary(); unsubscribeEditor(); unsubscribeStudio(); observer?.disconnect(); };
    setView(attempt.view);
    publishRunning(attempt);
    // The receipt this export leaves if its tab closes. A ZIP saves nothing until it ends, and in a several-preset batch
    // a photo counts only once every preset wrote it, so neither ever claims a photo here.
    const beginInFlight = () => beginProjectExportInFlight({ id: receiptId, projectId: targetId, projectCreatedAt: createdAt,
      delivery: deps.delivery?.kind ?? 'downloads', total: documents.length });
    const inFlight = recordHold ? null : beginInFlight();
    recordHold?.inFlight?.(beginInFlight);
    attempt.wakeLock.acquire();
    try {
      const result = await runControlledProjectExport(documents.slice(), runDeps, {
        current: () => attempt.current() && !attempt.stopped,
        sourceCurrent: ref => !unavailable.has(ref.id),
        pendingSourceCheck: ref => sourceChecks.get(ref.id),
        sourceChangedReason: COPY.sourceChanged,
        progress: ({ finishing, ...progress }) => {
          const skipped = progress.skippedExisting ?? 0;
          settledCounts = { requested: progress.requested, failed: progress.failed, skippedExisting: skipped };
          inFlight?.update({
            requested: deps.delivery?.kind === 'zip' ? 0 : progress.requested,
            failed: progress.failed,
            ...(skipped > 0 ? { skippedExisting: skipped } : {}),
          });
          if (!attempt.current()) return;
          const running = !attempt.stopped;
          if (running && isExportFinishing(attempt.view.pace) && !finishing) return;
          if (running && finishing) {
            // Saving the archive: no pace, no time left, and the marker holds until the result.
            attempt.paceSamples = [];
            attempt.view = { ...attempt.view, ...progress, phase: 'running', pace: { finishing } };
            setView(attempt.view);
            publishRunning(attempt);
            reportProgress?.(progress.processed);
            return;
          }
          attempt.paceSamples = running ? addExportPaceSample(attempt.paceSamples, Date.now(), progress.processed) : [];
          attempt.view = { ...attempt.view, ...progress, phase: running ? 'running' : 'stopping',
            pace: running ? exportPace(attempt.paceSamples, progress.total) : null };
          setView(attempt.view);
          publishRunning(attempt);
          reportProgress?.(progress.processed);
        },
      });
      // Before any departure return: files already written stay written when the person has left the page.
      onSettled?.({ receiptId, result, delivered: deliveredPhotoIds(documents, result) });
      const skippedExisting = result.summary.failed.filter(item => item.skippedExisting).length;
      const realFailures = result.summary.failed.filter(item => !item.skippedExisting);
      const realFailed = realFailures.length;
      const receipt = recordReceipt(result.termination, {
        requested: result.summary.succeeded,
        ...(skippedExisting > 0 ? { skippedExisting } : {}),
        failed: realFailed,
        unrequested: result.unrequested,
      });
      if (recordHold && receipt) {
        recordHold.capture?.({
          receipt, deliveryHeads, port: recordDb, project: projectKey, projectPhotoIds,
          askedIds: documents.map(ref => ref.id), tee, contentKeys: contentAtStart, result,
        });
      } else {
        const alreadyThere = new Set(brokenOffAt === null ? [] : result.summary.failed.flatMap(item => item.skippedExisting ? [item.id] : []));
        const delivered = [...deliveredPhotoIds(documents, result),
          ...documents.filter(ref => alreadyThere.has(ref.id) && !(ref.versions ?? []).some(version => version.savedAt > brokenOffAt!)).map(ref => ref.id)];
        if (delivered.length > 0) {
          const heads = { projectId: targetId, projectCreatedAt: createdAt, receiptId, at: Date.now(), heads: deliveryHeads, delivered };
          record(() => { sayIfMarksAreNotSaved(recordProjectDeliveryHeads(heads)); });
        }
        writeRecord(result.termination, result);
      }
      noticeAway({ outcome: result.termination, exported: result.summary.succeeded, toCheck: realFailed });
      if (!attempt.current()) return null;
      const failure = realFailures[0];
      const savedName = result.termination === 'completed' && !result.manifestIssue && result.summary.succeeded > 0
        ? lastDownloadName : null;
      attempt.view = { ...attempt.view, current: null, processed: result.processed, requested: result.summary.succeeded,
        failed: realFailed, ...(skippedExisting > 0 ? { skippedExisting } : {}), unrequested: result.unrequested, phase: result.termination, pace: null,
        ...(failure ? { firstFailure: failure.reason === COPY.sourceChanged
          ? COPY.failure(failure.title.slice(0, 256), COPY.sourceChanged)
          : batchExportFirstFailureDetail(failure.title, failure.reason, failure.storageFull, deps.delivery?.kind, failure.authored) } : {}),
        ...(savedName ? { saved: { count: result.summary.succeeded, fileName: savedName } } : {}) };
      setView(attempt.view);
      return { ...result, current: attempt.current, ...(folderName ? { folderName } : {}) };
    } catch {
      // No outcome came back: the receipt says unconfirmed and keeps only the counts the export reported.
      const { requested, failed, skippedExisting } = settledCounts;
      onSettled?.({ receiptId, result: null, delivered: [] });
      const receipt = recordReceipt('unconfirmed', {
        requested, ...(skippedExisting > 0 ? { skippedExisting } : {}), failed,
        unrequested: Math.max(0, documents.length - requested - skippedExisting - failed),
      });
      if (recordHold && receipt) {
        recordHold.capture?.({
          receipt, deliveryHeads, port: recordDb, project: projectKey, projectPhotoIds,
          askedIds: documents.map(ref => ref.id), tee, contentKeys: contentAtStart, result: null,
        });
      } else {
        writeRecord('unconfirmed', null);
      }
      noticeAway({ outcome: 'unconfirmed', exported: requested, toCheck: failed });
      if (attempt.current()) {
        attempt.view = { ...attempt.view, phase: 'unconfirmed', current: null, pace: null,
          firstFailure: projectBatchExportUnconfirmedDetail(deps.delivery?.kind) };
        setView(attempt.view);
      }
      return null;
    } finally {
      attempt.pending = false;
      stream?.close();
      if (stream && typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide);
      inFlight?.end();
      clearRunningProjectExport(receiptId);
      attempt.wakeLock.release();
      attempt.paceSamples = [];
      // Settlement drops captured sources and handles; only the scalar receipt remains.
      captured = [];
      unavailable.clear();
      sourceChecks.clear();
      workCurrent = null;
      reportProgress = undefined;
    }
  };

  const presented = owner.current;
  const stop = () => {
    const attempt = owner.current;
    if (attempt !== presented || !attempt) return;
    stopAttempt(attempt);
  };
  const dismiss = () => {
    const attempt = owner.current;
    if (!attempt || attempt.pending) return;
    attempt.presentation = false;
    attempt.unsubscribe();
    owner.current = null;
    if (mounted.current) setView(null);
  };
  return { run, stop, dismiss, hostRef, view };
}

// The project page's Export Photos window loads when the panel asks for an export, not with the panel.
const ProjectPanelExport = retryableSurface(async () => ({ default: (await import('./ProjectPanelExport')).ProjectPanelExport }),
  'Export Photos', 'dialog', { widthClass: 'w-[min(640px,calc(100vw-2rem))]', rows: 6, title: null });

export type StartProjectPanelExport = (run: Pick<ConfiguredBatchExportInput, 'resolveDocumentFile' | 'request'> & { readonly say: (summary: string) => void }) => Promise<unknown>;

/** The Projects panel's export: `ask` opens the project page's Export Photos window and gives what it settled on, ready to start, or null. */
export function useProjectPanelExport() {
  const workflow = useProjectBatchExportWorkflow('dock');
  const [asked, setAsked] = useState<{ readonly project: LibraryProject; readonly settle: (review: ConfirmedBatchExportReview | null) => void } | null>(null);
  const ask = async (project: LibraryProject): Promise<StartProjectPanelExport | null> => {
    const review = await new Promise<ConfirmedBatchExportReview | null>(resolve => {
      setAsked({ project, settle: answer => { setAsked(null); resolve(answer); } });
    });
    return review && (async ({ say, ...run }) => {
      const { runConfiguredBatchExport } = await import('./batch-export-review-lazy/batchExportDelivery');
      return runConfiguredBatchExport({ ...review, ...review.parts, ...run, project, refs: review.documents, runBatch: workflow.run,
        ...(review.parts ? {} : { onPresetsSettled: say }), onOverFileSizeCap: say, onSavedPicturesUsed: say, onFilesStayed: say });
    });
  };
  const dialog = asked && createElement(Suspense, { fallback: null },
    createElement(ProjectPanelExport, { key: asked.project.id, project: asked.project, onSettle: asked.settle, onLoadClose: () => asked.settle(null) }));
  return { ...workflow, ask, dialog };
}
