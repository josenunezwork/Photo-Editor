import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { DownloadNotSavedError, saveToDownloads } from '@/lib/export/saveToDownloads';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { loadProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import type { ProjectArchiveReceiptDialogProps } from '@/ui/projects/organization-lazy/ProjectArchiveReceiptDialog';
import { captureProjectArchiveReceipt, type ProjectArchiveReceipt } from './projectArchiveReceiptModel';
import type { ProjectBackupStartDialogProps } from '@/ui/projects/organization-lazy/ProjectBackupStartDialog';
import { PROJECT_ARCHIVE_RECEIPT_COPY as COPY } from './projectArchiveReceiptCopy';
import { PROJECT_BACKUP_COPY } from './projectBackupCopy';

type Reservation = { current: () => boolean; finish: () => void };
type Presentation = { kind: 'start'; Body: ComponentType<ProjectBackupStartDialogProps>; progress: ProjectBackupStartDialogProps['progress']; opener: HTMLButtonElement }
  | { kind: 'delivery' }
  | { kind: 'details'; loading: boolean; Body: ComponentType<ProjectArchiveReceiptDialogProps> | null };
interface ArchiveView { receipt: ProjectArchiveReceipt | null; busy: boolean; presentation: Presentation | null }
interface ArchiveVisit { active: boolean; projectId: string; createdAt: number; view: ArchiveView }
interface ArchiveAttempt { visit: ArchiveVisit; bytes: Blob | null; saving?: boolean; reservation: Reservation | null; opener: HTMLButtonElement | null }
const EMPTY_VIEW: ArchiveView = { receipt: null, busy: false, presentation: null };

function detailCurrent(visit: ArchiveVisit): boolean {
  const library = useLibraryStore.getState();
  return visit.active && useEditorStore.getState().hubOpen && !useCreativeStudioLayoutStore.getState().open
    && library.hubSection === 'projects' && library.hubProjectId === visit.projectId
    && library.cullRequest === null && library.projectAutomationProjectId === null
    && library.projects.find(project => project.id === visit.projectId)?.createdAt === visit.createdAt;
}

/** One Detail visit owns one scalar receipt. Only its open delivery attempt may retain prepared bytes. */
export function useProjectArchiveWorkflow(projectId: string, createdAt: number, ports: {
  reserveWork: () => Reservation | null;
  showFailure: (message: string) => void;
}) {
  const visitRef = useRef<ArchiveVisit | null>(null);
  const attemptRef = useRef<ArchiveAttempt | null>(null);
  const portsRef = useRef(ports);
  portsRef.current = ports;
  const [view, setView] = useState<ArchiveView>(EMPTY_VIEW);

  useLayoutEffect(() => {
    let visit: ArchiveVisit | null = null;
    setView(EMPTY_VIEW);
    const retire = (publish: boolean) => {
      const retired = visit;
      if (!retired) return;
      visit = null;
      retired.active = false;
      retired.view = EMPTY_VIEW;
      const attempt = attemptRef.current;
      if (attempt?.visit === retired) {
        attempt.bytes = null; attempt.opener = null; attempt.reservation?.finish(); attempt.reservation = null; attemptRef.current = null;
      }
      if (visitRef.current === retired) {
        visitRef.current = null;
        if (publish) setView(EMPTY_VIEW);
      }
    };
    const syncVisit = () => {
      if (visit && !detailCurrent(visit)) retire(true);
      if (visit) return;
      const fresh: ArchiveVisit = { active: true, projectId, createdAt, view: EMPTY_VIEW };
      if (!detailCurrent(fresh)) return;
      visit = fresh;
      visitRef.current = fresh;
      setView(EMPTY_VIEW);
    };
    // Observers outlive a retired visit; re-entry owns a new object, never the old attempt.
    const offLibrary = useLibraryStore.subscribe(syncVisit);
    const offEditor = useEditorStore.subscribe(syncVisit);
    const offStudio = useCreativeStudioLayoutStore.subscribe(syncVisit);
    syncVisit();
    return () => { offLibrary(); offEditor(); offStudio(); retire(false); };
  }, [projectId, createdAt]);

  const currentVisit = () => {
    const visit = visitRef.current;
    return visit && detailCurrent(visit) ? visit : null;
  };
  const publish = (visit: ArchiveVisit, next: ArchiveView) => {
    if (visitRef.current !== visit || !detailCurrent(visit)) return;
    visit.view = next; setView(next);
  };
  const releaseBytes = () => {
    const attempt = attemptRef.current;
    if (!attempt) return;
    attempt.bytes = null; attempt.opener = null; attemptRef.current = null;
  };
  const close = () => {
    const visit = currentVisit();
    if (!visit) return;
    const attempt = attemptRef.current;
    if (visit.view.busy) {
      // Only the start dialog can close on a working backup: it stops it, and nothing was saved.
      if (visit.view.presentation?.kind !== 'start' || !attempt) return;
      attempt.reservation?.finish();
      attempt.reservation = null;
    }
    releaseBytes();
    publish(visit, { ...visit.view, busy: false, presentation: null });
  };
  const request = async (shown: ProjectArchiveReceipt) => {
    const visit = currentVisit();
    const attempt = attemptRef.current;
    if (!visit || !attempt || attempt.visit !== visit || visit.view.receipt !== shown || !attempt.bytes || attempt.saving || shown.includedCount === 0) return;
    attempt.saving = true;
    let requestStatus: ProjectArchiveReceipt['requestStatus'];
    try {
      await saveToDownloads(attempt.bytes, shown.filename);
      requestStatus = 'requested';
    } catch (error) {
      requestStatus = 'uncertain';
      if (error instanceof DownloadNotSavedError) portsRef.current.showFailure(error.message);
    }
    attempt.saving = false;
    if (currentVisit() === visit && visit.view.receipt === shown) publish(visit, { ...visit.view, receipt: { ...shown, requestStatus } });
  };
  /** Opens the dialog that says what the file will hold; {@link start} makes it. */
  const begin = async (opener: HTMLButtonElement) => {
    const visit = currentVisit();
    if (!visit || visit.view.busy || visit.view.presentation?.kind === 'delivery') return;
    releaseBytes();
    try {
      const { ProjectBackupStartDialog } = await import('@/ui/projects/organization-lazy/ProjectBackupStartDialog');
      if (currentVisit() !== visit || visit.view.busy) return;
      rememberDialogOpener(opener);
      publish(visit, { ...visit.view, presentation: { kind: 'start', Body: ProjectBackupStartDialog, progress: null, opener } });
    } catch {
      if (currentVisit() === visit) portsRef.current.showFailure(PROJECT_BACKUP_COPY.startFailed);
    }
  };
  const start = async (project: LibraryProject) => {
    const visit = currentVisit();
    const shown = visit?.view.presentation;
    if (!visit || visit.view.busy || shown?.kind !== 'start'
      || project.id !== visit.projectId || project.createdAt !== visit.createdAt || !project.documents.length) return;
    const reservation = portsRef.current.reserveWork();
    if (!reservation) return;
    releaseBytes();
    const attempt: ArchiveAttempt = { visit, bytes: null, reservation, opener: shown.opener };
    attemptRef.current = attempt;
    const report = (done: number, total: number) => {
      if (current()) publish(visit, { ...visit.view, busy: true, presentation: { ...shown, progress: { done, total } } });
    };
    const current = () => attemptRef.current === attempt && visitRef.current === visit
      && detailCurrent(visit) && reservation.current();
    report(0, 0);
    try {
      const [{ buildProjectArchiveWithManifest, projectRecordFieldsLeftOut }, { readProjectBackupExtras }] = await Promise.all([
        import('@/lib/project/projectArchive'), import('./projectBackupDetails')]);
      if (!current()) return;
      const extras = await readProjectBackupExtras(project.id);
      if (!current()) return;
      const built = await buildProjectArchiveWithManifest(project, {
        loadSnapshot: tileDocumentId => current() ? loadProjectDocumentSnapshot(tileDocumentId, Infinity) : Promise.resolve(null),
        resolveHandleFile: async ref => {
          if (!current()) return null;
          const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: true, stillWanted: current });
          if (read.ok) return read.file;
          if ('error' in read) throw read.error;
          return null;
        },
      }, { fullBackup: extras.details, onProgress: report });
      if (!current()) return;
      const receipt = captureProjectArchiveReceipt(built.manifest, built.archive.size, { ...extras, fieldsLeftOut: projectRecordFieldsLeftOut(project) });
      attempt.bytes = built.archive;
      publish(visit, { receipt, busy: false, presentation: null });
      if (receipt.includedCount > 0 && receipt.excludedCount === 0 && receipt.leftOut.length === 0) {
        await request(receipt);
        if (currentVisit() !== visit || attemptRef.current !== attempt) return;
        if (visit.view.receipt?.requestStatus === 'requested') { releaseBytes(); return; }
      }
      rememberDialogOpener(attempt.opener);
      attempt.opener = null;
      publish(visit, { ...visit.view, presentation: { kind: 'delivery' } });
    } catch {
      if (current()) {
        publish(visit, { ...visit.view, presentation: null });
        portsRef.current.showFailure(COPY.buildFailed);
      }
    } finally {
      reservation.finish();
      attempt.reservation = null;
      const stopped = attemptRef.current !== attempt;
      if (!stopped && !visit.view.presentation) releaseBytes();
      // A stopped backup already handed the page back, and another may be running by now.
      if ((!stopped || !attemptRef.current) && visitRef.current === visit && detailCurrent(visit)) publish(visit, { ...visit.view, busy: false });
    }
  };
  const loadDetails = async (visit: ArchiveVisit, shown: Presentation) => {
    try {
      const module = await import('@/ui/projects/organization-lazy/ProjectArchiveReceiptDialog');
      if (currentVisit() === visit && visit.view.presentation === shown) {
        publish(visit, { ...visit.view, presentation: { kind: 'details', loading: false, Body: module.ProjectArchiveReceiptDialog } });
      }
    } catch {
      if (currentVisit() === visit && visit.view.presentation === shown) {
        publish(visit, { ...visit.view, presentation: { kind: 'details', loading: false, Body: null } });
      }
    }
  };
  const showDetails = (shown: ProjectArchiveReceipt, opener: HTMLButtonElement) => {
    const visit = currentVisit();
    if (!visit || visit.view.busy || visit.view.receipt !== shown || visit.view.presentation) return;
    releaseBytes();
    const presentation: Presentation = { kind: 'details', loading: true, Body: null };
    rememberDialogOpener(opener);
    publish(visit, { ...visit.view, presentation });
    void loadDetails(visit, presentation);
  };
  const retryDetails = () => {
    const visit = currentVisit();
    if (!visit || visit.view.presentation?.kind !== 'details' || visit.view.presentation.loading || visit.view.presentation.Body) return;
    const presentation: Presentation = { kind: 'details', loading: true, Body: null };
    publish(visit, { ...visit.view, presentation });
    void loadDetails(visit, presentation);
  };
  return { ...view, begin, start, request, close, showDetails, retryDetails };
}
