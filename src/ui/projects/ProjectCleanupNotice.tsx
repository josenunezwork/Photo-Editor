import clsx from 'clsx';

import { useLibraryStore } from '@/state/libraryStore';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { PROJECT_CLEANUP_COPY } from './projectCleanupCopy';

/** The journal survives navigation/reload; retries use only its inspected operation IDs. */
export function ProjectCleanupNotice({ className }: Readonly<{ className?: string }>) {
  const pending = useLibraryStore((state) => state.pendingProjectCleanup);
  const status = useLibraryStore((state) => state.projectCleanupStatus);
  const retry = useLibraryStore((state) => state.retryProjectCleanup);
  if (pending.length === 0) return null;
  const busy = status === 'retrying';
  return (
    <section aria-label={PROJECT_CLEANUP_COPY.label} className={clsx('flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-floating bg-panel-raised px-3 py-2 text-[12px] leading-4 text-primary', className)}>
      <div aria-live="polite" className="min-w-0 flex-1 basis-60" role="status">
        <p>{pending.some((entry) => entry.projectId === null)
          ? PROJECT_CLEANUP_COPY.unreadable
          : PROJECT_CLEANUP_COPY.pending(pending.length)}</p>
        {status === 'error' ? <p className="mt-1 text-secondary">{PROJECT_CLEANUP_COPY.retryFailed}</p> : null}
      </div>
      <button
        aria-busy={busy}
        aria-disabled={busy}
        className="btn btn-quiet focus-ring mo-press min-h-7 shrink-0 rounded border border-transparent bg-button-fill px-3 font-medium text-primary transition-colors duration-150 hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
        onClick={() => { if (!busy) void retry(); }}
        type="button"
      >
        <SteadyLabel busy={busy} rest={PROJECT_CLEANUP_COPY.retry} working={PROJECT_CLEANUP_COPY.retrying} />
      </button>
    </section>
  );
}
