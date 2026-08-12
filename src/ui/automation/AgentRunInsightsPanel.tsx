import { useId, useMemo } from "react";

import {
  buildAgentRunInsightsV1,
  formatAgentRunInsightsScaled,
  type AgentRunInsightsStopReasonV1,
  type AgentRunInsightsToneCountV1,
  type AgentRunInsightsToolRowV1,
  type AgentRunInsightsTurnBucketV1,
} from "@/lib/automation/agent/agentRunInsights";
import type { AgentRunHistoryEntryV1 } from "@/lib/automation/agent/agentRunHistoryStore";
// IMP30 R0-P4 — the tone → chart colour map moved to the shared tone module so
// this panel and the history rows classify and colour outcomes from one file.
import { TONE_CHART_TEXT_CLASSES } from "./runWorkspace/runHistoryTone";

/**
 * Agent Run insights — a picture of the local history ledger.
 *
 * A thin renderer over {@link buildAgentRunInsightsV1}: every number shown here
 * comes from that frozen view-model, and the panel itself holds no state, reads
 * no store, and performs no I/O. The entries are the ones the history panel has
 * already loaded, so nothing here triggers a second read.
 *
 * **This data never leaves the browser.** It is derived in-tab from receipts
 * already stored in local IndexedDB; nothing is persisted, exported, or placed
 * in any network request.
 *
 * ## Accessibility contract
 * Charts are hand-written inline SVG with no dependency. Every chart that
 * carries information is an `img` role with an accessible name and an
 * `aria-describedby` target holding the same numbers as visible text, so no
 * figure is available only visually. The small bars inside a data table row are
 * `aria-hidden` because the identical numbers sit beside them in the same row.
 * Nothing in this panel animates or transitions in any motion preference, so
 * `prefers-reduced-motion: reduce` has nothing to suppress; the colocated test
 * pins that invariant.
 */
export interface AgentRunInsightsPanelProps {
  /** The list the history panel already loaded. Never re-read from the store. */
  readonly entries: readonly AgentRunHistoryEntryV1[];
}

/** Basis points are the model's unit; the chart viewBox uses them directly. */
const BASIS_POINT_SPAN = 10_000;

function percentText(shareBp: number): string {
  return `${Math.round(shareBp / 100).toString()}%`;
}

/**
 * Provider latency, to one decimal place.
 *
 * Deliberately **not** `runWorkspace/runDurationFormat.ts`'s `formatDurationMs`,
 * which this resembles but disagrees with: 1,050 ms renders `1.1s` here and
 * `1s` there. Latency lives in the 0.1–3 s band, where the tenth of a second is
 * the whole signal and the minute/hour tiers are unreachable; run elapsed time
 * is the opposite on both counts. Deduping the two would silently coarsen every
 * latency reading on this panel. The colocated test pins the divergent value.
 */
function formatMs(ms: number): string {
  if (ms < 1_000) return `${ms.toString()} ms`;
  const seconds = Math.round(ms / 100) / 10;
  return seconds < 60 ? `${seconds.toString()}s` : `${Math.round(ms / 1_000).toString()}s`;
}

function ToneBars({
  describedBy,
  rows,
}: {
  readonly describedBy: string;
  readonly rows: readonly AgentRunInsightsToneCountV1[];
}) {
  return (
    <svg
      aria-describedby={describedBy}
      aria-label="Stored run outcomes by tone"
      className="mt-1 h-16 w-full"
      preserveAspectRatio="none"
      role="img"
      viewBox={`0 0 ${BASIS_POINT_SPAN.toString()} ${(rows.length * 25).toString()}`}
    >
      {rows.map((row, index) => (
        <g className={TONE_CHART_TEXT_CLASSES[row.tone]} key={row.tone}>
          <rect
            fill="currentColor"
            height={16}
            opacity={0.18}
            width={BASIS_POINT_SPAN}
            x={0}
            y={index * 25}
          />
          <rect
            fill="currentColor"
            height={16}
            width={row.shareBp}
            x={0}
            y={index * 25}
          />
        </g>
      ))}
    </svg>
  );
}

function TurnHistogram({
  buckets,
  describedBy,
}: {
  readonly buckets: readonly AgentRunInsightsTurnBucketV1[];
  readonly describedBy: string;
}) {
  const peak = buckets.reduce((highest, bucket) => Math.max(highest, bucket.runs), 0);
  return (
    <svg
      aria-describedby={describedBy}
      aria-label="Turns used per stored run"
      className="mt-1 h-16 w-full text-accent"
      preserveAspectRatio="none"
      role="img"
      viewBox={`0 0 ${(buckets.length * 10).toString()} 100`}
    >
      {buckets.map((bucket, index) => {
        const height = peak === 0 ? 0 : Math.round((bucket.runs * 100) / peak);
        return (
          <rect
            fill="currentColor"
            height={height}
            key={bucket.turns}
            width={8}
            x={index * 10}
            y={100 - height}
          />
        );
      })}
    </svg>
  );
}

function Sparkline({
  describedBy,
  label,
  values,
}: {
  readonly describedBy: string;
  readonly label: string;
  readonly values: readonly number[];
}) {
  const peak = values.reduce((highest, value) => Math.max(highest, value), 0);
  const span = Math.max(1, values.length - 1);
  const points = values
    .map((value, index) => {
      const x = Math.round((index * 100) / span);
      const y = peak === 0 ? 100 : 100 - Math.round((value * 100) / peak);
      return `${x.toString()},${y.toString()}`;
    })
    .join(" ");
  return (
    <svg
      aria-describedby={describedBy}
      aria-label={label}
      className="mt-1 h-10 w-full text-accent"
      preserveAspectRatio="none"
      role="img"
      viewBox="0 0 100 100"
    >
      {values.length === 1 ? (
        <circle cx={0} cy={peak === 0 ? 100 : 0} fill="currentColor" r={3} />
      ) : (
        <polyline
          fill="none"
          points={points}
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={3}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

/** Decorative in-row bar; the same numbers sit beside it as text. */
function RowBar({ shareBp }: { readonly shareBp: number }) {
  return (
    <svg
      aria-hidden="true"
      className="h-1.5 w-full text-accent"
      preserveAspectRatio="none"
      viewBox={`0 0 ${BASIS_POINT_SPAN.toString()} 10`}
    >
      <rect fill="currentColor" height={10} opacity={0.18} width={BASIS_POINT_SPAN} x={0} y={0} />
      <rect fill="currentColor" height={10} width={shareBp} x={0} y={0} />
    </svg>
  );
}

function ToolTable({ rows }: { readonly rows: readonly AgentRunInsightsToolRowV1[] }) {
  return (
    <table className="mt-1 w-full border-collapse text-left text-[10px] text-secondary">
      <caption className="sr-only">
        Recorded calls per tool, with local outcomes and proven edits
      </caption>
      <thead>
        <tr className="text-muted">
          <th className="py-0.5 pr-1 font-medium" scope="col">
            Tool
          </th>
          <th className="py-0.5 pr-1 font-medium" scope="col">
            OK
          </th>
          <th className="py-0.5 pr-1 font-medium" scope="col">
            Refused
          </th>
          <th className="py-0.5 pr-1 font-medium" scope="col">
            Failed
          </th>
          <th className="py-0.5 pr-1 font-medium" scope="col">
            Skipped
          </th>
          <th className="py-0.5 font-medium" scope="col">
            Proven edits
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr className="border-t border-border align-top" key={row.tool}>
            <th className="py-0.5 pr-1 font-normal text-primary" scope="row">
              <span className="block break-all">{row.tool}</span>
              <span className="block text-muted">
                {row.calls} {row.calls === 1 ? "call" : "calls"} ·{" "}
                {percentText(row.okShareBp)} ok
              </span>
              <RowBar shareBp={row.okShareBp} />
            </th>
            <td className="py-0.5 pr-1">{row.ok}</td>
            <td className="py-0.5 pr-1">{row.rejected}</td>
            <td className="py-0.5 pr-1">{row.failed}</td>
            <td className="py-0.5 pr-1">{row.skipped}</td>
            <td className="py-0.5">{row.provenMutations}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StopReasonList({
  rows,
}: {
  readonly rows: readonly AgentRunInsightsStopReasonV1[];
}) {
  return (
    <ul aria-label="Recorded stop reasons" className="mt-1 space-y-1 text-[10px]">
      {rows.map((row) => (
        <li key={row.errorCode}>
          <span className="flex items-baseline justify-between gap-2">
            <span className="text-secondary">{row.label}</span>
            <span className="shrink-0 text-muted">
              {row.occurrences} in {row.runs}{" "}
              {row.runs === 1 ? "run" : "runs"} · {percentText(row.shareBp)}
            </span>
          </span>
          <RowBar shareBp={row.shareBp} />
        </li>
      ))}
    </ul>
  );
}

export function AgentRunInsightsPanel({ entries }: AgentRunInsightsPanelProps) {
  const insights = useMemo(() => buildAgentRunInsightsV1(entries), [entries]);
  const baseId = useId();
  const outcomesTableId = `${baseId}-outcomes`;
  const histogramTableId = `${baseId}-histogram`;
  const turnsTrendId = `${baseId}-turns-trend`;
  const latencyTrendId = `${baseId}-latency-trend`;

  const { effort, latency, trend } = insights;

  return (
    <section
      aria-label="Agent Run Insights"
      className="rounded border border-border bg-panel p-2"
      data-agent-run-insights
    >
      <p className="text-[10px] text-muted">
        Computed in this browser from runs already stored on this device.
        Nothing here is uploaded, exported, or sent to a provider.
      </p>

      {insights.excludedEntries > 0 ? (
        <p className="mt-1 text-[10px] text-muted" role="status">
          {insights.excludedEntries} stored{" "}
          {insights.excludedEntries === 1 ? "run" : "runs"} could not be read
          and {insights.excludedEntries === 1 ? "was" : "were"} left out of
          these figures.
        </p>
      ) : null}
      {insights.ignoredBeyondCap > 0 ? (
        <p className="mt-1 text-[10px] text-muted">
          {insights.ignoredBeyondCap} older{" "}
          {insights.ignoredBeyondCap === 1 ? "run is" : "runs are"} beyond the
          retention window and {insights.ignoredBeyondCap === 1 ? "is" : "are"}{" "}
          not counted.
        </p>
      ) : null}

      {insights.runsAnalyzed === 0 ? (
        <p className="mt-2 rounded border border-dashed border-border p-2 text-[11px] text-secondary">
          No finished runs yet. Once runs finish and are stored on this device,
          their outcomes, tools, and effort appear here.
        </p>
      ) : (
        <>
          <h4 className="mt-2 text-[11px] font-medium text-primary">
            Outcomes ({insights.runsAnalyzed}{" "}
            {insights.runsAnalyzed === 1 ? "run" : "runs"})
          </h4>
          <ToneBars
            describedBy={outcomesTableId}
            rows={insights.toneDistribution}
          />
          <table
            className="mt-1 w-full border-collapse text-left text-[10px] text-secondary"
            id={outcomesTableId}
          >
            <caption className="sr-only">Stored runs per outcome tone</caption>
            <thead>
              <tr className="text-muted">
                <th className="py-0.5 pr-1 font-medium" scope="col">
                  Outcome
                </th>
                <th className="py-0.5 pr-1 font-medium" scope="col">
                  Runs
                </th>
                <th className="py-0.5 font-medium" scope="col">
                  Share
                </th>
              </tr>
            </thead>
            <tbody>
              {insights.toneDistribution.map((row) => (
                <tr className="border-t border-border" key={row.tone}>
                  <th className="py-0.5 pr-1 font-normal text-primary" scope="row">
                    {row.label}
                  </th>
                  <td className="py-0.5 pr-1">{row.runs}</td>
                  <td className="py-0.5">{percentText(row.shareBp)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h4 className="mt-2 border-t border-border pt-2 text-[11px] font-medium text-primary">
            Tools
          </h4>
          {insights.tools.length === 0 ? (
            <p className="mt-1 text-[10px] text-muted">
              No tool calls were recorded in the stored runs.
            </p>
          ) : (
            <ToolTable rows={insights.tools} />
          )}

          <h4 className="mt-2 border-t border-border pt-2 text-[11px] font-medium text-primary">
            Stop reasons
          </h4>
          {insights.stopReasons.length === 0 ? (
            <p className="mt-1 text-[10px] text-muted">
              No stop reasons were recorded in the stored runs.
            </p>
          ) : (
            <StopReasonList rows={insights.stopReasons} />
          )}

          <h4 className="mt-2 border-t border-border pt-2 text-[11px] font-medium text-primary">
            Effort
          </h4>
          <p className="mt-1 text-[10px] text-secondary">
            Mean {formatAgentRunInsightsScaled(effort.meanTurnsScaled)} turns ·
            median {formatAgentRunInsightsScaled(effort.medianTurnsScaled)} turns
            · mean {formatAgentRunInsightsScaled(effort.meanProvenMutationsScaled)}{" "}
            proven edits · mean{" "}
            {formatAgentRunInsightsScaled(effort.meanVisualObservationsScaled)}{" "}
            visual observations
          </p>
          <TurnHistogram
            buckets={effort.turnHistogram}
            describedBy={histogramTableId}
          />
          <table
            className="mt-1 w-full border-collapse text-left text-[10px] text-secondary"
            id={histogramTableId}
          >
            <caption className="sr-only">Stored runs per turn count</caption>
            <thead>
              <tr className="text-muted">
                <th className="py-0.5 pr-1 font-medium" scope="col">
                  Turns
                </th>
                {effort.turnHistogram.map((bucket) => (
                  <th
                    className="py-0.5 pr-1 font-medium"
                    key={bucket.turns}
                    scope="col"
                  >
                    {bucket.turns}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-border">
                <th className="py-0.5 pr-1 font-normal text-primary" scope="row">
                  Runs
                </th>
                {effort.turnHistogram.map((bucket) => (
                  <td className="py-0.5 pr-1" key={bucket.turns}>
                    {bucket.runs}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
          {effort.runsWithoutTurns > 0 ? (
            <p className="mt-1 text-[10px] text-muted">
              {effort.runsWithoutTurns}{" "}
              {effort.runsWithoutTurns === 1 ? "run" : "runs"} recorded no turn
              at all and {effort.runsWithoutTurns === 1 ? "is" : "are"} outside
              this range.
            </p>
          ) : null}

          <h4 className="mt-2 border-t border-border pt-2 text-[11px] font-medium text-primary">
            Provider latency
          </h4>
          {latency.meanOfRunMeanLatencyMs === null ||
          latency.worstMaxLatencyMs === null ? (
            <p className="mt-1 text-[10px] text-muted">
              None of the stored runs recorded a provider request, so there is
              no latency to report.
            </p>
          ) : (
            <p className="mt-1 text-[10px] text-secondary">
              Mean {formatMs(latency.meanOfRunMeanLatencyMs)} across{" "}
              {latency.runsWithProviderRequests}{" "}
              {latency.runsWithProviderRequests === 1 ? "run" : "runs"} · worst
              observed {formatMs(latency.worstMaxLatencyMs)}
            </p>
          )}
          {latency.runsWithoutProviderRequests > 0 ? (
            <p className="mt-1 text-[10px] text-muted">
              {latency.runsWithoutProviderRequests}{" "}
              {latency.runsWithoutProviderRequests === 1 ? "run" : "runs"} made
              no provider request and{" "}
              {latency.runsWithoutProviderRequests === 1 ? "is" : "are"}{" "}
              excluded from these figures.
            </p>
          ) : null}

          <h4 className="mt-2 border-t border-border pt-2 text-[11px] font-medium text-primary">
            Trend (oldest to newest)
          </h4>
          <Sparkline
            describedBy={turnsTrendId}
            label="Turns per stored run, oldest to newest"
            values={trend.turnsPerRun}
          />
          <p className="text-[10px] text-muted" id={turnsTrendId}>
            Turns per run: {trend.turnsPerRun.join(", ")}
          </p>
          {trend.providerMeanLatencyMs.length > 0 ? (
            <>
              <Sparkline
                describedBy={latencyTrendId}
                label="Mean provider latency per stored run, oldest to newest"
                values={trend.providerMeanLatencyMs}
              />
              <p className="text-[10px] text-muted" id={latencyTrendId}>
                Mean provider latency in milliseconds:{" "}
                {trend.providerMeanLatencyMs.join(", ")}
              </p>
            </>
          ) : null}
        </>
      )}

      <h4 className="mt-2 border-t border-border pt-2 text-[11px] font-medium text-primary">
        What this shows
      </h4>
      <ul
        aria-label="Insight observations"
        className="mt-1 space-y-1 text-[10px] text-secondary"
      >
        {insights.observations.map((entry) => (
          <li
            className="rounded border border-border bg-input px-2 py-1"
            data-observation-code={entry.code}
            key={`${entry.code}:${entry.tool ?? ""}`}
          >
            {entry.text}
          </li>
        ))}
      </ul>
    </section>
  );
}
