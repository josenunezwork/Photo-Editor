import { PROJECT_DETAIL_COPY } from './projectDetailCopy';
import type { ProjectDocumentOpenStatusValue } from './useProjectDocumentOpenWorkflow';

export function ProjectDocumentOpenStatus({ status, busy, onRetry, onDismiss }: {
  status: ProjectDocumentOpenStatusValue | null;
  busy: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  if (!status) return null;
  const { target, phase } = status;
  const pending = phase === 'pending';
  return (
    <div
      aria-live="polite"
      className={`mt-2 flex flex-wrap items-center gap-2 rounded border px-3 py-2 text-[12px] text-primary ${phase === 'refused' ? 'border-danger bg-danger-surface' : 'border-border bg-panel'}`}
      data-project-document-open-status={phase}
      role="status"
    >
      <div className="min-w-0 flex-1 break-words">
        <p>{pending
          ? PROJECT_DETAIL_COPY.openPending(target.title, target.projectName, target.versionDescription)
          : PROJECT_DETAIL_COPY.openNotOpened(target.title, target.projectName, target.versionDescription)}</p>
        {status.reason ? <p className="mt-1 text-[11px] text-secondary">{status.reason}</p> : null}
      </div>
      {!pending ? (
        <>
          <button
            className="focus-ring min-h-7 rounded border border-control bg-input px-2 text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
            disabled={busy}
            onClick={onRetry}
            type="button"
          >
            {PROJECT_DETAIL_COPY.openRetry}
          </button>
          <button
            className="focus-ring min-h-7 rounded border border-control bg-input px-2 text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-hover [@media(pointer:coarse)]:min-h-11"
            onClick={onDismiss}
            type="button"
          >
            {PROJECT_DETAIL_COPY.openDismiss}
          </button>
        </>
      ) : null}
    </div>
  );
}
