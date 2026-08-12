import { useEffect, useState } from "react";

import {
  AGENT_RUN_BURNDOWN_BP_MAX,
  AGENT_RUN_BURNDOWN_KIND_NOTES,
  projectAgentRunBurndown,
  type AgentRunBurndownAxisV1,
  type AgentRunBurndownKind,
  type AgentRunBurndownPressure,
} from "@/lib/automation/agent/agentRunBurndown";
import type { AgentRunBudgetV1 } from "@/lib/automation/agent/agentRunProtocol";
import type { AgentRunTelemetryLiveViewV1 } from "@/lib/automation/agent/agentRunTelemetry";
import { ElapsedMeter } from "./ElapsedMeter";

/**
 * Track geometry, in the bar's own viewBox units. Integer-scaled per axis.
 *
 * The track is drawn full-bleed across its row (`preserveAspectRatio="none"`),
 * so these stay pure viewBox units and the fill width remains the same integer
 * share of the track it has always been.
 */
const BAR_TRACK_WIDTH = 34;
const BAR_HEIGHT = 5;
const BAR_RADIUS = 2.5;

/**
 * Group order. Capacity first because it is the axis that moves every turn;
 * Authority second because it is the one a person has to think about.
 */
const KIND_ORDER: readonly AgentRunBurndownKind[] = Object.freeze([
  "cost",
  "authority",
]);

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

/**
 * One axis: its counts on their own line, then a full-width bar beneath.
 *
 * The counts lead because they are the fact; the bar is the shape of the fact.
 * Nothing here truncates — an axis whose pressure word makes the line too long
 * wraps rather than eliding, because a clipped "Exhaus…" is a bug.
 */
function BudgetAxisMeter({
  axis,
  reducedMotion,
}: {
  readonly axis: AgentRunBurndownAxisV1;
  readonly reducedMotion: boolean;
}) {
  const filled = burndownBarWidth(axis.fractionBp);
  return (
    <div className="min-w-0">
      <span className={"block " + PRESSURE_TEXT_CLASS[axis.pressure]}>
        {axis.label} {axis.used}/{axis.cap}
        {axis.pressure === "ample" ? null : ` ${axis.pressureLabel}`}
      </span>
      <span
        aria-label={`${axis.label} budget`}
        aria-valuemax={axis.cap}
        aria-valuemin={0}
        aria-valuenow={axis.used}
        aria-valuetext={axis.valueText}
        className="mt-1 block"
        data-agent-burndown-axis={axis.id}
        data-agent-burndown-pressure={axis.pressure}
        role="progressbar"
      >
        <svg
          aria-hidden="true"
          className="block h-[5px] w-full"
          preserveAspectRatio="none"
          viewBox={`0 0 ${BAR_TRACK_WIDTH} ${BAR_HEIGHT}`}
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
    </div>
  );
}

/**
 * One ADR 0025 budget kind and the axes that meter it, under the kind's own
 * label and its one-sentence note.
 *
 * The note is the whole reason spend can read as information rather than
 * alarm: "Edits 3/4" is frightening until you know an edit allowance is a
 * ceiling on unreviewed editing rather than a countdown to a locked-out app.
 * Both the labels and the notes are the burndown module's own closed copy.
 */
function BudgetKindGroup({
  axes,
  kind,
  reducedMotion,
}: {
  readonly axes: readonly AgentRunBurndownAxisV1[];
  readonly kind: AgentRunBurndownKind;
  readonly reducedMotion: boolean;
}) {
  const first = axes[0];
  if (!first) return null;
  return (
    <section data-agent-burndown-kind={kind}>
      {/* Deliberately not a heading element: region heading levels belong to
          the workspace shell, and a group label here would nest under nothing. */}
      <p className="font-medium uppercase tracking-wide text-muted">
        {first.kindLabel}
      </p>
      {/* 8 for the note, 12 between axes, 16 between groups: the gaps alone
          say which line belongs to which meter. */}
      <div className="mt-2 grid gap-3">
        {axes.map((axis) => (
          <BudgetAxisMeter
            axis={axis}
            key={axis.id}
            reducedMotion={reducedMotion}
          />
        ))}
      </div>
      <p className="mt-2 leading-4 text-muted">
        {AGENT_RUN_BURNDOWN_KIND_NOTES[kind]}
      </p>
    </section>
  );
}

/**
 * The live budget HUD: a burndown bar per budgeted resource above the elapsed
 * clock, so a run's approach to a ceiling is visible before dispatch refuses
 * it with `budget-exhausted`.
 *
 * The axes are grouped by the ADR 0025 kind the burndown projection already
 * declares — Capacity, which a new run refills, and Authority, which it does
 * not — with each group's one-sentence note beneath it. A count on its own is
 * an alarm; a count under the sentence that says what running out of it costs
 * you is information, which is the only thing this row is for.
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
      className="numeric mt-3 grid gap-4 rounded border border-border bg-panel p-3 text-[11px] text-muted"
      data-agent-burndown-pressure={burndown.pressure}
      data-testid="agent-run-budget-meter"
      role="group"
    >
      {KIND_ORDER.map((kind) => (
        <BudgetKindGroup
          axes={burndown.axes.filter((axis) => axis.kind === kind)}
          key={kind}
          kind={kind}
          reducedMotion={reducedMotion}
        />
      ))}
      <div className="border-t border-border pt-2">
        <ElapsedMeter readElapsedMs={readElapsedMs} />
      </div>
      <p aria-live="polite" className="sr-only">
        {ANNOUNCED_PRESSURE[burndown.pressure]
          ? `Run budget ${burndown.pressureLabel}.`
          : ""}
      </p>
    </div>
  );
}
