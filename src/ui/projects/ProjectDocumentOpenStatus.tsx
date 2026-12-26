import { useEffect, useRef } from 'react';

import { CircleAlert } from 'lucide-react';

import { useOpeningWait } from '@/ui/primitives/useOpeningWait';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';
import type { ProjectDocumentOpenStatusValue } from './useProjectDocumentOpenWorkflow';

/** Retry stays mounted (aria-disabled) while an attempt runs so keyboard focus survives a refusal. */
export function ProjectDocumentOpenStatus({ status, busy, onRetry, onDismiss }: {
  status: ProjectDocumentOpenStatusValue | null;
  busy: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const phase = status?.phase ?? null;
  const openingWait = useOpeningWait();
  const retryRef = useRef<HTMLButtonElement>(null);
  const previousPhase = useRef(phase);
  useEffect(() => {
    const wasPending = previousPhase.current === 'pending';
    previousPhase.current = phase;
    if (!wasPending || (phase !== 'refused' && phase !== 'not-opened')) return;
    const active = document.activeElement;
    if (active === null || active === document.body) retryRef.current?.focus();
  }, [phase]);
  if (!status || (phase === 'pending' && openingWait !== null)) return null;
  const { target } = status;
  const pending = phase === 'pending';
  const retryBlocked = pending || busy;
  return (
    <div
      // A refusal is also a notice, which says its reason; reading it here too would say it twice.
      aria-live={phase === 'refused' ? 'off' : 'polite'}
      className={`mt-2 flex flex-wrap items-center gap-2 rounded-floating px-3 py-2 text-[12px] text-primary ${phase === 'refused' ? 'border border-danger bg-danger-surface' : 'bg-panel'}`}
      data-project-document-open-status={phase ?? undefined}
      role="status"
    >
      {phase === 'refused' ? <CircleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-danger" /> : null}
      <div className="min-w-0 flex-1 break-words">
        <p>{pending
          ? PROJECT_DETAIL_COPY.openPending(target.title, target.projectName, target.versionDescription)
          : PROJECT_DETAIL_COPY.openNotOpened(target.title, target.projectName, target.versionDescription)}</p>
        {status.reason ? <p className="mt-1 text-[11px] text-secondary">{status.reason}</p> : null}
      </div>
      {phase !== 'unavailable' ? (
        <button
          aria-disabled={retryBlocked}
          className="btn btn-quiet focus-ring mo-press min-h-7 rounded border border-transparent bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
          onClick={() => { if (!retryBlocked) onRetry(); }}
          ref={retryRef}
          type="button"
        >
          {PROJECT_DETAIL_COPY.openRetry}
        </button>
      ) : null}
      {!pending ? (
        <button
          className="btn btn-quiet focus-ring mo-press min-h-7 rounded border border-transparent bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
          onClick={onDismiss}
          type="button"
        >
          {PROJECT_DETAIL_COPY.openDismiss}
        </button>
      ) : null}
    </div>
  );
}
