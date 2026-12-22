import { useLibraryStore } from '@/state/libraryStore';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { PROJECT_CLEANUP_COPY } from './projectCleanupCopy';

/** The journal survives navigation/reload; retries use only its inspected operation IDs. */
export function ProjectCleanupNotice() {
  const pending = useLibraryStore((state) => state.pendingProjectCleanup);
  const status = useLibraryStore((state) => state.projectCleanupStatus);
  const retry = useLibraryStore((state) => state.retryProjectCleanup);
  if (pending.length === 0) return null;
  const busy = status === 'retrying';
  return (
    <section aria-label={PROJECT_CLEANUP_COPY.label} className="shrink-0 rounded-floating bg-panel-raised p-3 text-[12px] text-primary">
      <div aria-live="polite" role="status">
        <p>{pending.some((entry) => entry.projectId === null)
          ? PROJECT_CLEANUP_COPY.unreadable
          : PROJECT_CLEANUP_COPY.pending(pending.length)}</p>
        {status === 'error' ? <p className="mt-1 text-secondary">{PROJECT_CLEANUP_COPY.retryFailed}</p> : null}
      </div>
      <button
        aria-busy={busy}
        aria-disabled={busy}
        className="btn btn-quiet focus-ring mo-press mt-2 min-h-11 rounded border border-transparent bg-button-fill px-3 font-medium text-primary transition-colors duration-150 hover:bg-button-fill-hover"
        onClick={() => { if (!busy) void retry(); }}
        type="button"
      >
        <SteadyLabel busy={busy} rest={PROJECT_CLEANUP_COPY.retry} working={PROJECT_CLEANUP_COPY.retrying} />
      </button>
    </section>
  );
}
