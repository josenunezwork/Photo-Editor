import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { createId } from '@/model/Layer';
import { readProjectIncarnationV1 } from '@/lib/library/libraryDb';
import { MAX_PROJECT_NAME_CHARS } from '@/lib/library/projectNames';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore, type ProjectSubsetCreationOutcome } from '@/state/libraryStore';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { PROJECT_SUBSET_COPY as COPY } from './projectSubsetCopy';
import type { ProjectSubsetDialogProps } from '@/ui/projects/organization-lazy/ProjectSubsetDialog';

type Reservation = { current: () => boolean; finish: () => void };
export interface ProjectSubsetView {
  phase: 'loading' | 'draft' | 'pending' | 'settled';
  name: string;
  count: number;
  hidden: number;
  message: string;
  outcome?: ProjectSubsetCreationOutcome;
}
interface SubsetOwner {
  active: boolean;
  pending: boolean;
  ids: string[];
  incarnation: string | null;
  view: ProjectSubsetView;
  unsubscribe: () => void;
}
function detailCurrent(projectId: string): boolean {
  const library = useLibraryStore.getState();
  return useEditorStore.getState().hubOpen && !useCreativeStudioLayoutStore.getState().open && library.hubSection === 'projects' && library.hubProjectId === projectId
    && library.cullRequest === null && library.projectAutomationProjectId === null
    && library.projects.some(project => project.id === projectId);
}

export interface ProjectSubsetWorkflow {
  view: ProjectSubsetView | null;
  DialogComponent: ComponentType<ProjectSubsetDialogProps> | null;
  begin: (ids: readonly string[], hidden: number, opener: HTMLButtonElement) => void;
  submit: (shown: ProjectSubsetView) => Promise<void>;
  close: (shown: ProjectSubsetView) => void;
  changeName: (shown: ProjectSubsetView, name: string) => void;
  openProject: (shown: ProjectSubsetView) => void;
}
/** Captures scalar membership before loading; departure retires presentation, never an admitted write. */
export function useProjectSubsetWorkflow(projectId: string, reserveWork: () => Reservation | null): ProjectSubsetWorkflow {
  const mounted = useRef(false);
  const owner = useRef<SubsetOwner | null>(null);
  const reserve = useRef(reserveWork);
  reserve.current = reserveWork;
  const [view, setView] = useState<ProjectSubsetView | null>(null);
  const [DialogComponent, setDialog] = useState<ComponentType<ProjectSubsetDialogProps> | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    setView(null);
    return () => {
      mounted.current = false;
      if (owner.current) { owner.current.active = false; owner.current.unsubscribe(); }
      owner.current = null;
    };
  }, [projectId]);

  const current = (attempt: SubsetOwner) => mounted.current && owner.current === attempt && attempt.active && detailCurrent(projectId);
  const publish = (attempt: SubsetOwner, next: ProjectSubsetView) => {
    if (!current(attempt)) return;
    if (next.phase === 'settled') { attempt.ids = []; attempt.incarnation = null; }
    attempt.view = next; setView(next);
  };
  const retire = (attempt: SubsetOwner) => {
    attempt.active = false; attempt.unsubscribe();
    attempt.ids = []; attempt.incarnation = null;
    if (owner.current === attempt) {
      owner.current = null;
      if (mounted.current) setView(null);
    }
  };
  const begin = (ids: readonly string[], hidden: number, opener: HTMLButtonElement) => {
    if (!mounted.current || owner.current || !ids.length || !detailCurrent(projectId)) return;
    const attempt: SubsetOwner = { active: true, pending: false, ids: [...ids], incarnation: null,
      view: { phase: 'loading', name: '', count: ids.length, hidden, message: COPY.preparing }, unsubscribe: () => {} };
    const createdAt = useLibraryStore.getState().projects.find(project => project.id === projectId)?.createdAt;
    if (createdAt === undefined) return;
    owner.current = attempt;
    rememberDialogOpener(opener);
    const leave = () => retire(attempt);
    const offLibrary = useLibraryStore.subscribe((next, previous) => {
      if (next.hubSection !== previous.hubSection || next.hubProjectId !== previous.hubProjectId
        || next.cullRequest !== previous.cullRequest || next.projectAutomationProjectId !== previous.projectAutomationProjectId
        || next.projects.find(project => project.id === projectId)?.createdAt !== createdAt
        || previous.projects.find(project => project.id === projectId)?.createdAt !== createdAt
        || !detailCurrent(projectId)) leave();
    });
    const offEditor = useEditorStore.subscribe((next, previous) => {
      if (!next.hubOpen || !previous.hubOpen) leave();
    });
    const offStudio = useCreativeStudioLayoutStore.subscribe((next, previous) => { if (next.open || previous.open) leave(); });
    attempt.unsubscribe = () => { offLibrary(); offEditor(); offStudio(); };
    setView(attempt.view);
    // The identity read starts at opening, independently of the optional module fetch.
    void Promise.allSettled([readProjectIncarnationV1(projectId, createdAt), import('@/ui/projects/organization-lazy/ProjectSubsetDialog')]).then(([identity, module]) => {
      if (!current(attempt)) return;
      if (module.status === 'rejected') {
        publish(attempt, { ...attempt.view, phase: 'settled', message: COPY.unavailable }); return;
      }
      if (!DialogComponent) rememberDialogOpener(opener);
      setDialog(() => module.value.ProjectSubsetDialog);
      if (identity.status === 'rejected') {
        publish(attempt, { ...attempt.view, phase: 'settled', message: COPY.sourceUnavailable }); return;
      }
      attempt.incarnation = identity.value;
      publish(attempt, { ...attempt.view, phase: identity.value ? 'draft' : 'settled', message: identity.value ? '' : COPY.sourceChanged });
    });
  };
  const submit = async (shown: ProjectSubsetView) => {
    const attempt = owner.current;
    if (!attempt || attempt.view !== shown || !current(attempt) || attempt.pending || shown.phase !== 'draft' || !attempt.incarnation) return;
    const name = shown.name.trim();
    if (!name) return;
    const reservation = reserve.current();
    if (!reservation) { publish(attempt, { ...shown, message: COPY.busy }); return; }
    attempt.pending = true;
    try {
      const request = { sourceProjectId: projectId, sourceIncarnation: attempt.incarnation,
        destinationId: createId('library-project'), destinationIncarnation: crypto.randomUUID(), name,
        members: attempt.ids.map(sourceId => ({ sourceId, destinationId: createId('library-doc-ref') })) };
      publish(attempt, { ...shown, name, phase: 'pending', message: COPY.pending });
      if (!current(attempt) || !reservation.current()) return;
      const outcome = await useLibraryStore.getState().createProjectSubset(request);
      attempt.ids = []; attempt.incarnation = null;
      if (!reservation.current()) return;
      const message = outcome.status === 'created' ? (outcome.recovered ? COPY.recovered(outcome.name, outcome.count) : COPY.created(outcome.name, outcome.count))
        : outcome.status === 'unconfirmed' ? COPY.unconfirmed
          : outcome.reason === 'placeholder' ? COPY.placeholder
            : outcome.reason === 'source-changed' || outcome.reason === 'members-changed' ? COPY.sourceChanged : COPY.refused;
      publish(attempt, { ...shown, name, phase: 'settled', message, outcome });
    } catch {
      publish(attempt, { ...shown, name, phase: 'settled', message: COPY.unconfirmed });
    } finally { attempt.pending = false; attempt.ids = []; attempt.incarnation = null; reservation.finish(); }
  };
  const close = (shown: ProjectSubsetView) => {
    const attempt = owner.current;
    if (attempt && attempt.view === shown && !attempt.pending) retire(attempt);
  };
  const changeName = (shown: ProjectSubsetView, name: string) => {
    const attempt = owner.current;
    if (attempt && attempt.view === shown && shown.phase === 'draft') publish(attempt, { ...shown, name: name.slice(0, MAX_PROJECT_NAME_CHARS) });
  };
  const openProject = (shown: ProjectSubsetView) => {
    const attempt = owner.current;
    if (!attempt || attempt.view !== shown || !current(attempt) || attempt.pending || shown.outcome?.status !== 'created') return;
    const id = shown.outcome.id;
    if (!useLibraryStore.getState().projects.some(project => project.id === id)) {
      publish(attempt, { ...shown, message: shown.outcome.cached ? COPY.absent : COPY.cacheFailed }); return;
    }
    setView(null);
    try { useLibraryStore.getState().selectHubProject(id); } catch { /* Inspect navigation after publication settles. */ }
    if (current(attempt)) publish(attempt, { ...shown, message: COPY.openFailed });
    else retire(attempt);
  };
  return { view, DialogComponent, begin, submit, close, changeName, openProject };
}
