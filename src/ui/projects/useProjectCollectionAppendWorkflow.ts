import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { createId } from '@/model/Layer';
import { readProjectCollectionChoices, readProjectIncarnationV1, readProjectSubsetDestination } from '@/lib/library/libraryDb';
import type { ProjectCollectionChoice, ProjectCollectionDestination } from '@/lib/library/organization-lazy/projectCollectionAppendActions';
import type { LibraryProject } from '@/lib/library/types';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore, type ProjectCollectionAppendOutcome } from '@/state/libraryStore';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import type { ProjectCollectionAppendDialogProps } from '@/ui/projects/organization-lazy/ProjectCollectionAppendDialog';
import { PROJECT_COLLECTION_APPEND_COPY as COPY } from './projectCollectionAppendCopy';

type Reservation = { current: () => boolean; finish: () => void };
export interface ProjectCollectionAppendView {
  phase: 'loading' | 'draft' | 'checking' | 'pending' | 'settled' | 'opening' | 'refreshing';
  count: number;
  hidden: number;
  choices: readonly ProjectCollectionChoice[];
  destination: ProjectCollectionDestination | null;
  target: Pick<ProjectCollectionChoice, 'id' | 'name'> | null;
  message: string;
  outcome?: ProjectCollectionAppendOutcome;
}
interface AppendOwner {
  active: boolean;
  pending: boolean;
  ids: string[];
  incarnation: string | null;
  view: ProjectCollectionAppendView;
  unsubscribe: () => void;
}
function detailCurrent(projectId: string): boolean {
  const library = useLibraryStore.getState();
  return useEditorStore.getState().hubOpen && !useCreativeStudioLayoutStore.getState().open
    && library.hubSection === 'projects' && library.hubProjectId === projectId
    && library.cullRequest === null && library.projectAutomationProjectId === null
    && library.projects.some(project => project.id === projectId);
}
function savedDestinationIsVisible(result: Extract<ProjectCollectionAppendOutcome, { status: 'added' }>, stored: LibraryProject | null): boolean {
  const cached = useLibraryStore.getState().projects.find(project => project.id === result.id);
  return Boolean(stored && stored.createdAt === result.createdAt && cached && cached.createdAt === result.createdAt
    && result.insertedIds.every(id => stored.documents.some(ref => ref.id === id) && cached.documents.some(ref => ref.id === id)));
}
export interface ProjectCollectionAppendWorkflow {
  view: ProjectCollectionAppendView | null;
  Body: ComponentType<ProjectCollectionAppendDialogProps> | null;
  begin: (ids: readonly string[], hidden: number, opener: HTMLButtonElement) => void;
  choose: (shown: ProjectCollectionAppendView, choice: ProjectCollectionChoice) => Promise<void>;
  submit: (shown: ProjectCollectionAppendView) => Promise<void>;
  close: (shown: ProjectCollectionAppendView) => void;
  openProject: (shown: ProjectCollectionAppendView) => Promise<void>;
  refreshLibrary: (shown: ProjectCollectionAppendView) => Promise<void>;
}

/** Departure permanently retires presentation; the single admitted native write still settles. */
export function useProjectCollectionAppendWorkflow(projectId: string, reserveWork: () => Reservation | null): ProjectCollectionAppendWorkflow {
  const mounted = useRef(false);
  const owner = useRef<AppendOwner | null>(null);
  const reserve = useRef(reserveWork);
  reserve.current = reserveWork;
  const [view, setView] = useState<ProjectCollectionAppendView | null>(null);
  const [Body, setBody] = useState<ComponentType<ProjectCollectionAppendDialogProps> | null>(null);
  useLayoutEffect(() => {
    mounted.current = true;
    setView(null);
    return () => {
      mounted.current = false;
      const attempt = owner.current;
      if (attempt) {
        attempt.active = false; attempt.unsubscribe(); attempt.ids = []; attempt.incarnation = null;
        attempt.view = { ...attempt.view, choices: [], destination: null, target: null };
      }
      owner.current = null;
    };
  }, [projectId]);
  const current = (attempt: AppendOwner) => mounted.current && owner.current === attempt && attempt.active && detailCurrent(projectId);
  const publish = (attempt: AppendOwner, next: ProjectCollectionAppendView) => {
    if (!current(attempt)) return;
    if (next.phase === 'settled') { attempt.ids = []; attempt.incarnation = null; }
    attempt.view = next; setView(next);
  };
  const retire = (attempt: AppendOwner) => {
    attempt.active = false; attempt.unsubscribe(); attempt.ids = []; attempt.incarnation = null;
    attempt.view = { ...attempt.view, choices: [], destination: null, target: null };
    if (owner.current === attempt) { owner.current = null; if (mounted.current) setView(null); }
  };
  const settle = (attempt: AppendOwner, message: string, outcome?: ProjectCollectionAppendOutcome) => {
    const destination = attempt.view.destination;
    const target = destination ? { id: destination.id, name: destination.name } : attempt.view.target;
    publish(attempt, { ...attempt.view, phase: 'settled', choices: [], destination: null, target, message, outcome });
  };
  const begin = (ids: readonly string[], hidden: number, opener: HTMLButtonElement) => {
    if (!mounted.current || owner.current || !ids.length || !detailCurrent(projectId)) return;
    const createdAt = useLibraryStore.getState().projects.find(project => project.id === projectId)?.createdAt;
    if (createdAt === undefined) return;
    const attempt: AppendOwner = { active: true, pending: false, ids: [...ids], incarnation: null,
      view: { phase: 'loading', count: ids.length, hidden, choices: [], destination: null, target: null, message: COPY.preparing }, unsubscribe: () => {} };
    owner.current = attempt;
    rememberDialogOpener(opener);
    const leave = () => retire(attempt);
    const offLibrary = useLibraryStore.subscribe((next, previous) => {
      if (next.hubSection !== previous.hubSection || next.hubProjectId !== previous.hubProjectId
        || next.cullRequest !== previous.cullRequest || next.projectAutomationProjectId !== previous.projectAutomationProjectId
        || next.projects.find(project => project.id === projectId)?.createdAt !== createdAt
        || previous.projects.find(project => project.id === projectId)?.createdAt !== createdAt || !detailCurrent(projectId)) leave();
    });
    const offEditor = useEditorStore.subscribe((next, previous) => { if (!next.hubOpen || !previous.hubOpen) leave(); });
    const offStudio = useCreativeStudioLayoutStore.subscribe((next, previous) => { if (next.open || previous.open) leave(); });
    const visibility = () => { if (document.visibilityState === 'hidden') leave(); };
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', visibility);
    attempt.unsubscribe = () => {
      offLibrary(); offEditor(); offStudio(); window.removeEventListener('pagehide', leave);
      document.removeEventListener('visibilitychange', visibility);
    };
    setView(attempt.view);
    void Promise.allSettled([readProjectIncarnationV1(projectId, createdAt), readProjectCollectionChoices(projectId),
      import('@/ui/projects/organization-lazy/ProjectCollectionAppendDialog')]).then(([identity, choices, module]) => {
      if (!current(attempt)) return;
      if (module.status === 'rejected') { settle(attempt, COPY.unavailable); return; }
      setBody(() => module.value.ProjectCollectionAppendDialog);
      if (identity.status === 'rejected' || choices.status === 'rejected') { settle(attempt, COPY.storageFailed); return; }
      if (!identity.value) { settle(attempt, COPY.sourceChanged); return; }
      attempt.incarnation = identity.value;
      const draftView: ProjectCollectionAppendView = { ...attempt.view, phase: 'draft', choices: choices.value, message: '' };
      publish(attempt, draftView);
      const eligible = choices.value.filter(choice => choice.eligible);
      if (eligible.length === 1) void choose(draftView, eligible[0]!);
    });
  };
  const choose = async (shown: ProjectCollectionAppendView, choice: ProjectCollectionChoice) => {
    const attempt = owner.current;
    if (!attempt || attempt.view !== shown || !current(attempt) || shown.phase !== 'draft'
      || !choice.eligible || !shown.choices.includes(choice)) return;
    publish(attempt, { ...shown, phase: 'checking', destination: null, target: { id: choice.id, name: choice.name }, message: COPY.checking });
    try {
      const incarnation = await readProjectIncarnationV1(choice.id, choice.createdAt);
      if (!current(attempt)) return;
      const project = incarnation ? await readProjectSubsetDestination(choice.id, incarnation) : null;
      if (!current(attempt)) return;
      if (!project || !incarnation || project.createdAt !== choice.createdAt || project.updatedAt !== choice.updatedAt
        || project.documents.length !== choice.count) { settle(attempt, COPY.destinationChanged); return; }
      if (project.sync !== undefined) { settle(attempt, COPY.cloudChanged); return; }
      publish(attempt, { ...shown, phase: 'draft', destination: { ...choice, incarnation,
        documentIds: project.documents.map(ref => ref.id) }, message: '' });
    } catch { if (current(attempt)) settle(attempt, COPY.storageFailed); }
  };
  const submit = async (shown: ProjectCollectionAppendView) => {
    const attempt = owner.current;
    if (!attempt || attempt.view !== shown || !current(attempt) || attempt.pending || shown.phase !== 'draft'
      || !attempt.incarnation || !shown.destination) return;
    const reservation = reserve.current();
    if (!reservation) { publish(attempt, { ...shown, message: COPY.busy }); return; }
    attempt.pending = true;
    try {
      const request = { sourceProjectId: projectId, sourceIncarnation: attempt.incarnation, destination: shown.destination,
        members: attempt.ids.map(sourceId => ({ sourceId, destinationId: createId('library-doc-ref') })) };
      publish(attempt, { ...shown, phase: 'pending', choices: [], message: COPY.pending });
      if (!current(attempt) || !reservation.current()) return;
      const outcome = await useLibraryStore.getState().appendProjectCollection(request);
      if (!reservation.current()) return;
      const message = outcome.status === 'added' ? (outcome.recovered ? COPY.recovered(outcome.name, outcome.count) : COPY.added(outcome.name, outcome.count))
        : outcome.status === 'unconfirmed' ? COPY.unconfirmed
          : outcome.reason === 'placeholder' ? COPY.placeholder
            : outcome.reason === 'source-changed' || outcome.reason === 'members-changed' ? COPY.sourceChanged
              : outcome.reason === 'destination-changed' ? COPY.destinationChanged
                : outcome.reason === 'cloud-history' ? COPY.cloudChanged
                  : outcome.reason === 'native-refused' ? COPY.nativeRefused : COPY.refused;
      settle(attempt, message, outcome);
    } catch { settle(attempt, COPY.unconfirmed); }
    finally { attempt.pending = false; attempt.ids = []; attempt.incarnation = null; reservation.finish(); }
  };
  const close = (shown: ProjectCollectionAppendView) => {
    const attempt = owner.current;
    if (attempt && attempt.view === shown && !attempt.pending) retire(attempt);
  };
  const openProject = async (shown: ProjectCollectionAppendView) => {
    const attempt = owner.current;
    if (!attempt || attempt.view !== shown || !current(attempt) || attempt.pending || shown.phase !== 'settled' || shown.outcome?.status !== 'added') return;
    const result = shown.outcome;
    const reservation = reserve.current();
    if (!reservation) { publish(attempt, { ...shown, message: COPY.busy }); return; }
    attempt.pending = true;
    publish(attempt, { ...shown, phase: 'opening', message: COPY.opening });
    try {
      const stored = await readProjectSubsetDestination(result.id, result.incarnation);
      if (!current(attempt) || !reservation.current()) return;
      if (!savedDestinationIsVisible(result, stored)) {
        settle(attempt, COPY.absent, result); return;
      }
      useLibraryStore.getState().selectHubProject(result.id);
      if (current(attempt)) settle(attempt, COPY.openFailed, result);
      else retire(attempt);
    } catch { if (current(attempt)) settle(attempt, COPY.openFailed, result); }
    finally { attempt.pending = false; reservation.finish(); }
  };
  const refreshLibrary = async (shown: ProjectCollectionAppendView) => {
    const attempt = owner.current;
    if (!attempt || attempt.view !== shown || !current(attempt) || attempt.pending || shown.phase !== 'settled' || shown.outcome?.status !== 'added') return;
    const result = shown.outcome;
    const reservation = reserve.current();
    if (!reservation) { publish(attempt, { ...shown, message: COPY.busy }); return; }
    attempt.pending = true;
    publish(attempt, { ...shown, phase: 'refreshing', message: COPY.refreshing });
    try {
      const refreshed = await useLibraryStore.getState().hydrateLibrary(() => current(attempt) && reservation.current());
      if (!current(attempt) || !reservation.current()) return;
      if (!refreshed) { settle(attempt, COPY.refreshFailed, result); return; }
      const stored = await readProjectSubsetDestination(result.id, result.incarnation);
      if (!current(attempt) || !reservation.current()) return;
      const visible = savedDestinationIsVisible(result, stored);
      settle(attempt, visible ? COPY.refreshed : COPY.absent, { ...result, cached: visible });
    } catch { if (current(attempt) && reservation.current()) settle(attempt, COPY.refreshFailed, result); }
    finally { attempt.pending = false; reservation.finish(); }
  };
  return { view, Body, begin, choose, submit, close, openProject, refreshLibrary };
}
