import { Suspense, lazy, useState } from 'react';

import type { AgentRunHistoryEntryV1 } from '@/lib/automation/agent/run/agentRunHistoryStore';

/**
 * Collapsed "Insights" entry point above the stored-run list.
 *
 * The chart code is behind its own `React.lazy` chunk. `<details>` renders its
 * children whether or not it is open, so the panel is mounted only once the
 * disclosure has actually been expanded — otherwise opening the history panel
 * would pull the charts in regardless.
 *
 * The disclosure is chrome only: it re-uses the entries the history panel has
 * already loaded, reads no store, starts nothing, and grants no authority.
 */
const AgentRunInsightsPanelLazy = lazy(() =>
  import('./AgentRunInsightsPanel').then((module) => ({
    default: module.AgentRunInsightsPanel,
  })),
);

export function AgentRunInsightsDisclosure({
  entries,
}: {
  readonly entries: readonly AgentRunHistoryEntryV1[];
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <details
      className="mt-2 overflow-hidden rounded border border-border bg-panel text-[11px] text-secondary"
      data-testid="agent-run-insights"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      {/*
        No `aria-label` here: it REPLACES the computed name, and the name it
        replaced dropped the privacy claim below. The title span already
        supplies the short name, so the composed name now carries both.
      */}
      <summary
        className="focus-ring flex min-h-11 cursor-pointer items-center justify-between gap-2 px-2 py-1.5 hover:bg-hover"
      >
        <span className="min-w-0">
          <span className="block font-medium text-primary">Insights</span>
          {/* Wraps rather than truncating: the clipped half was the promise. */}
          <span className="block text-[10px] text-muted">
            Outcomes, tools, and effort across stored runs · this device only
          </span>
        </span>
      </summary>
      <div className="border-t border-border p-2">
        {expanded ? (
          <Suspense
            fallback={
              <p className="text-[11px] text-secondary" role="status">
                Loading insights…
              </p>
            }
          >
            <AgentRunInsightsPanelLazy entries={entries} />
          </Suspense>
        ) : null}
      </div>
    </details>
  );
}
