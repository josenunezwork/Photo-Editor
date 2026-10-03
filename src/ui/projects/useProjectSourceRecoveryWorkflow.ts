import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useEditorStore } from '@/state/editorStore';
import { getProjectSyncBackend, useLibraryStore } from '@/state/libraryStore';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import type { SourceRecoveryController } from '@/ui/projects/source-recovery-lazy/sourceRecoveryCoordinator';

type Reservation = { current: () => boolean; finish: () => void };
type RecoveryModule = typeof import('@/ui/projects/source-recovery-lazy/ProjectSourceRecoveryBody');
interface RecoveryOwner {
  active: boolean;
  loading: boolean;
  unsubscribe: () => void;
  release: () => void;
  current: () => boolean;
  controller: SourceRecoveryController | null;
  load: () => void;
}
interface RecoveryPresentation {
  loading: boolean;
  Body: ComponentType<{ controller: SourceRecoveryController }> | null;
  controller: SourceRecoveryController | null;
}
function detailCurrent(projectId: string, createdAt: number): boolean {
  const state = useLibraryStore.getState();
  return useEditorStore.getState().hubOpen && !useCreativeStudioLayoutStore.getState().open
    && state.hubSection === 'projects' && state.hubProjectId === projectId
    && state.cullRequest === null && state.projectAutomationProjectId === null
    && state.projects.find(project => project.id === projectId)?.createdAt === createdAt;
}

/** Keeps only the lazy loader and visit owner resident; the optional module owns all recovery work. */
export function useProjectSourceRecoveryWorkflow(projectId: string, accountId: string | null, available: boolean,
  reserveWork: () => Reservation | null, open: (documentId: string, tileDocumentId: string) => void) {
  const owner = useRef<RecoveryOwner | null>(null);
  const moduleRef = useRef<RecoveryModule | null>(null);
  const ports = useRef({ reserveWork, open });
  ports.current = { reserveWork, open };
  const [presentation, setPresentation] = useState<RecoveryPresentation | null>(null);
  const retire = (attempt: RecoveryOwner) => {
    if (!attempt.active) return;
    attempt.active = false; attempt.unsubscribe();
    if (owner.current === attempt) { owner.current = null; setPresentation(null); }
    if (attempt.controller) attempt.controller.dispose(); else attempt.release();
  };
  useLayoutEffect(() => () => {
    const attempt = owner.current;
    if (!attempt) return;
    attempt.active = false; attempt.unsubscribe();
    owner.current = null;
    if (attempt.controller) attempt.controller.dispose(); else attempt.release();
  }, [projectId, accountId, available]);
  useLayoutEffect(() => {
    if (!owner.current) setPresentation(null);
  }, [projectId, accountId, available]);
  const begin = (opener: HTMLButtonElement, initialId?: string) => {
    if (owner.current || !available || !accountId) return;
    const backend = getProjectSyncBackend();
    const createdAt = useLibraryStore.getState().projects.find(project => project.id === projectId)?.createdAt;
    if (!backend || createdAt === undefined || !detailCurrent(projectId, createdAt)) return;
    const reservation = ports.current.reserveWork();
    if (!reservation) return;
    let released = false;
    const attempt: RecoveryOwner = { active: true, loading: false, unsubscribe: () => {}, controller: null,
      release: () => { if (!released) { released = true; reservation.finish(); } },
      current: () => attempt.active && owner.current === attempt && reservation.current()
        && detailCurrent(projectId, createdAt) && getProjectSyncBackend() === backend,
      load: () => {} };
    owner.current = attempt;
    const leave = () => { if (!attempt.current()) retire(attempt); };
    const offLibrary = useLibraryStore.subscribe(leave);
    const offEditor = useEditorStore.subscribe(leave);
    const offStudio = useCreativeStudioLayoutStore.subscribe(leave);
    attempt.unsubscribe = () => { offLibrary(); offEditor(); offStudio(); };
    attempt.load = () => {
      if (!attempt.current() || attempt.loading) return;
      attempt.loading = true;
      setPresentation({ loading: true, Body: null, controller: null });
      const loaded = moduleRef.current ? Promise.resolve(moduleRef.current) : import('@/ui/projects/source-recovery-lazy/ProjectSourceRecoveryBody');
      void loaded.then(module => {
        attempt.loading = false;
        if (!attempt.current()) { retire(attempt); return; }
        moduleRef.current = module;
        const controller = module.createSourceRecoveryController({ projectId, backend, current: attempt.current,
          release: attempt.release,
          open: (documentId, tileDocumentId) => {
            if (!attempt.current()) return;
            retire(attempt);
            if (detailCurrent(projectId, createdAt) && getProjectSyncBackend() === backend) ports.current.open(documentId, tileDocumentId);
          } }, initialId);
        attempt.controller = controller;
        setPresentation({ loading: false, Body: module.ProjectSourceRecoveryBody, controller });
      }).catch(() => {
        attempt.loading = false;
        if (attempt.current()) setPresentation({ loading: false, Body: null, controller: null });
        else retire(attempt);
      });
    };
    rememberDialogOpener(opener);
    attempt.load();
  };
  return { presentation, begin,
    retry: () => owner.current?.load(),
    close: () => { if (owner.current) retire(owner.current); },
  };
}
