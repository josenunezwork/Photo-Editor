import { getProjectSyncBackend, useLibraryStore, type ProjectSyncBackend, type ProjectSourceRecoveryOutcome } from '@/state/libraryStore';
import { captureRecoveryTarget, matchesRecoveryTarget, type SourceRecoveryRow, type SourceRecoveryView } from './sourceRecoveryModel';
import { SOURCE_RECOVERY_COPY as COPY } from './sourceRecoveryCopy';

export interface SourceRecoveryPorts {
  projectId: string;
  backend: ProjectSyncBackend;
  current: () => boolean;
  release: () => void;
  open: (documentId: string, tileDocumentId: string) => void;
}
export type SourceRecoveryController = ReturnType<typeof createSourceRecoveryController>;

/** One review owns a sequential native queue. Disposal stops scheduling, never an admitted transfer. */
export function createSourceRecoveryController(ports: SourceRecoveryPorts, initialId?: string) {
  let active = true;
  let pending = false;
  let stopRequested = false;
  let view: SourceRecoveryView = { phase: 'review', rows: [], message: COPY.reviewReady, stopping: false };
  const listeners = new Set<() => void>();
  const current = () => active && ports.current() && getProjectSyncBackend() === ports.backend;
  const publish = (next: SourceRecoveryView) => {
    if (!current()) return;
    view = next;
    for (const listener of listeners) listener();
  };
  const review = (onlyId?: string) => {
    if (!current() || pending) return;
    const retained = view.rows.filter(row => row.status === 'confirmed' || row.status === 'uncertain');
    const excluded = new Set(retained.map(row => row.target.id));
    const project = useLibraryStore.getState().projects.find(candidate => candidate.id === ports.projectId);
    const rows: SourceRecoveryRow[] = [...retained];
    for (const ref of project?.documents ?? []) {
      if (excluded.has(ref.id)) continue;
      const target = captureRecoveryTarget(ref);
      if (!target) continue;
      rows.push({ target, selected: target.reviewable && target.reason === 'remote-pending' && (!onlyId || onlyId === target.id),
        status: !target.reviewable ? 'blocked' : target.reason === 'remote-pending' ? 'ready' : 'device',
        ...(!target.reviewable ? { message: COPY.longName } : {}) });
    }
    publish({ phase: 'review', rows, stopping: false, message: rows.length ? COPY.reviewReady : COPY.empty });
  };
  const updateRow = (index: number, row: SourceRecoveryRow) => {
    const rows = [...view.rows]; rows[index] = row;
    publish({ ...view, rows });
  };
  const run = async (shown: SourceRecoveryView) => {
    if (shown !== view || !current() || pending || view.phase !== 'review') return;
    if (!view.rows.some(row => row.status === 'ready' && row.selected)) return;
    pending = true; stopRequested = false;
    try {
      publish({ ...view, phase: 'running', message: COPY.running, rows: view.rows.map<SourceRecoveryRow>(row => row.status === 'ready' ? { ...row, status: 'unstarted' } : row) });
      const queued = view.rows.filter(row => row.selected && row.status === 'unstarted').length;
      let position = 0;
      for (let index = 0; index < view.rows.length; index += 1) {
        if (stopRequested || !current()) break;
        const row = view.rows[index];
        if (!row.selected || row.status !== 'unstarted') continue;
        position += 1;
        updateRow(index, { ...row, status: 'running' });
        publish({ ...view, message: COPY.progress(row.target.title, position, queued) });
        if (stopRequested || !current()) {
          updateRow(index, { ...row, status: 'unstarted' }); break;
        }
        const project = useLibraryStore.getState().projects.find(candidate => candidate.id === ports.projectId);
        const ref = project?.documents.find(candidate => candidate.id === row.target.id);
        if (!ref || !matchesRecoveryTarget(ref, row.target)) {
          updateRow(index, { ...row, status: 'refused', message: COPY.changed }); continue;
        }
        if (useLibraryStore.getState().syncBusy[ports.projectId]) {
          updateRow(index, { ...row, status: 'refused', message: COPY.unavailable }); break;
        }
        let outcome: ProjectSourceRecoveryOutcome;
        try { outcome = await ports.backend.recoverRemoteDocument(ports.projectId, row.target.id); }
        catch { outcome = { status: 'uncertain' }; }
        if (!current()) break;
        updateRow(index, { ...row, status: outcome.status, outcome,
          ...(outcome.status === 'uncertain' ? { message: outcome.tileDocumentId ? COPY.attachedUncertain : COPY.uncertain }
            : outcome.status === 'refused' ? { message: COPY.changed }
            : outcome.status === 'failed' ? { message: `${COPY.failed} ${outcome.reason.slice(0, 500)}` } : {}) });
      }
    } finally {
      pending = false;
      if (current()) publish({ ...view, phase: 'settled', message: stopRequested ? COPY.stopped : COPY.settled });
      if (!active) { view = { ...view, rows: [] }; ports.release(); }
    }
  };
  review(initialId);
  return {
    getSnapshot: () => view,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    toggle: (shown: SourceRecoveryView, id: string) => {
      if (shown !== view || !current() || pending || view.phase !== 'review') return;
      publish({ ...view, rows: view.rows.map(row => row.target.id === id && row.status === 'ready' ? { ...row, selected: !row.selected } : row) });
    },
    run,
    review: () => review(),
    stop: () => {
      if (!current() || !pending) return;
      stopRequested = true;
      publish({ ...view, stopping: true, message: COPY.stopping });
    },
    open: (shown: SourceRecoveryView, id: string) => {
      if (shown !== view || !current() || pending) return;
      const row = view.rows.find(candidate => candidate.target.id === id);
      if (row?.outcome?.status !== 'confirmed') return;
      const ref = useLibraryStore.getState().projects.find(project => project.id === ports.projectId)?.documents.find(candidate => candidate.id === id);
      if (ref?.source.kind !== 'snapshot' || ref.source.tileDocumentId !== row.outcome.tileDocumentId || ref.addedAt !== row.target.addedAt) {
        publish({ ...view, message: COPY.openChanged }); return;
      }
      ports.open(id, row.outcome.tileDocumentId);
    },
    dispose: () => {
      active = false; stopRequested = true; listeners.clear();
      if (!pending) { view = { ...view, rows: [] }; ports.release(); }
    },
  };
}
