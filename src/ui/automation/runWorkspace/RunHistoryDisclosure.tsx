import { lazy, Suspense, useState } from "react";

import type { AgentRunHistoryPanelProps } from "../AgentRunHistoryPanel";

/**
 * Receipt rows, compare, replay, and insights are useful only after the
 * collapsed history disclosure is opened. Load that local-only surface on the
 * same gesture that reveals it, rather than charging every first workspace
 * open for its renderer.
 */
const AgentRunHistoryPanel = lazy(async () => ({
  default: (await import("../AgentRunHistoryPanel")).AgentRunHistoryPanel,
}));

/**
 * The collapsed Run History entry point at the foot of the run workspace.
 *
 * The disclosure is chrome only. Everything it reveals is local, device-only
 * receipt history, and "Use as New Goal" hands the stored goal text back to
 * the caller as a draft — it never starts a run, grants consent, or transfers
 * any authority; the caller decides whether drafting is allowed at all.
 */
export function RunHistoryDisclosure({
  now,
  onUseAsGoal,
  store,
}: {
  readonly now: AgentRunHistoryPanelProps["now"];
  readonly onUseAsGoal: (goalText: string) => void;
  readonly store: NonNullable<AgentRunHistoryPanelProps["store"]>;
}) {
  const [open, setOpen] = useState(false);

  return (
    <details
      className="mt-2 overflow-hidden rounded border border-border bg-panel text-[11px] text-secondary"
      data-testid="agent-run-history"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary
        aria-label="Run History"
        className="focus-ring flex min-h-11 cursor-pointer items-center justify-between gap-2 px-2 py-1.5 hover:bg-hover"
      >
        <span className="min-w-0">
          <span className="block font-medium text-primary">Run History</span>
          <span className="block truncate text-[10px] text-muted">
            Recent run receipts · stored on this device only
          </span>
        </span>
      </summary>
      {open ? (
        <div className="border-t border-border p-2">
          <Suspense
            fallback={
              <p className="text-[11px] text-muted" role="status">
                Loading run history…
              </p>
            }
          >
            <AgentRunHistoryPanel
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
