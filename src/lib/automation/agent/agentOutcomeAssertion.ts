/**
 * Closed outcome-expectation grammar and its local evaluator.
 *
 * An expectation is a bounded JSON document (<= 1,024 UTF-8 bytes, <= 6
 * assertions, whole-image scope only) whose metric vocabulary is EXACTLY the
 * closed union of the scalar basis-point measurements already emitted by two
 * existing local observation modules:
 *
 * - `agentImageInspection` (`AgentImageInspectionV1.metrics`): luminance
 *   percentiles, channel means, clipping, contrast, noise, edge sharpness,
 *   and alpha coverage.
 * - `agentCheckpointDiff` (`AgentCheckpointDiffResultV1.metrics`):
 *   changed-pixel coverage and mean/max absolute RGBA delta.
 *
 * No other metric exists here and none may be added without extending those
 * source modules first.
 *
 * Invariants (enforced by this module and asserted by its tests):
 *
 * 1. **Local only.** Parsing and evaluation are pure, synchronous-data
 *    functions over already-captured local receipts. This module performs no
 *    provider calls, no I/O, no DOM access, and never touches pixels.
 * 2. **Zero authority.** A verdict is a legibility artifact for the Agent Run
 *    UI. It can never approve, keep, undo, or revert a change, and it never
 *    consumes or grants budget by itself. Consent, budget, witness, and
 *    checkpoint enforcement live entirely in the existing execution layers;
 *    nothing in this module is accepted by them as an authority token.
 * 3. **Fail closed.** Every malformed expectation document is rejected with a
 *    coded reason from a closed set. The evaluator returns 'unverifiable'
 *    whenever any referenced metric is absent from the supplied observations
 *    (including non-whole-image observation scopes); it never guesses.
 * 4. **Bounded and deterministic.** Closed enums throughout; every observed
 *    value is a basis-point integer (0..10,000); identical expectations have
 *    an identical canonical form and SHA-256 fingerprint regardless of key
 *    order, whitespace, or assertion order.
 *
 * All user-facing copy for parse rejections and verdicts is enum-driven from
 * the exported closed copy table — model-authored text never enters it.
 */

import {
  AGENT_IMAGE_INSPECTION_V1,
  ownValue,
  type AgentImageInspectionMetric,
  type AgentImageInspectionV1,
} from './agentImageInspectionProtocol';
import type { AgentCheckpointDiffResultV1 } from './agentObservationContractV2';
import { freezeDto, readDenseDataArray, readExactDataRecord } from './trust/agentAuthorityProfile';
import { canonicalStableJson, sha256Text, type CanonicalJsonBudget, type Sha256Hex } from '@/lib/automation/core/index';

export const AGENT_OUTCOME_EXPECTATION_V1 = 'agent-outcome-expectation-v1' as const;
export const AGENT_OUTCOME_EVALUATION_V1 = 'agent-outcome-evaluation-v1' as const;
export const AGENT_OUTCOME_EXPECTATION_FINGERPRINT_DOMAIN = 'gimpshop.agent-outcome-expectation.v1';
export const MAX_AGENT_OUTCOME_EXPECTATION_BYTES = 1_024;
export const MAX_AGENT_OUTCOME_ASSERTIONS = 6;
export const AGENT_OUTCOME_BP_MAX = 10_000;

const own = Object.prototype.hasOwnProperty;

type AgentOutcomeMetricSpec =
  | Readonly<{ source: 'inspection'; group: AgentImageInspectionMetric; field: string }>
  | Readonly<{ source: 'diff'; field: string }>;

/**
 * The closed scalar metric vocabulary. Each id maps to exactly one scalar the
 * source modules already emit; inspection metrics compare a before/after pair
 * of whole-image inspections, diff metrics read one checkpoint-diff receipt.
 * `satisfies` pins every inspection `group` to the emitter's closed metric
 * union, so consumers read it without a cast.
 */
export const AGENT_OUTCOME_METRICS = freezeDto({
  'luminance-p01': { source: 'inspection', group: 'luminance-percentiles', field: 'p01' },
  'luminance-p50': { source: 'inspection', group: 'luminance-percentiles', field: 'p50' },
  'luminance-p99': { source: 'inspection', group: 'luminance-percentiles', field: 'p99' },
  'channel-mean-red': { source: 'inspection', group: 'channel-means', field: 'red' },
  'channel-mean-green': { source: 'inspection', group: 'channel-means', field: 'green' },
  'channel-mean-blue': { source: 'inspection', group: 'channel-means', field: 'blue' },
  'clipping-shadows': { source: 'inspection', group: 'clipping', field: 'shadows' },
  'clipping-highlights': { source: 'inspection', group: 'clipping', field: 'highlights' },
  'contrast-p01-to-p99': { source: 'inspection', group: 'contrast', field: 'p01ToP99' },
  'noise-local-residual': { source: 'inspection', group: 'noise', field: 'localResidual' },
  'edge-sharpness-adjacent-rgb-delta': { source: 'inspection', group: 'edge-sharpness', field: 'adjacentRgbDelta' },
  'alpha-mean-opacity': { source: 'inspection', group: 'alpha-coverage', field: 'meanOpacity' },
  'alpha-nontransparent-coverage': { source: 'inspection', group: 'alpha-coverage', field: 'nonTransparent' },
  'diff-changed-pixel-coverage': { source: 'diff', field: 'changed-pixel-coverage' },
  'diff-mean-absolute-rgba-delta': { source: 'diff', field: 'mean-absolute-rgba-delta' },
  'diff-max-absolute-rgba-delta': { source: 'diff', field: 'max-absolute-rgba-delta' },
  // ADR 0031 additions — only the honestly verifiable scalars from the new
  // observation metrics: per-zone means, gray-world white-balance ratios (bp
  // of 2.0, 5,000 = balanced), and the perceptual checkpoint delta (bp of
  // ΔE00 = 100). Histogram bins, clip shares, and chroma percentiles stay out
  // on purpose: they are diagnosis surfaces, not outcome targets.
  'zone-mean-shadows': { source: 'inspection', group: 'zone-stats', field: 'shadowsMean' },
  'zone-mean-midtones': { source: 'inspection', group: 'zone-stats', field: 'midtonesMean' },
  'zone-mean-highlights': { source: 'inspection', group: 'zone-stats', field: 'highlightsMean' },
  'white-balance-red-green': { source: 'inspection', group: 'white-balance', field: 'redGreen' },
  'white-balance-blue-green': { source: 'inspection', group: 'white-balance', field: 'blueGreen' },
  'diff-mean-delta-e': { source: 'diff', field: 'mean-delta-e' },
} as const satisfies Record<string, AgentOutcomeMetricSpec>);
export type AgentOutcomeMetricV1 = keyof typeof AGENT_OUTCOME_METRICS;
export const AGENT_OUTCOME_METRIC_IDS = Object.freeze(Object.keys(AGENT_OUTCOME_METRICS) as readonly AgentOutcomeMetricV1[]);

export const AGENT_OUTCOME_COMPARATORS = Object.freeze(['increase', 'decrease', 'within', 'unchanged'] as const);
export type AgentOutcomeComparatorV1 = typeof AGENT_OUTCOME_COMPARATORS[number];

export interface AgentOutcomeAssertionV1 {
  readonly metric: AgentOutcomeMetricV1;
  readonly comparator: AgentOutcomeComparatorV1;
  /** Basis-point bounds, inclusive on both ends. Semantics per comparator are documented on the evaluator. */
  readonly rangeBp: readonly [number, number];
}
export interface AgentOutcomeExpectationV1 {
  readonly version: typeof AGENT_OUTCOME_EXPECTATION_V1;
  readonly scope: 'whole-image';
  readonly assertions: readonly AgentOutcomeAssertionV1[];
}

export const AGENT_OUTCOME_EXPECTATION_REJECT_CODES = Object.freeze([
  'not-a-string',
  'document-too-large',
  'invalid-json',
  'invalid-document',
  'unsupported-version',
  'unsupported-scope',
  'invalid-assertion-list',
  'invalid-assertion',
  'unknown-metric',
  'unknown-comparator',
  'comparator-not-applicable',
  'invalid-range',
  'duplicate-metric',
] as const);
export type AgentOutcomeExpectationRejectCodeV1 = typeof AGENT_OUTCOME_EXPECTATION_REJECT_CODES[number];

export type AgentOutcomeExpectationParseV1 =
  | Readonly<{ ok: true; expectation: AgentOutcomeExpectationV1; canonical: string }>
  | Readonly<{ ok: false; reasonCode: AgentOutcomeExpectationRejectCodeV1 }>;

export type AgentOutcomeVerdictV1 = 'pass' | 'fail' | 'unverifiable';
export type AgentOutcomeEvaluationCopyCodeV1 = 'outcome-pass' | 'outcome-fail' | 'outcome-unverifiable';

export interface AgentOutcomeObservedV1 {
  /** Inspection metrics: the before/after basis points. Diff metrics: `beforeBp` is always null and `afterBp` carries the single diff observation. */
  readonly beforeBp: number | null;
  readonly afterBp: number | null;
}
export interface AgentOutcomeAssertionResultV1 {
  readonly metric: AgentOutcomeMetricV1;
  readonly expected: Readonly<{ comparator: AgentOutcomeComparatorV1; rangeBp: readonly [number, number] }>;
  readonly observed: AgentOutcomeObservedV1;
  /** Signed `afterBp - beforeBp` when both inspection values exist; null otherwise (always null for diff metrics). */
  readonly deltaBp: number | null;
  readonly ok: boolean;
  readonly unverifiable: boolean;
}
export interface AgentOutcomeEvaluationV1 {
  readonly version: typeof AGENT_OUTCOME_EVALUATION_V1;
  readonly verdict: AgentOutcomeVerdictV1;
  readonly perAssertion: readonly AgentOutcomeAssertionResultV1[];
  readonly copyCode: AgentOutcomeEvaluationCopyCodeV1;
}

/**
 * Closed local copy table for the UI. Keys are the parse reject codes plus the
 * three verdict copy codes; values are fixed local strings. Model-authored
 * text must never be merged into (or rendered instead of) these entries.
 */
export const AGENT_OUTCOME_ASSERTION_COPY = freezeDto({
  'outcome-pass': 'Every expected measurement was observed locally.',
  'outcome-fail': 'At least one expected measurement was outside its stated range.',
  'outcome-unverifiable': 'A referenced measurement was not available locally, so the outcome could not be verified.',
  'not-a-string': 'The expectation document is not text.',
  'document-too-large': 'The expectation document exceeds the 1,024-byte limit.',
  'invalid-json': 'The expectation document is not valid JSON.',
  'invalid-document': 'The expectation document does not match the closed expectation shape.',
  'unsupported-version': 'The expectation document declares an unsupported version.',
  'unsupported-scope': 'Only whole-image expectations are supported.',
  'invalid-assertion-list': 'The expectation document must contain 1 to 6 assertions.',
  'invalid-assertion': 'An assertion does not match the closed assertion shape.',
  'unknown-metric': 'An assertion references a metric outside the closed metric vocabulary.',
  'unknown-comparator': 'An assertion uses a comparator outside the closed comparator set.',
  'comparator-not-applicable': 'Checkpoint-diff metrics support only the “within” comparator.',
  'invalid-range': 'An assertion range must be two basis-point integers from 0 to 10,000 with the low bound at or below the high bound.',
  'duplicate-metric': 'Each metric may appear in at most one assertion.',
} as const);
export type AgentOutcomeAssertionCopyCodeV1 = keyof typeof AGENT_OUTCOME_ASSERTION_COPY;

function reject(reasonCode: AgentOutcomeExpectationRejectCodeV1): AgentOutcomeExpectationParseV1 {
  return freezeDto({ ok: false, reasonCode });
}

function bpInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= AGENT_OUTCOME_BP_MAX;
}

function isComparator(value: unknown): value is AgentOutcomeComparatorV1 {
  for (let index = 0; index < AGENT_OUTCOME_COMPARATORS.length; index += 1) {
    if (AGENT_OUTCOME_COMPARATORS[index] === value) return true;
  }
  return false;
}

function isMetric(value: unknown): value is AgentOutcomeMetricV1 {
  return typeof value === 'string' && own.call(AGENT_OUTCOME_METRICS, value);
}

/**
 * Early-exit UTF-8 size probe: true once `text` exceeds `limitBytes`, without
 * materializing an encoded copy. Matches `TextEncoder` byte-for-byte — a lone
 * surrogate counts as the 3-byte U+FFFD replacement it would encode to.
 */
function utf8ByteLengthExceeds(text: string, limitBytes: number): boolean {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit <= 0x7f) bytes += 1;
    else if (unit <= 0x7ff) bytes += 2;
    else if (
      unit >= 0xd800 && unit <= 0xdbff && index + 1 < text.length
      && text.charCodeAt(index + 1) >= 0xdc00 && text.charCodeAt(index + 1) <= 0xdfff
    ) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
    if (bytes > limitBytes) return true;
  }
  return false;
}

/**
 * Strict, fail-closed parser for the bounded expectation document:
 *
 * ```json
 * { "version": "agent-outcome-expectation-v1", "scope": "whole-image",
 *   "assertions": [ { "metric": "...", "comparator": "...", "rangeBp": [lo, hi] } ] }
 * ```
 *
 * Range rules (all basis points, inclusive, 0 <= lo <= hi <= 10,000):
 * - `increase` / `decrease`: expected change magnitude band; lo must be >= 1.
 * - `within`: absolute band on the observed value.
 * - `unchanged`: tolerance band on |after - before|; lo must be 0.
 * - Checkpoint-diff metrics admit only `within` (a diff is a single
 *   observation, not a before/after pair).
 *
 * Every deviation returns `{ ok: false, reasonCode }` with a code from the
 * closed reject set — this parser never throws and never repairs input.
 */
export function parseAgentOutcomeExpectationV1(input: unknown): AgentOutcomeExpectationParseV1 {
  if (typeof input !== 'string') return reject('not-a-string');
  if (utf8ByteLengthExceeds(input, MAX_AGENT_OUTCOME_EXPECTATION_BYTES)) return reject('document-too-large');
  let parsed: unknown;
  try { parsed = JSON.parse(input); } catch { return reject('invalid-json'); }
  const document = readExactDataRecord(parsed, ['version', 'scope', 'assertions']);
  if (!document) return reject('invalid-document');
  if (document.version !== AGENT_OUTCOME_EXPECTATION_V1) return reject('unsupported-version');
  if (document.scope !== 'whole-image') return reject('unsupported-scope');
  const list = readDenseDataArray(document.assertions, MAX_AGENT_OUTCOME_ASSERTIONS);
  if (!list || list.length < 1) return reject('invalid-assertion-list');
  const assertions: AgentOutcomeAssertionV1[] = [];
  const seen = new Set<AgentOutcomeMetricV1>();
  for (let index = 0; index < list.length; index += 1) {
    const record = readExactDataRecord(list[index], ['metric', 'comparator', 'rangeBp']);
    if (!record) return reject('invalid-assertion');
    const metric = record.metric;
    if (!isMetric(metric)) return reject('unknown-metric');
    const comparator = record.comparator;
    if (!isComparator(comparator)) return reject('unknown-comparator');
    if (AGENT_OUTCOME_METRICS[metric].source === 'diff' && comparator !== 'within') return reject('comparator-not-applicable');
    const range = readDenseDataArray(record.rangeBp, 2);
    if (!range || range.length !== 2) return reject('invalid-range');
    const lo = range[0];
    const hi = range[1];
    if (!bpInt(lo) || !bpInt(hi) || lo > hi) return reject('invalid-range');
    if ((comparator === 'increase' || comparator === 'decrease') && lo < 1) return reject('invalid-range');
    if (comparator === 'unchanged' && lo !== 0) return reject('invalid-range');
    if (seen.has(metric)) return reject('duplicate-metric');
    seen.add(metric);
    assertions.push(freezeDto({ metric, comparator, rangeBp: [lo, hi] as const }));
  }
  const expectation: AgentOutcomeExpectationV1 = freezeDto({
    version: AGENT_OUTCOME_EXPECTATION_V1,
    scope: 'whole-image',
    assertions: Object.freeze(assertions),
  });
  return freezeDto({ ok: true, expectation, canonical: canonicalAgentOutcomeExpectationV1(expectation) });
}

/**
 * Ample headroom for a maximal (6-assertion, <= 1,024-byte) expectation; a
 * valid document can never trip it.
 */
const EXPECTATION_CANONICAL_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 8,
  maxNodes: 256,
  maxStringCodeUnits: 2_048,
  maxUtf8Bytes: 4_096,
});

/**
 * Deterministic canonical form via the shared bounded canonicalizer (sorted
 * keys, no whitespace) over a rebuilt plain-data projection with assertions
 * sorted by metric id. Because metrics are unique per document, two
 * expectations that assert the same facts in a different order or with a
 * different JSON spelling share one canonical form (and one fingerprint). The
 * emitted bytes are pinned by test and must never drift.
 */
export function canonicalAgentOutcomeExpectationV1(expectation: AgentOutcomeExpectationV1): string {
  const sorted = [...expectation.assertions].sort((left, right) => (left.metric < right.metric ? -1 : left.metric > right.metric ? 1 : 0));
  return canonicalStableJson({
    version: AGENT_OUTCOME_EXPECTATION_V1,
    scope: 'whole-image',
    assertions: sorted.map((assertion) => ({
      metric: assertion.metric,
      comparator: assertion.comparator,
      rangeBp: [assertion.rangeBp[0], assertion.rangeBp[1]],
    })),
  }, EXPECTATION_CANONICAL_BUDGET);
}

/** SHA-256 over the canonical form under a fixed domain prefix. */
export function fingerprintAgentOutcomeExpectationV1(expectation: AgentOutcomeExpectationV1): Promise<Sha256Hex> {
  return sha256Text(canonicalAgentOutcomeExpectationV1(expectation), { domain: AGENT_OUTCOME_EXPECTATION_FINGERPRINT_DOMAIN });
}

/** Reads one whole-image inspection scalar; null whenever it is absent or out of the basis-point domain. */
function inspectionBp(inspection: AgentImageInspectionV1 | null, group: string, field: string): number | null {
  if (!inspection || inspection.version !== AGENT_IMAGE_INSPECTION_V1 || inspection.scope !== 'document') return null;
  const value = ownValue(ownValue(inspection.metrics, group), field);
  return bpInt(value) ? value : null;
}

/** Reads one whole-image checkpoint-diff scalar; null whenever it is absent or out of the basis-point domain. */
function diffBp(diff: AgentCheckpointDiffResultV1 | null, field: string): number | null {
  if (!diff || diff.version !== 'checkpoint-diff-v1' || diff.scope !== 'document') return null;
  const value = ownValue(diff.metrics, field);
  return bpInt(value) ? value : null;
}

function evaluateAssertion(
  before: AgentImageInspectionV1 | null,
  after: AgentImageInspectionV1 | null,
  diff: AgentCheckpointDiffResultV1 | null,
  assertion: AgentOutcomeAssertionV1,
): AgentOutcomeAssertionResultV1 {
  const metric = assertion.metric;
  const comparator = assertion.comparator;
  const lo = assertion.rangeBp[0];
  const hi = assertion.rangeBp[1];
  const expected = freezeDto({ comparator, rangeBp: [lo, hi] as const });
  const unverifiable = (observed: AgentOutcomeObservedV1, deltaBp: number | null = null): AgentOutcomeAssertionResultV1 =>
    freezeDto({ metric, expected, observed, deltaBp, ok: false, unverifiable: true });
  // Defensive re-validation: the evaluator trusts only the closed tables, not
  // the nominal type of a caller-cast expectation.
  if (!isMetric(metric) || !isComparator(comparator) || !bpInt(lo) || !bpInt(hi) || lo > hi) {
    return unverifiable(freezeDto({ beforeBp: null, afterBp: null }));
  }
  const spec = AGENT_OUTCOME_METRICS[metric];
  if (spec.source === 'diff') {
    const observedDiff = diffBp(diff, spec.field);
    const observed = freezeDto({ beforeBp: null, afterBp: observedDiff });
    if (comparator !== 'within' || observedDiff === null) return unverifiable(observed);
    return freezeDto({ metric, expected, observed, deltaBp: null, ok: observedDiff >= lo && observedDiff <= hi, unverifiable: false });
  }
  const beforeBp = inspectionBp(before, spec.group, spec.field);
  const afterBp = inspectionBp(after, spec.group, spec.field);
  const observed = freezeDto({ beforeBp, afterBp });
  const deltaBp = beforeBp !== null && afterBp !== null ? afterBp - beforeBp : null;
  if (comparator === 'within') {
    if (afterBp === null) return unverifiable(observed, deltaBp);
    return freezeDto({ metric, expected, observed, deltaBp, ok: afterBp >= lo && afterBp <= hi, unverifiable: false });
  }
  if (deltaBp === null) return unverifiable(observed);
  const ok = comparator === 'increase'
    ? deltaBp >= lo && deltaBp <= hi
    : comparator === 'decrease'
      ? -deltaBp >= lo && -deltaBp <= hi
      : Math.abs(deltaBp) <= hi;
  return freezeDto({ metric, expected, observed, deltaBp, ok, unverifiable: false });
}

/**
 * Evaluates a parsed expectation against already-captured local receipts.
 *
 * Comparator semantics (all bounds inclusive, basis points):
 * - `increase`: `after - before` must lie in `[lo, hi]`.
 * - `decrease`: `before - after` must lie in `[lo, hi]`.
 * - `within`: the observed value itself (`after` for inspection metrics, the
 *   diff observation for diff metrics) must lie in `[lo, hi]`.
 * - `unchanged`: `|after - before|` must be at most `hi`.
 *
 * Verdict precedence: any assertion whose referenced metric is absent (or not
 * whole-image scoped) makes the whole verdict 'unverifiable'; otherwise any
 * out-of-range assertion makes it 'fail'; otherwise 'pass'.
 *
 * The returned verdict carries ZERO authority: it cannot approve, keep, undo,
 * or revert a change and it never consumes budget by itself. It is a frozen,
 * numeric, enum-coded data record for the Agent Run UI.
 */
export function evaluateAgentOutcomeExpectationV1(
  beforeInspection: AgentImageInspectionV1 | null,
  afterInspection: AgentImageInspectionV1 | null,
  diffResult: AgentCheckpointDiffResultV1 | null,
  expectation: AgentOutcomeExpectationV1,
): AgentOutcomeEvaluationV1 {
  const perAssertion: AgentOutcomeAssertionResultV1[] = [];
  const assertions = expectation.assertions;
  for (let index = 0; index < assertions.length && index < MAX_AGENT_OUTCOME_ASSERTIONS; index += 1) {
    const assertion = assertions[index];
    if (!assertion) continue;
    perAssertion.push(evaluateAssertion(beforeInspection, afterInspection, diffResult, assertion));
  }
  let anyUnverifiable = perAssertion.length === 0;
  let anyFailed = false;
  for (let index = 0; index < perAssertion.length; index += 1) {
    const entry = perAssertion[index]!;
    if (entry.unverifiable) anyUnverifiable = true;
    else if (!entry.ok) anyFailed = true;
  }
  const verdict: AgentOutcomeVerdictV1 = anyUnverifiable ? 'unverifiable' : anyFailed ? 'fail' : 'pass';
  const copyCode: AgentOutcomeEvaluationCopyCodeV1 = verdict === 'pass' ? 'outcome-pass' : verdict === 'fail' ? 'outcome-fail' : 'outcome-unverifiable';
  return freezeDto({ version: AGENT_OUTCOME_EVALUATION_V1, verdict, perAssertion: Object.freeze(perAssertion), copyCode });
}

/**
 * The whole-image inspection metric groups an expectation's assertions require
 * — i.e. what a caller must capture for the expectation to be verifiable.
 * Diff-sourced assertions need no inspection group. Deduplicated, in first-
 * reference order.
 */
export function outcomeExpectationInspectionGroupsV1(
  expectation: AgentOutcomeExpectationV1,
): readonly AgentImageInspectionMetric[] {
  const groups = new Set<AgentImageInspectionMetric>();
  for (const assertion of expectation.assertions) {
    if (!isMetric(assertion.metric)) continue;
    const spec = AGENT_OUTCOME_METRICS[assertion.metric];
    if (spec.source === 'inspection') groups.add(spec.group);
  }
  return Object.freeze([...groups]);
}
