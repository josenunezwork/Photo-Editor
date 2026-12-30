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

import { type AgentImageInspectionMetric } from './agentImageInspectionProtocol';
import { freezeDto, readDenseDataArray, readExactDataRecord } from './trust/agentAuthorityProfile';
import { canonicalStableJson, type CanonicalJsonBudget } from '@/lib/automation/core/index';

export const AGENT_OUTCOME_EXPECTATION_V1 = 'agent-outcome-expectation-v1' as const;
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
