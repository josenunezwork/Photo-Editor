import { useLayoutEffect, useRef, useState } from 'react';
import { batchExportFirstFailureDetail } from '@/lib/library/batchExportCopy';
import { runControlledProjectExport, type ControlledProjectExportProgress, type ControlledProjectExportResult, type ProjectExportDeliveryKind, type ProjectExportDeps } from '@/lib/library/batchExport';
import { batchExportBaseName } from '@/lib/library/batchExportNames';
import { exportContentKeysFromRecord, writeExportRecord } from '@/lib/library/exportRecord/exportRecordWriter';
import { teeProjectExport } from '@/lib/library/exportRecord/exportTee';
import { captureDeliveryHeads, deliveredPhotoIds, recordProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { newProjectExportReceiptId, recordProjectExportReceipt, type ProjectExportActivityOutcome, type ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { createRunWakeLock, type RunWakeLock } from '@/lib/platform/runWakeLock';
import { browserRunFinishEnvironment, createRunFinishNotifier, type RunFinishNotifier } from '@/lib/platform/runFinishNotice';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { openProjectHub } from '@/lib/shell/projectHub';
import { PROJECT_BATCH_EXPORT_COPY as COPY, projectBatchExportUnconfirmedDetail } from './projectBatchExportCopy';
import { addExportPaceSample, exportPace, isExportFinishing, type ExportFinishing, type ExportPace, type ExportPaceSample } from './projectBatchExportPace';

type Destination = 'detail' | 'dock' | 'ask';
export interface ProjectExportReservation { current: () => boolean; }
export interface ProjectBatchExportView extends Omit<ControlledProjectExportProgress, 'finishing'> {
  projectId: string;
  projectName: string;
  scope: string;
  phase: 'running' | 'stopping' | 'completed' | 'stopped' | 'unconfirmed';
  unrequested: number;
  firstFailure?: string;
  delivery?: ProjectExportDeliveryKind;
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
}
/**
 * Holds the export receipts and delivered-photo records of exports that write into one archive saved later. Each
 * record is built when its export settles (same contents and time as an unheld one) and written only by `release`,
 * once the archive is saved; `drop` forgets them when it is not.
 */
export interface ProjectExportRecordHold {
  /** `receipt` is passed with an export receipt's write, so a dropped archive can still say it was tried. */
  hold: (write: () => void, receipt?: ProjectExportReceipt) => void;
  release: () => void;
  drop: () => void;
  /** Every export receipt held since the last release or drop, oldest first (one per preset that settled). */
  receipts: () => readonly ProjectExportReceipt[];
}
export function createProjectExportRecordHold(): ProjectExportRecordHold {
  let pending: (() => void)[] = [];
  let receipts: ProjectExportReceipt[] = [];
  return {
    hold: (write, receipt) => {
      pending.push(write);
      if (receipt) receipts.push(receipt);
    },
    release: () => {
      const writes = pending;
      pending = [];
      receipts = [];
      for (const write of writes) write();
    },
    drop: () => { pending = []; receipts = []; },
    receipts: () => receipts,
  };
}
/**
 * A several-preset ZIP dropped before its archive was saved: the held records are forgotten (nothing was delivered,
 * so no photo is recorded as delivered), and one receipt with nothing requested takes their place, so Activity still
 * shows the export was tried. `outcome` is how it ended: 'stopped' (Stop, or the request was withdrawn) or
 * 'unconfirmed' (a preset gave no outcome), as a one-preset ZIP would record. Records nothing when no export
 * settled into the hold.
 */
export function recordDroppedArchiveReceipt(recordHold: ProjectExportRecordHold, outcome: 'stopped' | 'unconfirmed'): void {
  const first = recordHold.receipts()[0] ?? null;
  recordHold.drop();
  if (!first) return;
  recordProjectExportReceipt({ ...first, id: newProjectExportReceiptId(), at: Date.now(), outcome,
    requested: 0, failed: 0, unrequested: first.total });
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
}

function editorSurface(destination: Destination, editor: ReturnType<typeof useEditorStore.getState>): boolean {
  if (destination === 'ask') return true;
  return destination === 'detail' ? editor.hubOpen
    : !editor.hubOpen && editor.experienceMode === 'pro' && !editor.zenMode && !editor.collapsedPanels.project;
}
function librarySurface(destination: Destination, projectId: string, library: ReturnType<typeof useLibraryStore.getState>): boolean {
  if (destination === 'ask') return library.cullRequest === null && library.projectAutomationProjectId === null;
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
      }
    };
  }, [destination, projectId]);

  const run = async (project: Pick<LibraryProject, 'id' | 'name' | 'createdAt'>, scope: string,
    documents: readonly LibraryDocumentRef[], deps: ProjectExportDeps, reservation: ProjectExportReservation,
    onProgress?: (done: number) => void, recordHold?: ProjectExportRecordHold): Promise<ProjectBatchExportOutcome | null> => {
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
    let settledCounts = { requested: 0, failed: 0 };
    let receiptRecorded = false;
    const receiptId = newProjectExportReceiptId();
    // Head witnesses as the export started; settlement records only the photos it delivered.
    const deliveryHeads = captureDeliveryHeads(documents);
    // The record of which files went out (ADR 0307): a tee on the export's own hand-offs, written after it settles.
    const recordDb = () => import('@/lib/automation/project/record/projectRecordHandle').then(m => m.projectRecord());
    const projectKey = { projectId: targetId, projectCreatedAt: createdAt };
    const tee = teeProjectExport(deps);
    const contentAtStart = exportContentKeysFromRecord(recordDb)(projectKey, documents).catch(() => new Map<string, string | null>());
    const projectPhotoIds = liveProject.documents.map(ref => ref.id);
    // Written now, or held for an archive saved later (several presets in one ZIP); built now either way.
    const record = (write: () => void, receipt?: ProjectExportReceipt) => { if (recordHold) recordHold.hold(write, receipt); else write(); };
    const writeRecord = (outcome: 'completed' | 'stopped' | 'unconfirmed', result: ControlledProjectExportResult | null) => record(() => {
      void writeExportRecord({ port: recordDb, project: projectKey, receiptId, destination: deps.delivery?.kind ?? 'downloads', outcome,
        projectPhotoIds, askedIds: documents.map(ref => ref.id), result, tee, contentKeys: contentAtStart });
    });
    // One local receipt per attempt, written at settlement and before any departure return.
    const recordReceipt = (outcome: ProjectExportActivityOutcome, counts: { requested: number; failed: number; unrequested: number }) => {
      if (receiptRecorded) return;
      receiptRecorded = true;
      const receipt: ProjectExportReceipt = { id: receiptId, projectId: targetId, projectCreatedAt: createdAt, at: Date.now(),
        delivery: deps.delivery?.kind ?? 'downloads', total: documents.length, outcome, ...counts };
      record(() => { recordProjectExportReceipt(receipt); }, receipt);
    };
    let reportProgress = onProgress;
    // The last name handed to Downloads, for the saved line's Show in Finder; a folder delivery never sets it.
    let lastDownloadName = null as string | null;
    const teed = tee.deps;
    const runDeps: ProjectExportDeps = teed.download
      ? { ...teed, download: (file: File, fileName: string) => { teed.download?.(file, fileName); lastDownloadName = fileName; } }
      : teed;
    // A ZIP saved by this run (not held for a later archive) lands in Downloads under the project's name.
    if (deps.delivery?.kind === 'zip' && !recordHold) lastDownloadName = `${batchExportBaseName(targetName)}.zip`;
    const attempt: ExportOwner = {
      pending: true, presentation: true, stopped: false, unsubscribe: () => {}, current: () => false,
      view: { projectId: targetId, projectName: targetName, scope, total: captured.length,
        processed: 0, requested: 0, failed: 0, current: null, delivery: deps.delivery?.kind, phase: 'running', unrequested: captured.length, pace: null },
      paceSamples: [{ at: Date.now(), processed: 0 }],
      wakeLock: createRunWakeLock(),
    };
    owner.current = attempt;
    // A new export here replaces the last one's done marker and notice.
    notifierRef.current?.clear();
    const noticeAway = (ending: { outcome: 'completed' | 'stopped' | 'unconfirmed'; exported: number; toCheck: number }) => {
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
    attempt.wakeLock.acquire();
    try {
      const result = await runControlledProjectExport(documents.slice(), runDeps, {
        current: () => attempt.current() && !attempt.stopped,
        sourceCurrent: ref => !unavailable.has(ref.id),
        pendingSourceCheck: ref => sourceChecks.get(ref.id),
        sourceChangedReason: COPY.sourceChanged,
        progress: ({ finishing, ...progress }) => {
          settledCounts = { requested: progress.requested, failed: progress.failed };
          if (!attempt.current()) return;
          const running = !attempt.stopped;
          if (running && isExportFinishing(attempt.view.pace) && !finishing) return;
          if (running && finishing) {
            // Saving the archive: no pace, no time left, and the marker holds until the result.
            attempt.paceSamples = [];
            attempt.view = { ...attempt.view, ...progress, phase: 'running', pace: { finishing } };
            setView(attempt.view);
            reportProgress?.(progress.processed);
            return;
          }
          attempt.paceSamples = running ? addExportPaceSample(attempt.paceSamples, Date.now(), progress.processed) : [];
          attempt.view = { ...attempt.view, ...progress, phase: running ? 'running' : 'stopping',
            pace: running ? exportPace(attempt.paceSamples, progress.total) : null };
          setView(attempt.view);
          reportProgress?.(progress.processed);
        },
      });
      recordReceipt(result.termination, { requested: result.summary.succeeded, failed: result.summary.failed.length, unrequested: result.unrequested });
      const delivered = deliveredPhotoIds(documents, result);
      if (delivered.length > 0) {
        const heads = { projectId: targetId, projectCreatedAt: createdAt, receiptId, at: Date.now(), heads: deliveryHeads, delivered };
        record(() => { recordProjectDeliveryHeads(heads); });
      }
      writeRecord(result.termination, result);
      noticeAway({ outcome: result.termination, exported: result.summary.succeeded, toCheck: result.summary.failed.length });
      if (!attempt.current()) return null;
      const failure = result.summary.failed[0];
      const savedName = result.termination === 'completed' && !result.manifestIssue && result.summary.succeeded > 0
        ? lastDownloadName : null;
      attempt.view = { ...attempt.view, current: null, processed: result.processed, requested: result.summary.succeeded,
        failed: result.summary.failed.length, unrequested: result.unrequested, phase: result.termination, pace: null,
        ...(failure ? { firstFailure: failure.reason === COPY.sourceChanged
          ? COPY.failure(failure.title.slice(0, 256), COPY.sourceChanged)
          : batchExportFirstFailureDetail(failure.title, failure.reason, failure.storageFull, deps.delivery?.kind, failure.authored) } : {}),
        ...(savedName ? { saved: { count: result.summary.succeeded, fileName: savedName } } : {}) };
      setView(attempt.view);
      return { ...result, current: attempt.current };
    } catch {
      // No outcome came back: the receipt says unconfirmed and keeps only the counts the export reported.
      const { requested, failed } = settledCounts;
      recordReceipt('unconfirmed', { requested, failed, unrequested: Math.max(0, documents.length - requested - failed) });
      writeRecord('unconfirmed', null);
      noticeAway({ outcome: 'unconfirmed', exported: requested, toCheck: failed });
      if (attempt.current()) {
        attempt.view = { ...attempt.view, phase: 'unconfirmed', current: null, pace: null,
          firstFailure: projectBatchExportUnconfirmedDetail(deps.delivery?.kind) };
        setView(attempt.view);
      }
      return null;
    } finally {
      attempt.pending = false;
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
    if (attempt !== presented || !attempt?.pending || !attempt.current() || attempt.stopped) return;
    attempt.stopped = true;
    attempt.paceSamples = [];
    attempt.view = { ...attempt.view, phase: 'stopping', pace: null };
    setView(attempt.view);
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
