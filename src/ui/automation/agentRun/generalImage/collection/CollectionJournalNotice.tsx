import { useEffect, useRef, useState } from 'react';
import type { CollectionJournalProblem } from '@/lib/automation/generalImage/collectionJournalProblem';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { COLLECTION_COPY as COPY } from './collectionCopy';

const BUSY_CONTROL_CLASS = `${ASK_CONTROL_CLASS} aria-disabled:cursor-default`;

/** Explains why photo sets are off (`full`, `damaged`, `in-use`) and offers explicit set-aside recovery when damaged. */
export function CollectionJournalNotice({ problem, busy, inactive, canSetAside, onSetAside }: Readonly<{
  problem: CollectionJournalProblem;
  busy: boolean;
  inactive: boolean;
  canSetAside: boolean;
  onSetAside: () => Promise<void>;
}>) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Check Image Engine sits at the bottom of the panel; bring a newly reported reason into view immediately.
    if (typeof noticeRef.current?.scrollIntoView === 'function') noticeRef.current.scrollIntoView({ block: 'nearest' });
  }, [problem.kind, problem.canSetAside]);
  return <>
    <div ref={noticeRef} role="alert" className="grid gap-2 rounded border border-border bg-panel-raised p-3 text-primary">
      <p>{COPY.journalProblem[problem.kind]}</p>
      {problem.kind === 'damaged' && problem.canSetAside === true && canSetAside ? (
        <div>
          <button
            type="button"
            className={`${BUSY_CONTROL_CLASS} w-fit`}
            disabled={inactive}
            aria-disabled={busy || undefined}
            onClick={() => { if (!inactive && !busy) setConfirmOpen(true); }}
          >
            {COPY.journalSetAside}
          </button>
        </div>
      ) : null}
    </div>
    <ConfirmDialog
      open={confirmOpen}
      onOpenChange={open => { if (!inactive && !busy) setConfirmOpen(open); }}
      title={COPY.journalSetAsideTitle}
      body={COPY.journalSetAsideBody}
      confirmLabel={COPY.journalSetAsideConfirm}
      failureMessage={COPY.journalSetAsideFailed}
      tone="tool"
      onConfirm={onSetAside}
    />
  </>;
}
