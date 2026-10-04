import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { downloadBlob, uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { loadProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import type { ProjectArchiveReceiptDialogProps } from '@/ui/projects/organization-lazy/ProjectArchiveReceiptDialog';
import { captureProjectArchiveReceipt, type ProjectArchiveReceipt } from './projectArchiveReceiptModel';
import { PROJECT_ARCHIVE_RECEIPT_COPY as COPY } from './projectArchiveReceiptCopy';

type Reservation = { current: () => boolean; finish: () => void };
type Presentation = { kind: 'delivery' }
  | { kind: 'details'; loading: boolean; Body: ComponentType<ProjectArchiveReceiptDialogProps> | null };
interface ArchiveView { receipt: ProjectArchiveReceipt | null; busy: boolean; presentation: Presentation | null }
interface ArchiveVisit { active: boolean; projectId: string; createdAt: number; view: ArchiveView }
interface ArchiveAttempt { visit: ArchiveVisit; bytes: Uint8Array | null; reservation: Reservation | null; opener: HTMLButtonElement | null }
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
    if (!visit || visit.view.busy) return;
    releaseBytes();
    publish(visit, { ...visit.view, presentation: null });
  };
  const request = (shown: ProjectArchiveReceipt) => {
    const visit = currentVisit();
    const attempt = attemptRef.current;
    if (!visit || !attempt || attempt.visit !== visit || visit.view.receipt !== shown || !attempt.bytes || shown.includedCount === 0) return;
    let requestStatus: ProjectArchiveReceipt['requestStatus'];
    try {
      downloadBlob(new Blob([uint8ArrayToArrayBuffer(attempt.bytes)], { type: 'application/x-gimpshop-project' }), shown.filename);
      requestStatus = 'requested';
    } catch { requestStatus = 'uncertain'; }
    publish(visit, { ...visit.view, receipt: { ...shown, requestStatus } });
  };
  const begin = async (project: LibraryProject, opener: HTMLButtonElement) => {
    const visit = currentVisit();
    if (!visit || visit.view.busy || visit.view.presentation?.kind === 'delivery'
      || project.id !== visit.projectId || project.createdAt !== visit.createdAt || !project.documents.length) return;
    const reservation = portsRef.current.reserveWork();
    if (!reservation) return;
    releaseBytes();
    const attempt: ArchiveAttempt = { visit, bytes: null, reservation, opener };
    attemptRef.current = attempt;
    publish(visit, { ...visit.view, busy: true, presentation: null });
    const current = () => attemptRef.current === attempt && visitRef.current === visit
      && detailCurrent(visit) && reservation.current();
    try {
      const { buildProjectArchiveWithManifest } = await import('@/lib/project/projectArchive');
      if (!current()) return;
      const built = await buildProjectArchiveWithManifest(project, {
        loadSnapshot: tileDocumentId => current() ? loadProjectDocumentSnapshot(tileDocumentId) : Promise.resolve(null),
        resolveHandleFile: async ref => {
          if (!current() || ref.source.kind !== 'handle') return null;
          const granted = await ensureReadPermission(ref.source.handle);
          return granted && current() ? ref.source.handle.getFile() : null;
        },
      });
      if (!current()) return;
      const receipt = captureProjectArchiveReceipt(built.manifest, built.bytes.byteLength);
      attempt.bytes = built.bytes;
      publish(visit, { receipt, busy: false, presentation: null });
      if (receipt.includedCount > 0 && receipt.excludedCount === 0) {
        request(receipt);
        if (currentVisit() !== visit || attemptRef.current !== attempt) return;
        if (visit.view.receipt?.requestStatus === 'requested') { releaseBytes(); return; }
      }
      rememberDialogOpener(attempt.opener);
      attempt.opener = null;
      publish(visit, { ...visit.view, presentation: { kind: 'delivery' } });
    } catch (error) {
      if (current()) portsRef.current.showFailure(error instanceof Error ? error.message : COPY.buildFailed);
    } finally {
      reservation.finish();
      attempt.reservation = null;
      if (attemptRef.current === attempt && !visit.view.presentation) releaseBytes();
      if (visitRef.current === visit && detailCurrent(visit)) publish(visit, { ...visit.view, busy: false });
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
  return { ...view, begin, request, close, showDetails, retryDetails };
}
