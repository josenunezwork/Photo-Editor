import { useEffect, useState } from "react";

import {
  AGENT_RUN_BURNDOWN_BP_MAX,
  projectAgentRunBurndown,
  type AgentRunBurndownAxisV1,
  type AgentRunBurndownPressure,
} from "@/lib/automation/agent/agentRunBurndown";
import type { AgentRunBudgetV1 } from "@/lib/automation/agent/agentRunProtocol";
import type { AgentRunTelemetryLiveViewV1 } from "@/lib/automation/agent/agentRunTelemetry";
import { ElapsedMeter } from "./ElapsedMeter";

/** Track geometry, in the bar's own viewBox units. Integer-scaled per axis. */
const BAR_TRACK_WIDTH = 34;
const BAR_HEIGHT = 5;
const BAR_RADIUS = 2.5;

/**
 * Pressure tone, exhaustive over the closed union. `ample` is deliberately the
 * inherited muted colour: it carries no colour signal, so it needs no word
 * beside it. Every level that *does* tint is also spelled out in the visible
 * label, so colour is never the only channel.
 */
const PRESSURE_TEXT_CLASS: Readonly<
  Record<AgentRunBurndownPressure, string>
> = Object.freeze({
  ample: "text-muted",
  tightening: "text-secondary",
  critical: "text-danger",
  exhausted: "text-danger",
});

const PRESSURE_FILL_CLASS: Readonly<
  Record<AgentRunBurndownPressure, string>
> = Object.freeze({
  ample: "fill-accent-muted",
  tightening: "fill-accent",
  critical: "fill-danger",
  exhausted: "fill-danger",
});

/** Pressure levels loud enough to interrupt a screen-reader user mid-run. */
const ANNOUNCED_PRESSURE: Readonly<
  Record<AgentRunBurndownPressure, boolean>
> = Object.freeze({
  ample: false,
  tightening: false,
  critical: true,
  exhausted: true,
});

/** Integer bar length for one axis; identical fractions give identical bars. */
export function burndownBarWidth(fractionBp: number): number {
  return Math.round((fractionBp * BAR_TRACK_WIDTH) / AGENT_RUN_BURNDOWN_BP_MAX);
}

/**
 * Reads the reduced-motion preference and tracks changes to it. Resolves to
 * `false` where `matchMedia` is unavailable (jsdom, older embedders), which is
 * the same default the global stylesheet assumes.
 */
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function")
      return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    if (typeof query.addEventListener !== "function") return;
    const update = () => setReduced(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

/** One axis: a hand-drawn bar, the same counts the row has always shown. */
function BudgetAxisMeter({
  axis,
  reducedMotion,
}: {
  readonly axis: AgentRunBurndownAxisV1;
  readonly reducedMotion: boolean;
}) {
  const filled = burndownBarWidth(axis.fractionBp);
  return (
    <span className="flex items-center gap-1.5">
      <span
        aria-label={`${axis.label} budget`}
        aria-valuemax={axis.cap}
        aria-valuemin={0}
        aria-valuenow={axis.used}
        aria-valuetext={axis.valueText}
        className="inline-flex"
        data-agent-burndown-axis={axis.id}
        data-agent-burndown-pressure={axis.pressure}
        role="progressbar"
      >
        <svg
          aria-hidden="true"
          className="block"
          height={BAR_HEIGHT}
          viewBox={`0 0 ${BAR_TRACK_WIDTH} ${BAR_HEIGHT}`}
          width={BAR_TRACK_WIDTH}
        >
          <rect
            className="fill-border"
            height={BAR_HEIGHT}
            rx={BAR_RADIUS}
            width={BAR_TRACK_WIDTH}
            x={0}
            y={0}
          />
          {filled > 0 ? (
            <rect
              className={
                PRESSURE_FILL_CLASS[axis.pressure] +
                (reducedMotion ? "" : " transition-[width] duration-200 ease-pro")
              }
              data-agent-burndown-fill={axis.id}
              height={BAR_HEIGHT}
              rx={BAR_RADIUS}
              width={filled}
              x={0}
              y={0}
            />
          ) : null}
        </svg>
      </span>
      <span className={PRESSURE_TEXT_CLASS[axis.pressure]}>
        {axis.label} {axis.used}/{axis.cap}
        {axis.pressure === "ample" ? null : ` ${axis.pressureLabel}`}
      </span>
    </span>
  );
}

/**
 * The live budget HUD: a burndown bar per budgeted resource beside the elapsed
 * clock, so a run's approach to a ceiling is visible before dispatch refuses
 * it with `budget-exhausted`.
 *
 * The HUD is a read-only projection of telemetry the workspace already holds.
 * It grants nothing, spends nothing, and cannot extend a budget; it renders
 * only while the caller has a live run, matching the meter row it replaces.
 *
 * Provider latency figures stay out of this row on purpose. The live view is
 * recomputed only when the workspace's telemetry memo re-runs, so an in-flight
 * duration shown here would be stale between transitions, and the journal view
 * is already where request count, last, and max latency belong.
 */
export function AgentRunBudgetHud({
  budget,
  readElapsedMs,
  telemetry,
}: {
  readonly budget: AgentRunBudgetV1;
  readonly readElapsedMs: () => number;
  readonly telemetry: AgentRunTelemetryLiveViewV1 | null;
}) {
  const reducedMotion = usePrefersReducedMotion();
  if (!telemetry) return null;
  const burndown = projectAgentRunBurndown(telemetry, budget);
  return (
    <div
      aria-label="Run budget meter"
      className="numeric mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded border border-border bg-panel px-2 py-1.5 text-[10px] text-muted"
      data-agent-burndown-pressure={burndown.pressure}
      data-testid="agent-run-budget-meter"
      role="group"
    >
      {burndown.axes.map((axis) => (
        <BudgetAxisMeter
          axis={axis}
          key={axis.id}
          reducedMotion={reducedMotion}
        />
      ))}
      <ElapsedMeter readElapsedMs={readElapsedMs} />
      <p aria-live="polite" className="sr-only">
        {ANNOUNCED_PRESSURE[burndown.pressure]
          ? `Run budget ${burndown.pressureLabel}.`
          : ""}
      </p>
    </div>
  );
}
