import { lazy, Suspense, useState } from 'react';

import type { AgentRunHistoryPanelProps } from '@/ui/automation/agentRun/AgentRunHistoryPanel';

/**
 * Receipt rows, compare, replay, and insights are useful only after the
 * collapsed history disclosure is opened. Load that local-only surface on the
 * same gesture that reveals it, rather than charging every first workspace
 * open for its renderer.
 */
const AgentRunHistoryPanel = lazy(async () => ({
  default: (await import('@/ui/automation/agentRun/AgentRunHistoryPanel')).AgentRunHistoryPanel,
}));

/**
 * The collapsed Run History entry point at the foot of the run workspace.
 *
 * The disclosure is chrome only. Everything it reveals is local, device-only
 * receipt history, and "Use as New Goal" hands the stored goal text back to
 * the caller for drafting or queueing — it never starts a run, grants consent,
 * or transfers authority; the caller reports the actual destination.
 */
export function RunHistoryDisclosure({
  now,
  onUseAsGoal,
  store,
}: {
  readonly now: AgentRunHistoryPanelProps['now'];
  readonly onUseAsGoal: NonNullable<AgentRunHistoryPanelProps['onUseAsGoal']>;
  readonly store: NonNullable<AgentRunHistoryPanelProps['store']>;
}) {
  const [open, setOpen] = useState(false);
  const [goalEntryId, setGoalEntryId] = useState<string | null>(null);

  return (
    <details
      className="mt-2 overflow-hidden rounded border border-border bg-panel text-[12px] text-secondary"
      data-testid="agent-run-history"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary
        aria-label="Run History"
        className="focus-ring flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 py-2 hover:bg-hover"
      >
        <span className="min-w-0">
          <span className="block text-[13px] font-medium text-primary">
            Run History
          </span>
          {/* Not truncated: this line says where the receipts live, and a
              sentence clipped mid-word is a bug rather than a density win. */}
          <span className="block text-[11px] text-muted">
            Recent run receipts · stored on this device only
          </span>
        </span>
      </summary>
      {open ? (
        <div className="border-t border-border p-3">
          <Suspense
            fallback={
              <p className="text-[12px] text-muted" role="status">
                Loading run history…
              </p>
            }
          >
            <AgentRunHistoryPanel
              goalHandoffState={{ entryId: goalEntryId, setEntryId: setGoalEntryId }}
              now={now}
              onUseAsGoal={onUseAsGoal}
              store={store}
            />
          </Suspense>
        </div>
      ) : null}
    </details>
  );
}
