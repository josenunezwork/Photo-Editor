import type { AgentShiftSnapshotV1 } from '@/lib/automation/project/jobs/shiftWindow';

import { agentShiftBurndownV1 } from './agentShiftBurndown';

export interface AgentShiftPanelProps {
  readonly snapshot?: AgentShiftSnapshotV1 | null;
  readonly nextNotBeforeAt?: number | null;
  readonly onEndShift?: (() => void) | null;
}

export function AgentShiftPanel({
  snapshot = null,
  nextNotBeforeAt = null,
  onEndShift = null,
}: AgentShiftPanelProps) {
  if (!snapshot) return null;
  const burndown = agentShiftBurndownV1(snapshot, nextNotBeforeAt);

  return (
    <section
      aria-label="Browser shift"
      className="rounded border border-accent-muted bg-accent-surface p-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[12px] font-medium text-primary">
            {snapshot.state === 'open' ? 'Browser Shift Running' : 'Browser Shift Stopped'}
          </h3>
          <p className="mt-1 text-[11px] leading-4 text-secondary">
            This tab must stay open. GIMPshop Web runs the queue in this browser tab — it cannot run with the tab closed, and a sleeping device pauses the shift.
          </p>
        </div>
        {snapshot.state === 'open' && onEndShift ? (
          <button
            className="btn btn-quiet focus-ring mo-press min-h-11 rounded border border-transparent bg-button-fill px-3 text-[11px] font-medium text-primary hover:bg-button-fill-hover"
            onClick={onEndShift}
            type="button"
          >
            End Shift
          </button>
        ) : null}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
        <div className="rounded border border-border bg-panel p-2">
          <dt className="text-muted">Completed</dt>
          <dd className="mt-0.5 font-medium tabular-nums text-primary">{burndown.completed}</dd>
        </div>
        <div className="rounded border border-border bg-panel p-2">
          <dt className="text-muted">Parked</dt>
          <dd className="mt-0.5 font-medium tabular-nums text-primary">{burndown.parked}</dd>
        </div>
        <div className="rounded border border-border bg-panel p-2">
          <dt className="text-muted">Failed</dt>
          <dd className="mt-0.5 font-medium tabular-nums text-primary">{burndown.failed}</dd>
        </div>
        <div className="rounded border border-border bg-panel p-2">
          <dt className="text-muted">Window</dt>
          <dd className="mt-0.5 font-medium text-primary">{burndown.window}</dd>
        </div>
      </dl>
      {burndown.nextStart ? (
        <p className="mt-2 text-[11px] leading-4 text-secondary">{burndown.nextStart}</p>
      ) : null}
    </section>
  );
}
