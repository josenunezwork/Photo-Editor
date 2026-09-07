import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useLibraryStore } from '@/state/libraryStore';
import { createProjectContextController, type ProjectContextControllerOptions } from './projectContextController';

/** Fixed project/session owner; callback refs follow the live Canvas host without remounting forms. */
export function useProjectContextController(options: ProjectContextControllerOptions) {
  const live = useRef(options); live.current = options;
  const mounted = useRef(new Set<ReturnType<typeof createProjectContextController>>());
  const controller = useMemo(() => createProjectContextController({ projectId: options.projectId, assignmentId: options.assignmentId,
    installContext: (...args) => live.current.projectId === options.projectId && live.current.assignmentId === options.assignmentId
      && live.current.installContext(...args),
    invalidateContext: () => { if (live.current.projectId === options.projectId && live.current.assignmentId === options.assignmentId) live.current.invalidateContext(); },
    captureDirection: () => live.current.captureDirection?.() ?? Promise.resolve(null),
  }), [options.projectId, options.assignmentId]);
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
    return () => {
      window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', visibility); unsubscribe();
      owners.delete(controller);
      controller.deactivate();
      // StrictMode immediately reconnects this same owner; a real unmount still revokes authority synchronously.
      queueMicrotask(() => { if (!owners.has(controller)) controller.dispose(); });
    };
  }, [controller, options.projectId]);
  return { controller, snapshot };
}
