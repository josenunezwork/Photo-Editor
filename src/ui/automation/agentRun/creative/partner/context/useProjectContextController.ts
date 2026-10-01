import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useLibraryStore } from '@/state/libraryStore';
import { createProjectContextController, type ProjectContextControllerOptions } from './projectContextController';

/** Fixed project/session owner; each operation captures the concrete current Canvas port. */
export function useProjectContextController(options: ProjectContextControllerOptions) {
  const latest = useRef(options); latest.current = options;
  const { projectId, assignmentId } = options;
  const mounted = useRef(new Set<ReturnType<typeof createProjectContextController>>());
  const owned = useMemo(() => {
    const callbacks = { current: latest.current };
    return { callbacks, controller: createProjectContextController({ projectId, assignmentId,
      get installContext() { return callbacks.current.installContext; },
      get invalidateContext() { return callbacks.current.invalidateContext; },
      get admission() { return callbacks.current.admission; },
      get captureDirection() { return callbacks.current.captureDirection; },
    }) };
  }, [projectId, assignmentId]);
  owned.callbacks.current = options;
  const controller = owned.controller;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useEffect(() => {
    const owners = mounted.current;
    owners.add(controller);
    void controller.refresh();
    const refresh = () => { void controller.refresh(); };
    const visibility = () => { if (document.visibilityState === 'visible') refresh(); };
    const unsubscribe = useLibraryStore.subscribe((state, previous) => {
      if (state.projects.find(project => project.id === options.projectId) !== previous.projects.find(project => project.id === options.projectId)) refresh();
    });
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', visibility);
    // A background tab receives neither focus nor visibilitychange, so the cross-tab
    // hint is what lets another tab's delete or Forget reach this owner at all.
    const unobserve = controller.observeContextChanges();
    return () => {
      unobserve();
      window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', visibility); unsubscribe();
      owners.delete(controller);
      controller.deactivate();
      // StrictMode immediately reconnects this same owner; a real unmount still revokes authority synchronously.
      queueMicrotask(() => { if (!owners.has(controller)) controller.dispose(); });
    };
  }, [controller, options.projectId]);
  return { controller, snapshot };
}
