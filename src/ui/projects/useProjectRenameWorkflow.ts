import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { MAX_PROJECT_NAME_CHARS } from '@/lib/library/projectNames';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { refusedChangeWords } from '@/ui/primitives/confirmDialogCopy';

type RenamePhase = 'draft' | 'pending' | 'saved' | 'unconfirmed' | 'checking' | 'matched' | 'different' | 'missing' | 'unreadable';

export interface ProjectRenameView {
  readonly projectId: string;
  readonly name: string;
  readonly edited: boolean;
  readonly phase: RenamePhase;
  readonly requestedName: string | null;
  readonly storedName: string | null;
  /** Why the store certainly kept the old name, when it said so. */
  readonly reason?: string | undefined;
}

interface RenameOwner {
  active: boolean;
  view: ProjectRenameView;
  canonicalName: string;
  observedCacheName: string | undefined;
  canonicalGeneration: number;
  readGeneration: number;
}

type Destination = 'detail' | 'dock';

function canonicalNameFor(request: RenameOwner): string {
  const name = useLibraryStore.getState().projects.find(project => project.id === request.view.projectId)?.name;
  // A strict read can be newer than the unchanged hydrated cache. Only a new
  // cache name supersedes that read; unrelated cache publications do not.
  if (name !== undefined && name !== request.observedCacheName) {
    request.observedCacheName = name;
    request.canonicalName = name;
    request.canonicalGeneration += 1;
  }
  return request.canonicalName;
}

function isRenameEditorSurface(destination: Destination, editor: Pick<ReturnType<typeof useEditorStore.getState>,
  'hubOpen' | 'experienceMode' | 'showPanels' | 'zenMode' | 'collapsedPanels'>): boolean {
  return destination === 'detail'
    ? editor.hubOpen
    : !editor.hubOpen && editor.experienceMode === 'pro'
      && !editor.zenMode && !editor.collapsedPanels.project;
}

function isRenameSurface(destination: Destination, projectId: string): boolean {
  const library = useLibraryStore.getState();
  const editor = useEditorStore.getState();
  return library.cullRequest === null && library.projectAutomationProjectId === null
    && isRenameEditorSurface(destination, editor)
    && (destination === 'detail'
      ? library.hubSection === 'projects' && library.hubProjectId === projectId
      : true);
}

// Extract receipts before returning to presentation: native rows can contain
// document sources and handles. Only identity and name cross this boundary.
async function renameReceipt(projectId: string, name: string) {
  const result = await useLibraryStore.getState().renameProject(projectId, name);
  return result.status === 'missing'
    ? { status: 'missing' as const }
    : { status: result.status, id: result.project.id, name: result.project.name };
}

async function storedNameReceipt(projectId: string) {
  const project = await loadProjectStrict(projectId);
  return project === null ? null : { id: project.id, name: project.name };
}

/**
 * Owns one host's rename presentation and synchronous request reservation.
 * Departure retires presentation permanently; an admitted mutation or strict
 * read keeps its reservation until settlement. Rejection cannot prove absence
 * because libraryStore publishes its cache after the durable write.
 */
export function useProjectRenameWorkflow(destination: Destination, projectId?: string, projectName?: string) {
  const mounted = useRef(false);
  const owner = useRef<RenameOwner | null>(null);
  const reservation = useRef(false);
  const initialName = useRef(projectName);
  const [view, setView] = useState<ProjectRenameView | null>(null);
  const [busy, setBusy] = useState(false);

  const retire = useCallback(() => {
    if (owner.current) owner.current.active = false;
    owner.current = null;
    if (mounted.current) setView(null);
  }, []);

  useLayoutEffect(() => { initialName.current = projectName; }, [projectName]);

  useLayoutEffect(() => {
    mounted.current = true;
    setView(null);
    if (destination === 'detail' && projectId && isRenameSurface(destination, projectId)) {
      const observedCacheName = useLibraryStore.getState().projects.find(project => project.id === projectId)?.name;
      const name = observedCacheName ?? initialName.current ?? '';
      const next: ProjectRenameView = { projectId, name, edited: false, phase: 'draft', requestedName: null, storedName: null };
      owner.current = { active: true, view: next, canonicalName: name, observedCacheName, canonicalGeneration: 0, readGeneration: 0 };
      setView(next);
    }
    const unsubscribeLibrary = useLibraryStore.subscribe((next, previous) => {
      const request = owner.current;
      if (!request) return;
      if (next.hubSection !== previous.hubSection || next.hubProjectId !== previous.hubProjectId
        || next.cullRequest !== previous.cullRequest
        || next.projectAutomationProjectId !== previous.projectAutomationProjectId
        || !isRenameSurface(destination, request.view.projectId)) {
        retire();
        return;
      }
      const name = next.projects.find(project => project.id === request.view.projectId)?.name;
      if (name === undefined || name === request.observedCacheName) return;
      request.observedCacheName = name;
      request.canonicalName = name;
      request.canonicalGeneration += 1;
      if (!request.view.edited && (request.view.phase === 'draft' || request.view.phase === 'saved')) {
        request.view = { ...request.view, name };
        setView(request.view);
      }
    });
    const unsubscribeEditor = useEditorStore.subscribe((next, previous) => {
      const request = owner.current;
      if (!request) return;
      // A nested publication can restore live eligibility before this observer
      // runs; every delivered state remains evidence of host departure.
      // AppShell may mount manual panels with showPanels off; preference changes still retire this visit.
      if ((destination === 'dock' && next.showPanels !== previous.showPanels)
        || !isRenameEditorSurface(destination, previous) || !isRenameEditorSurface(destination, next)
        || !isRenameSurface(destination, request.view.projectId)) retire();
    });
    return () => {
      mounted.current = false;
      retire();
      unsubscribeLibrary();
      unsubscribeEditor();
    };
  }, [destination, projectId, retire]);

  useLayoutEffect(() => {
    if (destination !== 'detail' || !projectId || projectName === undefined) return;
    const request = owner.current;
    if (request && request.view.projectId === projectId) {
      const name = canonicalNameFor(request);
      if (!request.view.edited && request.view.name !== name
        && (request.view.phase === 'draft' || request.view.phase === 'saved')) {
        request.view = { ...request.view, name };
        setView(request.view);
      }
    }
  }, [destination, projectId, projectName]);

  const current = (request: RenameOwner): boolean => {
    if (!mounted.current || owner.current !== request || !request.active) return false;
    if (isRenameSurface(destination, request.view.projectId)) return true;
    retire();
    return false;
  };

  const publish = (request: RenameOwner, next: ProjectRenameView) => {
    if (!current(request)) return;
    request.view = next;
    setView(next);
  };

  const begin = (id: string, fallbackName: string) => {
    if (!mounted.current || reservation.current || !isRenameSurface(destination, id)) return;
    retire();
    const observedCacheName = useLibraryStore.getState().projects.find(project => project.id === id)?.name;
    const name = observedCacheName ?? fallbackName;
    const next: ProjectRenameView = { projectId: id, name, edited: false, phase: 'draft', requestedName: null, storedName: null };
    owner.current = { active: true, view: next, canonicalName: name, observedCacheName, canonicalGeneration: 0, readGeneration: 0 };
    setView(next);
  };

  const changeName = (id: string, fallbackName: string, name: string) => {
    if (!owner.current && destination === 'detail') begin(id, fallbackName);
    const request = owner.current;
    if (!request || request.view.projectId !== id || reservation.current
      || (request.view.phase !== 'draft' && request.view.phase !== 'saved')) return;
    publish(request, { ...request.view, phase: 'draft', name, edited: true, requestedName: null, storedName: null });
  };

  const finish = () => {
    reservation.current = false;
    if (mounted.current) setBusy(false);
  };

  const runRename = async (request: RenameOwner, name: string) => {
    try {
      let receipt: Awaited<ReturnType<typeof renameReceipt>>;
      try {
        receipt = await renameReceipt(request.view.projectId, name);
      } catch (error) {
        const reason = refusedChangeWords(error, '');
        // A refusal with a reason wrote nothing, so the name is known without a check.
        publish(request, reason
          ? { ...request.view, phase: 'different', name, edited: true, requestedName: name, storedName: canonicalNameFor(request), reason }
          : { ...request.view, phase: 'unconfirmed', name, edited: true, requestedName: name, storedName: null });
        return;
      }
      if (!current(request)) return;
      if (receipt.status === 'missing') {
        publish(request, { ...request.view, phase: 'missing', name, edited: true, requestedName: name, storedName: null });
      } else if (receipt.id === request.view.projectId) {
        const canonicalName = useLibraryStore.getState().projects.find(project => project.id === receipt.id)?.name ?? receipt.name;
        request.canonicalName = canonicalName;
        publish(request, { ...request.view, phase: 'saved', name: canonicalName, edited: false, requestedName: name, storedName: receipt.name });
        if (destination === 'dock') retire();
      } else {
        publish(request, { ...request.view, phase: 'unconfirmed', name, edited: true, requestedName: name, storedName: null });
      }
    } finally {
      finish();
    }
  };

  const submit = () => {
    const request = owner.current;
    if (!request || reservation.current || !current(request)
      || (request.view.phase !== 'draft' && request.view.phase !== 'saved')) return;
    const canonicalName = canonicalNameFor(request);
    const name = request.view.name.trim();
    if (!request.view.edited || !name || name === canonicalName) {
      publish(request, { ...request.view, phase: 'draft', name: canonicalName, edited: false, requestedName: null, storedName: null });
      return;
    }
    // Only an older, longer name can still be over it, and the field says so.
    if (name.length > MAX_PROJECT_NAME_CHARS) return;
    reservation.current = true;
    setBusy(true);
    publish(request, { ...request.view, phase: 'pending', name, requestedName: name, storedName: null });
    void runRename(request, name);
  };

  const checkStoredName = () => {
    const request = owner.current;
    if (!request || reservation.current || !current(request) || !request.view.requestedName
      || !['unconfirmed', 'matched', 'different', 'missing', 'unreadable'].includes(request.view.phase)) return;
    const name = request.view.requestedName;
    const generation = request.canonicalGeneration;
    reservation.current = true;
    setBusy(true);
    publish(request, { ...request.view, phase: 'checking' });
    void (async () => {
      try {
        let receipt: Awaited<ReturnType<typeof storedNameReceipt>>;
        try {
          receipt = await storedNameReceipt(request.view.projectId);
        } catch {
          publish(request, { ...request.view, phase: 'unreadable' });
          return;
        }
        if (!current(request)) return;
        request.readGeneration = generation;
        if (receipt === null) {
          publish(request, { ...request.view, phase: 'missing', storedName: null });
        } else if (receipt.id === request.view.projectId) {
          publish(request, { ...request.view, phase: receipt.name === name ? 'matched' : 'different', storedName: receipt.name });
        } else {
          publish(request, { ...request.view, phase: 'unreadable' });
        }
      } finally {
        finish();
      }
    })();
  };

  const cancelDraft = () => {
    const request = owner.current;
    if (!request || reservation.current || !current(request)
      || (request.view.phase !== 'draft' && request.view.phase !== 'saved')) return;
    const name = canonicalNameFor(request);
    publish(request, { ...request.view, phase: 'draft', name, edited: false, requestedName: null, storedName: null });
  };

  const useStoredName = () => {
    const request = owner.current;
    if (!request || reservation.current || !current(request) || request.view.storedName === null
      || (request.view.phase !== 'matched' && request.view.phase !== 'different')) return;
    canonicalNameFor(request);
    const name = request.readGeneration === request.canonicalGeneration ? request.view.storedName : request.canonicalName;
    request.canonicalName = name;
    publish(request, { ...request.view, phase: 'draft', name, edited: false, requestedName: null, storedName: null });
    if (destination === 'dock') retire();
  };

  const renameAgain = () => {
    const request = owner.current;
    if (!request || reservation.current || !current(request) || request.view.phase !== 'different'
      || request.view.requestedName === null) return;
    const name = request.view.requestedName;
    reservation.current = true;
    setBusy(true);
    publish(request, { ...request.view, phase: 'pending', name, storedName: null, reason: undefined });
    void runRename(request, name);
  };

  const close = () => {
    retire();
  };

  const readOnly = busy || (view !== null && view.phase !== 'draft' && view.phase !== 'saved');
  const canSubmit = !readOnly && view !== null && view.edited && view.name.trim().length > 0 && view.name.trim().length <= MAX_PROJECT_NAME_CHARS
    && view.name.trim() !== owner.current?.canonicalName;
  return { view: view && (projectId === undefined || view.projectId === projectId) ? view : null,
    busy, readOnly, canSubmit, begin, changeName, submit, cancelDraft, checkStoredName, renameAgain, useStoredName, close };
}

export type ProjectRenameWorkflow = ReturnType<typeof useProjectRenameWorkflow>;
