/**
 * Agent Run burndown — a pure projection from live telemetry to a bounded
 * view-model for the in-run budget HUD.
 *
 * The recorder in `agentRunTelemetry` already counts what a run has spent
 * (turns, mutation authority, visual observations) and how long the device has
 * waited on the provider. What it does not do is say how close any of those is
 * to its ceiling, so a run reads as healthy right up until dispatch refuses it
 * with `budget-exhausted`. This module turns those raw counts into one frozen
 * {@link AgentRunBurndownV1}: one axis per budgeted resource with an integer
 * basis-point fraction and a closed pressure level, plus a single overall
 * pressure.
 *
 * Invariants (enforced here and asserted by the colocated tests):
 *
 * 1. **Zero authority.** This is a legibility artifact and nothing more. It
 *    never approves, consents, mints, extends, or refuses anything, and no
 *    execution layer reads it. The real fence stays where it already is: the
 *    dispatch check in the workspace that rejects a mutating proposal once any
 *    single axis reaches its cap. Overall pressure mirrors that OR — it is the
 *    most severe axis, because one exhausted axis stops a mutating run.
 * 2. **Pure and deterministic.** No DOM, no React, no I/O, no clock. Every
 *    figure is an integer; ratios are basis points (0..10,000), never floats.
 *    Identical inputs produce identical output.
 * 3. **Fail closed, pessimistically.** A corrupt number cannot be shown as
 *    headroom. A non-finite or negative `cap` clamps to 0 and a non-finite
 *    `used` clamps to `cap`, so unreadable input reads as `exhausted` rather
 *    than as room to spend. Output is never `NaN`, never `Infinity`, and
 *    `remaining` is never negative.
 * 4. **Closed copy.** Axis labels, unit nouns, pressure labels, and budget-kind
 *    labels and notes come from exhaustive local tables keyed by closed unions.
 *    No model text reaches this module; there is no fallback string.
 *
 * **ADR 0025 is visible here.** Each axis also declares which *kind* of budget
 * it meters: a `cost` axis is provider capacity that refills with a new run, an
 * `authority` axis is an ADR 0020 ceiling on unreviewed editing that a new run
 * does not raise. The classification is derived from `AGENT_RUN_COST_BUDGET`
 * and `AGENT_RUN_AUTHORITY_BUDGET` rather than restated, so the split that ADR
 * documents is the split this surface shows. It changes no figure — a kind is a
 * classification, not a quantity.
 *
 * **Cost is deliberately absent.** Nothing here estimates tokens, price, or
 * quota. The client never observes provider token usage — it sees only request
 * counts and locally measured wall-clock latency — so any money or token
 * figure on this surface would be fabricated. Latency figures are milliseconds
 * measured on this device. Like telemetry, nothing in this projection is
 * stored in a receipt or leaves the device.
 */
import {
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  type AgentRunBudgetV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_RUN_AUTHORITY_BUDGET,
  AGENT_RUN_COST_BUDGET,
} from '@/lib/automation/agent/agentRunBudget';
import type { AgentRunTelemetryLiveViewV1 } from './agentRunTelemetry';

export const AGENT_RUN_BURNDOWN_VERSION = 'agent-run-burndown-v1' as const;

/** Fractions are basis points: 10,000 bp is a fully consumed axis. */
export const AGENT_RUN_BURNDOWN_BP_MAX = 10_000;

/**
 * Named pressure thresholds over the consumed fraction, so the tests assert
 * the thresholds rather than restating magic numbers. Both are inclusive
 * lower bounds; `exhausted` is not a threshold at all but the exact condition
 * `remaining === 0`, which is what dispatch actually refuses on.
 */
export const AGENT_RUN_BURNDOWN_TIGHTENING_BP = 5_000;
export const AGENT_RUN_BURNDOWN_CRITICAL_BP = 7_500;

/** One axis per budgeted resource, in the order the HUD renders them. */
export const AGENT_RUN_BURNDOWN_AXIS_IDS = [
  'turns',
  'mutation-authority',
  'visual-observations',
] as const;

export type AgentRunBurndownAxisId = (typeof AGENT_RUN_BURNDOWN_AXIS_IDS)[number];

export type AgentRunBurndownPressure =
  | 'ample'
  | 'tightening'
  | 'critical'
  | 'exhausted';

/** ADR 0025's two kinds of budget. Spending one never widens the other. */
export type AgentRunBurndownKind = 'cost' | 'authority';

/** The `AgentRunBudgetV1` wire key each axis meters. */
const AXIS_BUDGET_KEY: Readonly<Record<AgentRunBurndownAxisId, keyof AgentRunBudgetV1>> =
  Object.freeze({
    turns: 'maxTurns',
    'mutation-authority': 'maxMutations',
    'visual-observations': 'maxVisualObservations',
  });

/**
 * Derived, never restated: an axis is `cost` only because its wire key is a
 * member of `AGENT_RUN_COST_BUDGET`, and `authority` only because its key is a
 * member of `AGENT_RUN_AUTHORITY_BUDGET`. Moving a key between those two frozen
 * budgets moves this classification with it, which is the whole point — the ADR
 * 0025 split has one definition and this surface reads it rather than copying
 * it.
 */
function axisBudgetKind(id: AgentRunBurndownAxisId): AgentRunBurndownKind {
  const key = AXIS_BUDGET_KEY[id];
  if (Object.prototype.hasOwnProperty.call(AGENT_RUN_COST_BUDGET, key)) return 'cost';
  if (Object.prototype.hasOwnProperty.call(AGENT_RUN_AUTHORITY_BUDGET, key)) return 'authority';
  // A key in neither frozen budget is unclassified. Fail closed to `authority`:
  // "refills with a new run" is the permissive claim, so it is never the guess.
  return 'authority';
}

export const AGENT_RUN_BURNDOWN_AXIS_KIND: Readonly<
  Record<AgentRunBurndownAxisId, AgentRunBurndownKind>
> = Object.freeze(
  Object.fromEntries(
    AGENT_RUN_BURNDOWN_AXIS_IDS.map((id) => [id, axisBudgetKind(id)]),
  ) as Record<AgentRunBurndownAxisId, AgentRunBurndownKind>,
);

/** Short kind labels. The HUD groups its meters under exactly these words. */
export const AGENT_RUN_BURNDOWN_KIND_LABELS: Readonly<
  Record<AgentRunBurndownKind, string>
> = Object.freeze({
  cost: 'Capacity',
  authority: 'Authority',
});

/** One sentence each on what a new run does, and does not, give back. */
export const AGENT_RUN_BURNDOWN_KIND_NOTES: Readonly<
  Record<AgentRunBurndownKind, string>
> = Object.freeze({
  cost: 'Refills with a new run.',
  authority:
    'A new run does not raise this. It is the ceiling on unreviewed editing.',
});

/**
 * Short axis labels. These are exactly the words the meter row has always
 * used, so the HUD is a change in presentation and not a change in
 * vocabulary.
 */
export const AGENT_RUN_BURNDOWN_AXIS_LABELS: Readonly<
  Record<AgentRunBurndownAxisId, string>
> = Object.freeze({
  turns: 'Turn',
  'mutation-authority': 'Edits',
  'visual-observations': 'Observations',
});

/** Plural unit nouns used by the spoken value text ("3 of 8 turns used"). */
export const AGENT_RUN_BURNDOWN_AXIS_UNITS: Readonly<
  Record<AgentRunBurndownAxisId, string>
> = Object.freeze({
  turns: 'turns',
  'mutation-authority': 'edits',
  'visual-observations': 'observations',
});

/** Pressure copy. Never colour alone — the renderer speaks these words. */
export const AGENT_RUN_BURNDOWN_PRESSURE_LABELS: Readonly<
  Record<AgentRunBurndownPressure, string>
> = Object.freeze({
  ample: 'Ample',
  tightening: 'Tightening',
  critical: 'Critical',
  exhausted: 'Exhausted',
});

/** Severity order, ascending. The overall pressure is the maximum of it. */
const PRESSURE_SEVERITY: Readonly<Record<AgentRunBurndownPressure, number>> =
  Object.freeze({
    ample: 0,
    tightening: 1,
    critical: 2,
    exhausted: 3,
  });

/** Ceilings for the pass-through duration and count clamps. */
const MAX_SAFE_MS = 2 ** 31 - 1;
const MAX_SAFE_COUNT = 2 ** 31 - 1;

/** Protocol ceilings per axis; a cap can never exceed its own protocol max. */
const AXIS_PROTOCOL_MAX: Readonly<Record<AgentRunBurndownAxisId, number>> =
  Object.freeze({
    turns: MAX_AGENT_TURNS,
    'mutation-authority': MAX_AGENT_MUTATIONS,
    'visual-observations': MAX_AGENT_VISUAL_OBSERVATIONS,
  });

export interface AgentRunBurndownAxisV1 {
  readonly id: AgentRunBurndownAxisId;
  readonly label: string;
  /** Which ADR 0025 budget this axis meters. A classification, not a quantity. */
  readonly kind: AgentRunBurndownKind;
  readonly kindLabel: string;
  readonly used: number;
  readonly cap: number;
  readonly remaining: number;
  /** Consumed fraction in basis points, integer, clamped 0..10,000. */
  readonly fractionBp: number;
  readonly pressure: AgentRunBurndownPressure;
  readonly pressureLabel: string;
  /** Spoken form for `aria-valuetext`, e.g. "3 of 8 turns used — Tightening". */
  readonly valueText: string;
}

export interface AgentRunBurndownProviderV1 {
  /** Settled provider requests observed so far. */
  readonly requestCount: number;
  /** `totalLatencyMs / requestCount`, integer ms; 0 when nothing has settled. */
  readonly meanLatencyMs: number;
  readonly lastLatencyMs: number | null;
  readonly maxLatencyMs: number;
  readonly inFlight: boolean;
  /** Duration of the in-flight request at projection time, or null. */
  readonly inFlightMs: number | null;
}

export interface AgentRunBurndownV1 {
  readonly version: typeof AGENT_RUN_BURNDOWN_VERSION;
  readonly axes: readonly AgentRunBurndownAxisV1[];
  /** The most severe axis pressure; what the run as a whole is up against. */
  readonly pressure: AgentRunBurndownPressure;
  readonly pressureLabel: string;
  readonly provider: AgentRunBurndownProviderV1;
  readonly elapsedMs: number;
}

/**
 * Clamps a cap pessimistically: anything unreadable becomes 0, which reads as
 * `exhausted` rather than as invented headroom.
 */
function clampCap(value: number, protocolMax: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(0, Math.trunc(value)), protocolMax);
}

/**
 * Clamps usage pessimistically: an unreadable count becomes the whole cap, so
 * a corrupt counter can never under-report what a run has already spent.
 */
function clampUsed(value: number, cap: number): number {
  if (!Number.isFinite(value)) return cap;
  return Math.min(Math.max(0, Math.trunc(value)), cap);
}

/** Non-negative integer clamp for a duration or count. */
function clampNonNegative(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(0, Math.trunc(value)), max);
}

/**
 * Consumed fraction in basis points. A zero cap is fully consumed by
 * definition: there was never anything to spend.
 */
export function burndownFractionBp(used: number, cap: number): number {
  if (cap <= 0) return AGENT_RUN_BURNDOWN_BP_MAX;
  const bp = Math.round((used * AGENT_RUN_BURNDOWN_BP_MAX) / cap);
  return Math.min(Math.max(0, bp), AGENT_RUN_BURNDOWN_BP_MAX);
}

/**
 * Pressure for one axis. `exhausted` is `remaining === 0` exactly — never a
 * rounded fraction — because that is the condition dispatch refuses on.
 */
export function burndownPressure(
  remaining: number,
  fractionBp: number,
): AgentRunBurndownPressure {
  if (remaining <= 0) return 'exhausted';
  if (fractionBp >= AGENT_RUN_BURNDOWN_CRITICAL_BP) return 'critical';
  if (fractionBp >= AGENT_RUN_BURNDOWN_TIGHTENING_BP) return 'tightening';
  return 'ample';
}

function projectAxis(
  id: AgentRunBurndownAxisId,
  rawUsed: number,
  rawCap: number,
): AgentRunBurndownAxisV1 {
  const cap = clampCap(rawCap, AXIS_PROTOCOL_MAX[id]);
  const used = clampUsed(rawUsed, cap);
  const remaining = cap - used;
  const fractionBp = burndownFractionBp(used, cap);
  const pressure = burndownPressure(remaining, fractionBp);
  const pressureLabel = AGENT_RUN_BURNDOWN_PRESSURE_LABELS[pressure];
  const kind = AGENT_RUN_BURNDOWN_AXIS_KIND[id];
  return Object.freeze({
    id,
    label: AGENT_RUN_BURNDOWN_AXIS_LABELS[id],
    kind,
    kindLabel: AGENT_RUN_BURNDOWN_KIND_LABELS[kind],
    used,
    cap,
    remaining,
    fractionBp,
    pressure,
    pressureLabel,
    valueText: `${used} of ${cap} ${AGENT_RUN_BURNDOWN_AXIS_UNITS[id]} used — ${pressureLabel}`,
  });
}

/**
 * Projects one live telemetry view against the run's budget.
 *
 * The `budget` argument is authoritative for the caps and the live view is
 * authoritative for usage, so a live view built against a different budget
 * cannot silently widen a ceiling here; usage clamps into the supplied cap
 * instead.
 */
export function projectAgentRunBurndown(
  live: AgentRunTelemetryLiveViewV1,
  budget: AgentRunBudgetV1,
): AgentRunBurndownV1 {
  const axes: readonly AgentRunBurndownAxisV1[] = Object.freeze([
    projectAxis('turns', live.turns.used, budget.maxTurns),
    projectAxis(
      'mutation-authority',
      live.mutationAuthority.used,
      budget.maxMutations,
    ),
    projectAxis(
      'visual-observations',
      live.visualObservations.used,
      budget.maxVisualObservations,
    ),
  ]);

  let pressure: AgentRunBurndownPressure = 'ample';
  for (const axis of axes) {
    if (PRESSURE_SEVERITY[axis.pressure] > PRESSURE_SEVERITY[pressure]) {
      pressure = axis.pressure;
    }
  }

  const requestCount = clampNonNegative(live.provider.requestCount, MAX_SAFE_COUNT);
  const totalLatencyMs = clampNonNegative(live.provider.totalLatencyMs, MAX_SAFE_MS);
  const lastLatencyMs =
    live.provider.lastLatencyMs === null
      ? null
      : clampNonNegative(live.provider.lastLatencyMs, MAX_SAFE_MS);
  const inFlightMs =
    live.providerRequestInFlightMs === null
      ? null
      : clampNonNegative(live.providerRequestInFlightMs, MAX_SAFE_MS);

  return Object.freeze({
    version: AGENT_RUN_BURNDOWN_VERSION,
    axes,
    pressure,
    pressureLabel: AGENT_RUN_BURNDOWN_PRESSURE_LABELS[pressure],
    provider: Object.freeze({
      requestCount,
      meanLatencyMs:
        requestCount > 0 ? Math.round(totalLatencyMs / requestCount) : 0,
      lastLatencyMs,
      maxLatencyMs: clampNonNegative(live.provider.maxLatencyMs, MAX_SAFE_MS),
      inFlight: inFlightMs !== null,
      inFlightMs,
    }),
    elapsedMs: clampNonNegative(live.elapsedMs, MAX_SAFE_MS),
  });
}
