import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';

/** What a new project starts from other than nothing: `create` makes it, setup included, in place of the store's own. */
export interface ProjectCreationStart {
  readonly id: string;
  readonly create: (name: string) => Promise<Readonly<{ id: string; name: string }>>;
}

export type ProjectCreationView =
  | { readonly phase: 'draft' | 'pending' | 'unconfirmed'; readonly name: string; readonly start?: ProjectCreationStart }
  | { readonly phase: 'created'; readonly project: Readonly<{ id: string; name: string }>; readonly canOpen: boolean };

interface CreationOwner {
  view: ProjectCreationView;
  active: boolean;
  pending: boolean;
}

type Destination = 'hub' | 'dock';

function isCreationSurface(destination: Destination): boolean {
  const library = useLibraryStore.getState();
  const hubOpen = useEditorStore.getState().hubOpen;
  return library.cullRequest === null && library.projectAutomationProjectId === null
    && (destination === 'hub'
      ? hubOpen && library.hubSection === 'projects'
        && !library.projects.some(
          project => project.id === library.hubProjectId
            && project.archivedAt === undefined && project.deletedAt === undefined,
        )
      : !hubOpen);
}

/**
 * Owns presentation and navigation for one explicit empty-project creation.
 * Departure permanently retires that ownership while an admitted native write
 * keeps its reservation until settlement. A rejection is not proof of absence:
 * useLibraryStore.createProject persists before publishing its cache.
 */
export function useProjectCreationWorkflow(destination: Destination, onOpenProjectIntent?: (projectId: string | null) => void) {
  const mounted = useRef(false);
  const owner = useRef<CreationOwner | null>(null);
  const [view, setView] = useState<ProjectCreationView | null>(null);
  const [pending, setPending] = useState(false);

  const retire = useCallback(() => {
    const request = owner.current;
    if (request) {
      request.active = false;
      if (!request.pending) owner.current = null;
    }
    if (mounted.current) setView(null);
  }, []);

  useLayoutEffect(() => {
    mounted.current = true;
    // Observe transitions, not just the latest location: away-and-back cannot
    // make an older request current again.
    const unsubscribeLibrary = useLibraryStore.subscribe((next, previous) => {
      if (next.hubSection !== previous.hubSection || next.hubProjectId !== previous.hubProjectId
        || next.cullRequest !== previous.cullRequest
        || next.projectAutomationProjectId !== previous.projectAutomationProjectId
        || !isCreationSurface(destination)) {
        if (owner.current) retire();
        return;
      }
      const request = owner.current;
      if (request?.active && request.view.phase === 'created' && next.projects !== previous.projects) {
        const shown = request.view;
        const canOpen = next.projects.some(project => project.id === shown.project.id);
        if (canOpen !== shown.canOpen) {
          request.view = { ...shown, canOpen };
          setView(request.view);
        }
      }
    });
    const unsubscribeEditor = useEditorStore.subscribe((next, previous) => {
      if (next.hubOpen === previous.hubOpen) return;
      if (owner.current) retire();
    });
    return () => {
      mounted.current = false;
      const request = owner.current;
      if (request) request.active = false;
      owner.current = null;
      unsubscribeLibrary();
      unsubscribeEditor();
    };
  }, [destination, retire]);

  const current = (request: CreationOwner): boolean => {
    if (!mounted.current || owner.current !== request || !request.active) return false;
    if (isCreationSurface(destination)) return true;
    retire();
    return false;
  };

  const publish = (request: CreationOwner, next: ProjectCreationView) => {
    if (!current(request)) return;
    request.view = next;
    setView(next);
  };

  const openDestination = (request: CreationOwner) => {
    if (!current(request) || request.view.phase !== 'created') return;
    const shown = request.view;
    if (!useLibraryStore.getState().projects.some(project => project.id === shown.project.id)) {
      publish(request, { ...shown, canOpen: false });
      return;
    }
    // Feedback leaves before the explicit handoff. A publication failure may
    // reopen only its exact created outcome, and only in the same owned grid.
    onOpenProjectIntent?.(shown.project.id);
    setView(null);
    try {
      useLibraryStore.getState().selectHubProject(shown.project.id);
    } catch {
      // A subscriber can throw after navigation has already taken effect.
    }
    const library = useLibraryStore.getState();
    if (useEditorStore.getState().hubOpen && library.hubSection === 'projects'
      && library.hubProjectId === shown.project.id) {
      retire();
    } else {
      onOpenProjectIntent?.(null);
      if (current(request)) publish(request, { ...shown, canOpen: library.projects.some(project => project.id === shown.project.id) });
    }
  };

  const begin = (opener: HTMLButtonElement, start?: ProjectCreationStart) => {
    if (!mounted.current || owner.current || !isCreationSurface(destination)) return;
    const next: ProjectCreationView = { phase: 'draft', name: '', ...(start ? { start } : {}) };
    owner.current = { view: next, active: true, pending: false };
    rememberDialogOpener(opener);
    setView(next);
  };

  const changeName = (shown: ProjectCreationView, name: string) => {
    const request = owner.current;
    if (!request || request.view !== shown || shown.phase !== 'draft' || !current(request)) return;
    publish(request, { ...shown, name });
  };

  const changeStart = (shown: ProjectCreationView, start: ProjectCreationStart | null) => {
    const request = owner.current;
    if (!request || request.view !== shown || shown.phase !== 'draft' || !current(request)) return;
    publish(request, { phase: 'draft', name: shown.name, ...(start ? { start } : {}) });
  };

  const create = async (request: CreationOwner, name: string, start?: ProjectCreationStart) => {
    try {
      let created: Readonly<{ id: string; name: string }>;
      try {
        const { id, name: actualName } = await (start?.create ?? useLibraryStore.getState().createProject)(name);
        created = { id, name: actualName };
      } catch {
        publish(request, { phase: 'unconfirmed', name });
        return;
      }
      if (!current(request)) return;
      publish(request, { phase: 'created', project: created,
        canOpen: useLibraryStore.getState().projects.some(project => project.id === created.id) });
      if (destination === 'hub') openDestination(request);
      else retire();
    } finally {
      request.pending = false;
      if (owner.current === request) {
        if (!request.active) owner.current = null;
        if (mounted.current) setPending(false);
      }
    }
  };

  const submit = (shown: ProjectCreationView) => {
    const request = owner.current;
    if (!request || request.view !== shown || request.pending || shown.phase !== 'draft'
      || !current(request)) return;
    const name = shown.name.trim();
    if (!name) return;
    request.pending = true;
    setPending(true);
    publish(request, { phase: 'pending', name });
    void create(request, name, shown.start);
  };

  const close = (shown: ProjectCreationView) => {
    const request = owner.current;
    if (!request || request.view !== shown || request.pending || !current(request)) return;
    retire();
  };

  const viewProjects = (shown: ProjectCreationView) => {
    const request = owner.current;
    if (!request || request.view !== shown || request.pending || !current(request)) return;
    retire();
    if (destination === 'dock') {
      try { openProjectHub({ section: 'projects', projectId: null }); }
      catch { /* A navigation publication error cannot revive retired creation feedback. */ }
    }
  };

  const openProject = (shown: ProjectCreationView) => {
    const request = owner.current;
    if (!request || request.view !== shown || request.pending || shown.phase !== 'created') return;
    openDestination(request);
  };

  return { view, pending, busy: pending || view !== null, begin, changeName, changeStart, submit, close, viewProjects, openProject };
}

export type ProjectCreationWorkflow = ReturnType<typeof useProjectCreationWorkflow>;
