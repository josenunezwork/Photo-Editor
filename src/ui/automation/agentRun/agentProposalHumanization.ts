/**
 * Shared humanization rules for validated agent-proposal parameters.
 *
 * One rule set renders machine parameter keys and validated scalar values as
 * local display text for the proposal review card, the diff-viewer captions,
 * and the run-history status lines. Everything humanized here is validated
 * local data — never model-authored prose. The proposal review card's
 * behavior is canonical: in particular, `content` strings render quoted in
 * every consumer.
 */

import type { AgentOutcomeMetricV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentAdjustmentOpV1 } from '@/lib/automation/agent/agentAdjustment';

/** Machine code → display text: `gimpshop.` prefix and `_`/`-` separators dropped. */
export function humanizeAgentCode(value: string): string {
  return value.replace(/^gimpshop\./, '').replace(/[_-]/g, ' ');
}

/**
 * The closed outcome-metric vocabulary → photographer-facing display names.
 *
 * The measurement pipeline speaks the closed metric ids of
 * `AGENT_OUTCOME_METRICS` (basis-point scalars). Decision copy renders them in
 * a photographer's vocabulary instead; the `satisfies` clause compile-locks
 * this map to the full closed vocabulary, so extending the vocabulary without
 * a display name is a type error rather than a machine id leaking into copy.
 */
const AGENT_OUTCOME_METRIC_DISPLAY = {
  'luminance-p01': 'darkest-tone brightness',
  'luminance-p50': 'median brightness',
  'luminance-p99': 'brightest-tone brightness',
  'channel-mean-red': 'average red level',
  'channel-mean-green': 'average green level',
  'channel-mean-blue': 'average blue level',
  'clipping-shadows': 'clipped shadows',
  'clipping-highlights': 'clipped highlights',
  'contrast-p01-to-p99': 'overall contrast',
  'noise-local-residual': 'noise level',
  'edge-sharpness-adjacent-rgb-delta': 'edge sharpness',
  'alpha-mean-opacity': 'average opacity',
  'alpha-nontransparent-coverage': 'non-transparent area',
  'diff-changed-pixel-coverage': 'changed area',
  'diff-mean-absolute-rgba-delta': 'average pixel change',
  'diff-max-absolute-rgba-delta': 'largest pixel change',
  // Deliberate change (ADR 0031): display names for the widened outcome
  // vocabulary — zone means, gray-world white balance, perceptual delta.
  'zone-mean-shadows': 'shadow-zone brightness',
  'zone-mean-midtones': 'midtone-zone brightness',
  'zone-mean-highlights': 'highlight-zone brightness',
  'white-balance-red-green': 'red–green balance',
  'white-balance-blue-green': 'blue–green balance',
  'diff-mean-delta-e': 'average color difference',
} as const satisfies Record<AgentOutcomeMetricV1, string>;

/** Outcome metric id → display name; unknown strings fall back to `humanizeAgentCode`. */
export function humanizeAgentOutcomeMetric(metric: string): string {
  return Object.prototype.hasOwnProperty.call(AGENT_OUTCOME_METRIC_DISPLAY, metric)
    ? AGENT_OUTCOME_METRIC_DISPLAY[metric as AgentOutcomeMetricV1]
    : humanizeAgentCode(metric);
}

/**
 * Basis points → percent for decision copy, at most one decimal
 * (240 → "2.4%", 200 → "2%", 125 → "1.3%"). Presentation only: the
 * measurement stays basis-point resolution in receipts, journals, and
 * `data-*` attributes — this never rounds anything the audit trail keeps.
 */
export function agentBpAsPercent(bp: number): string {
  const rounded = Math.round(bp / 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`;
}

/**
 * One-line human reading of a signed basis-point shortfall. Positive means
 * the governing value still had to rise ("short"), negative that it went past
 * the expected band ("past") — the sign convention of
 * `AgentRepairFailureContextEntryV1.shortfallBp`.
 * The magnitude retains every basis point as percentage points; rounding
 * can make a failed measurement appear to have no gap.
 */
export function agentShortfallSummary(shortfallBp: number): string {
  const magnitudeBp = Math.abs(shortfallBp);
  const unit = magnitudeBp === 100 ? 'point' : 'points';
  const magnitude = `${magnitudeBp / 100} percentage ${unit}`;
  return shortfallBp >= 0
    ? `${magnitude} short of the expected change`
    : `${magnitude} past the expected change`;
}

/**
 * Targeting keys identify what a proposal acts on rather than describing a
 * value change; review summaries and caption deltas omit them.
 */
export const PROPOSAL_TARGETING_KEYS: ReadonlySet<string> = new Set([
  'layer',
  'target',
  'action',
  'operation',
  'op',
]);

/** Parameter keys whose numeric values are pixel measurements. */
const PIXEL_VALUE_KEYS: ReadonlySet<string> = new Set([
  'radius',
  'width',
  'height',
  'fontSize',
  'x',
  'y',
]);

/** Validated scalar parameter values only — no objects, no model prose. */
export type AgentProposalScalar = string | number | boolean | null;

export interface AgentProposalParameterDelta {
  /** Machine parameter key from the validated proposal, e.g. `opacityBps`. */
  readonly parameter: string;
  /** Value before the edit; omit when the prior value is unknown. */
  readonly beforeValue?: AgentProposalScalar;
  readonly afterValue: AgentProposalScalar;
}

const ADJUSTMENT_PROPOSAL_LABELS = {
  'brightness-contrast': 'Brightness Contrast',
  exposure: 'Exposure',
  vibrance: 'Vibrance',
  'color-temperature': 'Color Temperature',
  sharpen: 'Sharpen',
} as const satisfies Readonly<Record<AgentAdjustmentOpV1, string>>;

/** Returns a closed adjustment review title without promoting an untrusted operation name. */
export function agentAdjustmentProposalTitle(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    !Object.prototype.hasOwnProperty.call(ADJUSTMENT_PROPOSAL_LABELS, value)
  )
    return null;
  return `Add ${ADJUSTMENT_PROPOSAL_LABELS[value as AgentAdjustmentOpV1]} Adjustment`;
}

/** Known proposal parameter labels; all other keys use `humanizeAgentCode`. */
export function agentProposalParameterLabel(parameter: string): string {
  if (parameter === 'opacityBps') return 'Opacity';
  if (parameter === 'visible') return 'Visibility';
  if (parameter === 'stdDev') return 'Radius';
  return humanizeAgentCode(parameter);
}

/**
 * Scalar value rule: `opacityBps` → %, `milliDegrees` → degrees, pixel-valued
 * keys → px, `lineHeight` → ×, quoted text `content`; other scalars render
 * as-is (`null` reads as "none").
 */
export function agentProposalScalarValue(
  parameter: string,
  value: AgentProposalScalar,
): string {
  if (value === null) return 'none';
  if (parameter === 'opacityBps' && typeof value === 'number')
    return `${value / 100}%`;
  if (parameter === 'milliDegrees' && typeof value === 'number')
    return `${value / 1000}°`;
  if (PIXEL_VALUE_KEYS.has(parameter) && typeof value === 'number')
    return `${value} px`;
  if (parameter === 'lineHeight' && typeof value === 'number')
    return `${value}×`;
  if (parameter === 'content' && typeof value === 'string') return `“${value}”`;
  if (parameter === 'visible' && typeof value === 'boolean')
    return value ? 'Visible' : 'Hidden';
  if (typeof value === 'string') return value;
  return String(value);
}
