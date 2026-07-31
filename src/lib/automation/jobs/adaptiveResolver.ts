import { parseAdaptiveGoalEnvelopeV1, type AdaptiveGoalEnvelopeV1 } from './goalEnvelope';
import type { AutomationJobAdaptiveVerificationReceipt, AutomationJobResolvedDecision } from './types';

export type AdaptiveMeasurementReceipt = Readonly<Record<string, number>>;

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

async function sha256(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const output = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(output), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function boundedMeasurement(receipt: AdaptiveMeasurementReceipt, metric: string): number {
  const value = receipt[metric];
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1_000_000) throw new TypeError(`Missing or invalid local measurement “${metric}”.`);
  return value;
}

function choose(min: number, max: number, signal: number): number {
  const normalized = Math.max(0, Math.min(1, signal / 10_000));
  return Math.round(min + (max - min) * normalized);
}

/**
 * Resolves a reviewed closed envelope from numeric local receipts only. It has
 * no provider, fetch, or mutable recipe dependency; the canonical digest is
 * the retry authority once persisted in the item ledger.
 */
export async function resolveAdaptiveGoalEnvelope(
  rawEnvelope: unknown,
  receipt: AdaptiveMeasurementReceipt,
): Promise<AutomationJobResolvedDecision> {
  const envelope = parseAdaptiveGoalEnvelopeV1(rawEnvelope);
  if (!envelope) throw new TypeError('Invalid adaptive goal envelope.');
  const measurements: Record<string, number> = {};
  for (const metric of envelope.measurement.metrics) measurements[metric] = boundedMeasurement(receipt, metric);
  const signal = Object.values(measurements).reduce((sum, value) => sum + Math.abs(value), 0) / Math.max(1, Object.keys(measurements).length);
  const operations = envelope.operations.map((entry) => ({
    operation: entry.operation,
    params: Object.fromEntries(entry.parameterBounds.map((bound) => {
      const proposed = bound.unit === 'boolean' ? (signal >= 5_000 ? bound.max : bound.min) : choose(bound.min, bound.max, signal);
      // A durable adaptive operation must earn a native revision. If the
      // normalized mapping lands on the active opacity exactly, select the
      // nearest deterministic in-bounds neighbor instead of issuing a no-op.
      if (entry.operation === 'set-layer-opacity' && bound.key === 'opacityBps'
        && proposed === measurements['opacity-basis-points']) {
        return [bound.key, proposed < bound.max ? proposed + 1 : proposed - 1];
      }
      return [bound.key, proposed];
    })),
  }));
  const postconditions = envelope.requiredPostconditions.map((condition) => {
    // A direct operation postcondition predicts the proposed value, never the
    // pre-mutation observation. The executor independently proves that this
    // value is actually present after the native N→N+1 mutation.
    const observed = condition.metric === 'opacity-basis-points'
      ? operations.find((entry) => entry.operation === 'set-layer-opacity')?.params.opacityBps ?? measurements[condition.metric]
      : condition.metric === 'visibility-basis-points'
        ? operations.find((entry) => entry.operation === 'set-layer-visibility')?.params.visibleBps ?? measurements[condition.metric]
        : measurements[condition.metric];
    if (observed === undefined) throw new TypeError(`Adaptive postcondition “${condition.metric}” has no local observation.`);
    const passed = condition.comparator === 'gte' ? observed + condition.tolerance >= condition.value : condition.comparator === 'lte' ? observed - condition.tolerance <= condition.value : Math.abs(observed - condition.value) <= condition.tolerance;
    return { metric: condition.metric, observed, passed };
  });
  const undecorated = { kind: 'adaptive-resolved-decision-v1' as const, measurements, operations, postconditions };
  return { ...undecorated, digest: await sha256(['gimpshop/adaptive-decision/v1', envelope, undecorated]) };
}

export function adaptiveDecisionPassesPostconditions(decision: AutomationJobResolvedDecision): boolean {
  return decision.postconditions.every((condition) => condition.passed);
}

/** Builds a separate after-state receipt; this is never inferred from the plan. */
export async function verifyAdaptiveGoalEnvelope(
  rawEnvelope: unknown,
  after: AdaptiveMeasurementReceipt,
): Promise<AutomationJobAdaptiveVerificationReceipt> {
  const envelope = parseAdaptiveGoalEnvelopeV1(rawEnvelope);
  if (!envelope) throw new TypeError('Invalid adaptive goal envelope.');
  const measurements: Record<string, number> = {};
  for (const metric of envelope.measurement.metrics) measurements[metric] = boundedMeasurement(after, metric);
  const postconditions = envelope.requiredPostconditions.map((condition) => {
    const observed = boundedMeasurement(after, condition.metric);
    const passed = condition.comparator === 'gte' ? observed + condition.tolerance >= condition.value : condition.comparator === 'lte' ? observed - condition.tolerance <= condition.value : Math.abs(observed - condition.value) <= condition.tolerance;
    return { metric: condition.metric, observed, passed };
  });
  const undecorated = { kind: 'adaptive-verification-v1' as const, measurements, postconditions };
  return { ...undecorated, digest: await sha256(['gimpshop/adaptive-verification/v1', envelope, undecorated]) };
}

/** Canonical replay check used by the durable ledger before accepting a receipt. */
export async function adaptiveDecisionMatchesEnvelope(envelope: AdaptiveGoalEnvelopeV1, decision: AutomationJobResolvedDecision): Promise<boolean> {
  try {
    const expected = await resolveAdaptiveGoalEnvelope(envelope, decision.measurements);
    return canonicalJson(expected) === canonicalJson(decision);
  } catch { return false; }
}

export async function adaptiveVerificationMatchesEnvelope(envelope: AdaptiveGoalEnvelopeV1, verification: AutomationJobAdaptiveVerificationReceipt): Promise<boolean> {
  try {
    const expected = await verifyAdaptiveGoalEnvelope(envelope, verification.measurements);
    return canonicalJson(expected) === canonicalJson(verification);
  } catch { return false; }
}
