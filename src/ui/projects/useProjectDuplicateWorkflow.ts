import { useLayoutEffect, useRef, useState } from 'react';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { refusedChangeWords } from '@/ui/primitives/confirmDialogCopy';

interface DuplicateSource { readonly id: string; readonly name: string; }
export type ProjectDuplicateView =
  | { readonly source: DuplicateSource; readonly phase: 'pending' | 'unavailable' }
  | { readonly source: DuplicateSource; readonly phase: 'unconfirmed'; readonly reason?: string }
  | { readonly source: DuplicateSource; readonly phase: 'created'; readonly copy: Readonly<{ id: string; name: string; count: number }>; readonly openUnavailable?: boolean };
interface DuplicateOwner { view: ProjectDuplicateView; active: boolean; pending: boolean; opener: HTMLButtonElement | null; }

function isDuplicateGrid(library = useLibraryStore.getState()): boolean {
  return useEditorStore.getState().hubOpen && library.hubSection === 'projects'
    && !library.projects.some(
      project => project.id === library.hubProjectId
        && project.archivedAt === undefined && project.deletedAt === undefined,
    )
    && library.cullRequest === null && library.projectAutomationProjectId === null;
}

/** Section ownership survives card filtering; departure retires presentation without cancelling native insertion. */
export function useProjectDuplicateWorkflow() {
  const mounted = useRef(false);
  const owner = useRef<DuplicateOwner | null>(null);
  const returnFocus = useRef<{ opener: HTMLButtonElement; focused: Element | null } | null>(null);
  const [view, setView] = useState<ProjectDuplicateView | null>(null);
  const [pending, setPending] = useState(false);

  useLayoutEffect(() => {
    mounted.current = true;
    setView(null);
    setPending(owner.current?.pending ?? false);
    const retire = () => {
      const request = owner.current;
      if (request) {
        request.active = false; request.opener = null;
        if (!request.pending) owner.current = null;
      }
      returnFocus.current = null;
      if (mounted.current) setView(null);
    };
    const unsubscribe = useLibraryStore.subscribe((next, previous) => {
      if (!isDuplicateGrid(next) || !isDuplicateGrid(previous)) retire();
    });
    const unsubscribeEditor = useEditorStore.subscribe((next, previous) => {
      if (!next.hubOpen || !previous.hubOpen) retire();
    });
    return () => { mounted.current = false; retire(); unsubscribe(); unsubscribeEditor(); };
  }, []);
  useLayoutEffect(() => {
    const handoff = returnFocus.current;
    if (!handoff || view !== null) return;
    returnFocus.current = null;
    if (!mounted.current || !isDuplicateGrid() || !handoff.opener.isConnected) return;
    const document = handoff.opener.ownerDocument;
    if (document.activeElement === handoff.focused || document.activeElement === document.body) handoff.opener.focus();
  }, [view]);

  const current = (request: DuplicateOwner) => {
    if (!mounted.current || owner.current !== request || !request.active) return false;
    if (isDuplicateGrid()) return true;
    request.active = false; request.opener = null;
    if (!request.pending) owner.current = null;
    setView(null);
    return false;
  };
  const publish = (request: DuplicateOwner, next: ProjectDuplicateView) => {
    if (!current(request)) return;
    request.view = next;
    setView(next);
  };
  const duplicate = async (request: DuplicateOwner) => {
    try {
      const copy = await useLibraryStore.getState().duplicateProject(request.view.source.id);
      const next: ProjectDuplicateView = copy ? { source: request.view.source, phase: 'created',
        copy: { id: copy.id, name: copy.name, count: copy.documents.length } } : { source: request.view.source, phase: 'unavailable' };
      publish(request, next);
    } catch (error) {
      const reason = refusedChangeWords(error, '');
      publish(request, { source: request.view.source, phase: 'unconfirmed', ...(reason ? { reason } : {}) });
    } finally {
      request.pending = false;
      if (owner.current === request) {
        if (!request.active) owner.current = null;
        if (mounted.current) setPending(false);
      }
    }
  };
  const begin = (id: string, name: string, opener: HTMLButtonElement | null): boolean => {
    if (!mounted.current || owner.current || !isDuplicateGrid()) return false;
    const next: ProjectDuplicateView = { source: { id, name }, phase: 'pending' };
    const request: DuplicateOwner = { view: next, active: true, pending: true, opener };
    owner.current = request;
    returnFocus.current = null;
    setPending(true); setView(next);
    void duplicate(request);
    return true;
  };
  const close = (shown: ProjectDuplicateView, focused: Element | null) => {
    const request = owner.current;
    if (!request || request.view !== shown || request.pending || !current(request)) return;
    if (request.opener) returnFocus.current = { opener: request.opener, focused };
    request.active = false; request.opener = null; owner.current = null;
    setView(null);
  };
  const openCopy = (shown: ProjectDuplicateView) => {
    const request = owner.current;
    if (!request || request.view !== shown || request.pending || shown.phase !== 'created' || !current(request)) return;
    if (!useLibraryStore.getState().projects.some(project => project.id === shown.copy.id)) {
      publish(request, { ...shown, openUnavailable: true });
      return;
    }
    request.active = false; request.opener = null; owner.current = null;
    returnFocus.current = null;
    setView(null);
    try { useLibraryStore.getState().selectHubProject(shown.copy.id); }
    catch { /* Navigation feedback stays retired even if publication throws. */ }
  };
  return { view, pending, busy: pending || view !== null, begin, close, openCopy };
}
