/**
 * CR6 Cut A — the pure Look finding policy (`.codex/cr6-marks-on-the-photo.md` §3.6–§3.9).
 *
 * Look measures the photograph the operator already has open and names at most
 * three honest, locally-measured findings, each bound to exactly one of three
 * shipped reviewed-local auto commands. Everything in this module is pure
 * arithmetic over already-captured numeric inspections: no store, no GPU, no
 * React, no provider, no I/O, no clock, no randomness.
 *
 * The two authority facts this file is responsible for:
 *
 *  1. Every finding carries `executionAuthority: 'none'` (ADR 0072 decision 3).
 *     Ranking a finding, drawing it, hovering it or focusing it is a reading
 *     act. Only a separate human activation may ask for the one staged command.
 *  2. The thresholds are versioned repository constants
 *     (`.codex/north-star-canvas-reply.md` § 4 row 3). No model, plan, provider
 *     or persisted record authors a number here.
 *
 * The shipped post-commit critic measures something else — whether an already
 * committed edit moved pixels — so its codes and delta thresholds are not
 * reused here. This is an absolute, pre-edit grammar that lives beside it.
 */
import {
  AGENT_OUTCOME_EXPECTATION_V1,
  type AgentOutcomeAssertionV1,
  type AgentOutcomeExpectationV1,
} from './agentOutcomeAssertion';
import { ownValue, type AgentImageInspectionV1 } from './agentImageInspection';
import type { Document } from '@/model/Document';

export const AGENT_LOOK_FINDING_V1 = 'agent-look-finding-v1' as const;

/** Row-major 3 × 3. Nine cells cover every document pixel exactly once. */
export const AGENT_LOOK_GRID_EDGE = 3;
export const AGENT_LOOK_CELL_COUNT = AGENT_LOOK_GRID_EDGE * AGENT_LOOK_GRID_EDGE;
/** At most three findings, at most one per closed action id. */
export const AGENT_LOOK_MAX_FINDINGS = 3;

/**
 * The local-only downward readback caps (ADR 0072 decision 2). The shipped
 * inspection ceiling is 65,536 sampled RGBA pixels PER CALL, so nine cells at
 * the shipped cap would authorise 589,824. Look asks for less: nine cells at
 * 3,640 plus one whole-document baseline at 32,768 totals 65,528 pixels —
 * 262,112 bytes — for the whole ten-read batch.
 */
export const AGENT_LOOK_CELL_MAX_READBACK_SAMPLES = 3_640;
export const AGENT_LOOK_BASELINE_MAX_READBACK_SAMPLES = 32_768;
export const AGENT_LOOK_BATCH_MAX_READBACK_SAMPLES =
  AGENT_LOOK_CELL_COUNT * AGENT_LOOK_CELL_MAX_READBACK_SAMPLES + AGENT_LOOK_BASELINE_MAX_READBACK_SAMPLES;

/** A cell measured from fewer than this many opaque samples is not evidence. */
export const AGENT_LOOK_MIN_CELL_SAMPLE_COUNT = 64;

/**
 * V1 calibration constants — product decisions, not corpus calibration.
 *
 * They are exact and testable, and a later corpus lane may revise them. They
 * are deliberately NOT the post-commit critic's delta thresholds: 100 bp of
 * clipping present in a photograph and 100 bp of clipping *introduced* by an
 * edit are different statements.
 */
export const AGENT_LOOK_CLIPPING_THRESHOLD_BP = 100;
export const AGENT_LOOK_CAST_THRESHOLD_BP = 250;
export const AGENT_LOOK_CONTRAST_THRESHOLD_BP = 3_000;
/** Gray-world ratios are basis points of 2.0; 5,000 bp is balanced. */
export const AGENT_LOOK_NEUTRAL_RATIO_BP = 5_000;
/** The whole-image band inside which a cast is not worth asserting on. */
export const AGENT_LOOK_NEUTRAL_BAND_BP = 250;
export const AGENT_LOOK_SEVERITY_RATIO_CAP_BP = 99_999;
export const AGENT_LOOK_BP_MAX = 10_000;

export type AgentLookFixIdV1 =
  | 'editor.image.auto-levels'
  | 'editor.image.auto-contrast'
  | 'editor.image.auto-white-balance';

export type AgentLookFindingCodeV1 =
  | 'highlight-clipping-present'
  | 'shadow-clipping-present'
  | 'gray-world-cast-estimate'
  | 'low-local-contrast';

/**
 * Cross-action tie-break order after severity (§3.7). It is presentation
 * order only and never a wire ordinal.
 */
export const AGENT_LOOK_ACTION_ORDER: readonly AgentLookFixIdV1[] = Object.freeze([
  'editor.image.auto-levels',
  'editor.image.auto-white-balance',
  'editor.image.auto-contrast',
]);

/** The nine fixed location words, row-major. V1 has no semantic region. */
export const AGENT_LOOK_LOCATION_WORDS: readonly string[] = Object.freeze([
  'upper left', 'upper center', 'upper right',
  'middle left', 'center', 'middle right',
  'lower left', 'lower center', 'lower right',
]);

export interface AgentLookRectV1 {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface AgentLookFindingV1 {
  readonly version: typeof AGENT_LOOK_FINDING_V1;
  readonly id: string;
  readonly ordinal: 1 | 2 | 3;
  readonly cellIndex: number;
  readonly rect: AgentLookRectV1;
  readonly anchor: Readonly<{ x: number; y: number }>;
  readonly code: AgentLookFindingCodeV1;
  readonly actionId: AgentLookFixIdV1;
  readonly observedBp: number;
  readonly thresholdBp: number;
  readonly severityRatioBp: number;
  readonly expectation: AgentOutcomeExpectationV1;
  /** ADR 0072 decision 3. A finding is a reading, never a capability. */
  readonly executionAuthority: 'none';
}

/** The numbers one 3 × 3 cell contributes. Everything is a basis-point integer. */
export interface AgentLookCellFactsV1 {
  readonly cellIndex: number;
  readonly sampleCount: number;
  readonly clippingHighlightsBp: number;
  readonly clippingShadowsBp: number;
  readonly whiteBalanceRedGreenBp: number;
  readonly whiteBalanceBlueGreenBp: number;
  readonly contrastP01ToP99Bp: number;
}

/** The single whole-document read the Look check is derived from (§3.9). */
export interface AgentLookBaselineFactsV1 {
  readonly sampleCount: number;
  readonly contrastP01ToP99Bp: number;
  readonly whiteBalanceRedGreenBp: number;
  readonly whiteBalanceBlueGreenBp: number;
}

export type AgentLookIneligibleReasonV1 =
  | 'document-too-small'
  | 'not-one-layer'
  | 'layer-not-active-raster'
  | 'layer-hidden-or-locked'
  | 'layer-not-plain'
  | 'layer-not-full-canvas'
  | 'layer-has-sidecar'
  | 'document-has-selection';

export type AgentLookEligibilityV1 =
  | Readonly<{ eligible: true; layerId: string }>
  | Readonly<{ eligible: false; reason: AgentLookIneligibleReasonV1 }>;

function bpInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= AGENT_LOOK_BP_MAX;
}

/**
 * The nine row-major rects for a document (§3.6).
 *
 * `floor(c · w / 3)` boundaries make the cells gap-free, non-overlapping and
 * exactly covering, for every width — including widths that are not multiples
 * of three. A document narrower or shorter than the grid is refused rather
 * than measured with degenerate cells.
 */
export function agentLookGridRectsV1(width: number, height: number): readonly AgentLookRectV1[] | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return null;
  if (width < AGENT_LOOK_GRID_EDGE || height < AGENT_LOOK_GRID_EDGE) return null;
  const rects: AgentLookRectV1[] = [];
  for (let row = 0; row < AGENT_LOOK_GRID_EDGE; row += 1) {
    for (let column = 0; column < AGENT_LOOK_GRID_EDGE; column += 1) {
      const x0 = Math.floor((column * width) / AGENT_LOOK_GRID_EDGE);
      const x1 = Math.floor(((column + 1) * width) / AGENT_LOOK_GRID_EDGE);
      const y0 = Math.floor((row * height) / AGENT_LOOK_GRID_EDGE);
      const y1 = Math.floor(((row + 1) * height) / AGENT_LOOK_GRID_EDGE);
      if (x1 <= x0 || y1 <= y0) return null;
      rects.push(Object.freeze({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }));
    }
  }
  return Object.freeze(rects);
}

export function agentLookLocationWordV1(cellIndex: number): string {
  return AGENT_LOOK_LOCATION_WORDS[cellIndex] ?? AGENT_LOOK_LOCATION_WORDS[4]!;
}

/**
 * Reads one cell's facts out of a rect-scoped inspection receipt.
 *
 * A missing metric group, a non-basis-point value, a wrong scope, or a sample
 * count below the floor returns null — and §3.6 makes one null cell refuse the
 * WHOLE operation. A missing cell is never read as a clean cell.
 */
export function readAgentLookCellFactsV1(
  inspection: AgentImageInspectionV1 | null,
  cellIndex: number,
): AgentLookCellFactsV1 | null {
  if (!inspection || inspection.scope !== 'rect') return null;
  if (!Number.isSafeInteger(cellIndex) || cellIndex < 0 || cellIndex >= AGENT_LOOK_CELL_COUNT) return null;
  if (!Number.isSafeInteger(inspection.sampleCount) || inspection.sampleCount < AGENT_LOOK_MIN_CELL_SAMPLE_COUNT) return null;
  const clipping = ownValue(inspection.metrics, 'clipping');
  const whiteBalance = ownValue(inspection.metrics, 'white-balance');
  const contrast = ownValue(inspection.metrics, 'contrast');
  const highlights = ownValue(clipping, 'highlights');
  const shadows = ownValue(clipping, 'shadows');
  const redGreen = ownValue(whiteBalance, 'redGreen');
  const blueGreen = ownValue(whiteBalance, 'blueGreen');
  const spread = ownValue(contrast, 'p01ToP99');
  if (!bpInt(highlights) || !bpInt(shadows) || !bpInt(redGreen) || !bpInt(blueGreen) || !bpInt(spread)) return null;
  return Object.freeze({
    cellIndex,
    sampleCount: inspection.sampleCount,
    clippingHighlightsBp: highlights,
    clippingShadowsBp: shadows,
    whiteBalanceRedGreenBp: redGreen,
    whiteBalanceBlueGreenBp: blueGreen,
    contrastP01ToP99Bp: spread,
  });
}

/**
 * Reads the whole-document baseline (§3.9). Rect percentiles cannot be
 * relabelled as a whole-image receipt, so this refuses any other scope.
 */
export function readAgentLookBaselineFactsV1(
  inspection: AgentImageInspectionV1 | null,
): AgentLookBaselineFactsV1 | null {
  if (!inspection || inspection.scope !== 'document') return null;
  if (!Number.isSafeInteger(inspection.sampleCount) || inspection.sampleCount < AGENT_LOOK_MIN_CELL_SAMPLE_COUNT) return null;
  const whiteBalance = ownValue(inspection.metrics, 'white-balance');
  const contrast = ownValue(inspection.metrics, 'contrast');
  const redGreen = ownValue(whiteBalance, 'redGreen');
  const blueGreen = ownValue(whiteBalance, 'blueGreen');
  const spread = ownValue(contrast, 'p01ToP99');
  if (!bpInt(redGreen) || !bpInt(blueGreen) || !bpInt(spread)) return null;
  return Object.freeze({
    sampleCount: inspection.sampleCount,
    contrastP01ToP99Bp: spread,
    whiteBalanceRedGreenBp: redGreen,
    whiteBalanceBlueGreenBp: blueGreen,
  });
}

/**
 * The one-layer envelope (§3.7).
 *
 * Look measures the COMPOSITE through nine rect reads; the auto commands
 * derive their node from the ACTIVE RASTER's own histogram, which excludes
 * adjustment layers. Those are different populations the moment a second
 * layer, a mask, a transform, a style, a blend or a live selection exists, so
 * v1 refuses to bind a correction unless they are defensibly equivalent.
 * Effects already on the raster are fine: `captureLayerHistogram` applies the
 * layer's own effect stack.
 */
export function agentLookEligibilityV1(document: Document | null): AgentLookEligibilityV1 {
  const refuse = (reason: AgentLookIneligibleReasonV1): AgentLookEligibilityV1 => Object.freeze({ eligible: false as const, reason });
  if (!document) return refuse('not-one-layer');
  if (document.width < AGENT_LOOK_GRID_EDGE || document.height < AGENT_LOOK_GRID_EDGE) return refuse('document-too-small');
  if (document.layers.length !== 1) return refuse('not-one-layer');
  const layer = document.layers[0];
  if (!layer || layer.type !== 'raster' || document.activeLayerId !== layer.id) return refuse('layer-not-active-raster');
  if (!layer.visible || layer.locked) return refuse('layer-hidden-or-locked');
  if (layer.opacity !== 1 || layer.blendMode !== 'normal' || layer.parentId !== null || layer.clipToBelow) return refuse('layer-not-plain');
  if (layer.hasMask || layer.styles.length > 0 || layer.blendIf !== undefined) return refuse('layer-not-plain');
  if (layer.quad !== undefined || layer.rotation !== 0 || layer.offset.x !== 0 || layer.offset.y !== 0) return refuse('layer-not-full-canvas');
  if (layer.size.w !== document.width || layer.size.h !== document.height) return refuse('layer-not-full-canvas');
  if (layer.text !== undefined || layer.vector !== undefined) return refuse('layer-has-sidecar');
  if (document.selection !== null) return refuse('document-has-selection');
  return Object.freeze({ eligible: true as const, layerId: layer.id });
}

/**
 * The whole-image Look check for one action (§3.9).
 *
 * ADR 0072 decision 7: this is a harness-authored measurement expectation for
 * a surface labelled "Look check". It is never presented as a model
 * prediction, never becomes a repair target, and never discharges the
 * inspect→act→verify fence.
 *
 * `null` means the baseline leaves no honest movement to assert — a document
 * already at maximum tone spread, or a cast the whole image does not show —
 * and §3.7 then discards that candidate rather than publishing an
 * unverifiable one.
 */
export function agentLookExpectationV1(
  actionId: AgentLookFixIdV1,
  baseline: AgentLookBaselineFactsV1,
  cell: AgentLookCellFactsV1,
): AgentOutcomeExpectationV1 | null {
  const expectation = (assertions: readonly AgentOutcomeAssertionV1[]): AgentOutcomeExpectationV1 | null =>
    assertions.length === 0 ? null : Object.freeze({
      version: AGENT_OUTCOME_EXPECTATION_V1,
      scope: 'whole-image' as const,
      assertions: Object.freeze(assertions.map((assertion) => Object.freeze({
        metric: assertion.metric,
        comparator: assertion.comparator,
        rangeBp: Object.freeze([assertion.rangeBp[0], assertion.rangeBp[1]]) as readonly [number, number],
      }))),
    });

  if (actionId !== 'editor.image.auto-white-balance') {
    const headroom = AGENT_LOOK_BP_MAX - baseline.contrastP01ToP99Bp;
    if (headroom < 1) return null;
    return expectation([{ metric: 'contrast-p01-to-p99', comparator: 'increase', rangeBp: [1, headroom] }]);
  }

  const assertions: AgentOutcomeAssertionV1[] = [];
  const axes = [
    { metric: 'white-balance-red-green' as const, whole: baseline.whiteBalanceRedGreenBp, cellBp: cell.whiteBalanceRedGreenBp },
    { metric: 'white-balance-blue-green' as const, whole: baseline.whiteBalanceBlueGreenBp, cellBp: cell.whiteBalanceBlueGreenBp },
  ];
  for (const axis of axes) {
    const wholeDeviation = axis.whole - AGENT_LOOK_NEUTRAL_RATIO_BP;
    const cellDeviation = axis.cellBp - AGENT_LOOK_NEUTRAL_RATIO_BP;
    if (Math.abs(wholeDeviation) <= AGENT_LOOK_NEUTRAL_BAND_BP) continue;
    // Sign agreement (§3.9): a cell that reads warm inside an image that reads
    // cool is not a finding the whole-image correction can honestly discharge.
    if (Math.abs(cellDeviation) < AGENT_LOOK_CAST_THRESHOLD_BP) continue;
    if (Math.sign(cellDeviation) !== Math.sign(wholeDeviation)) continue;
    assertions.push(wholeDeviation > 0
      ? { metric: axis.metric, comparator: 'decrease', rangeBp: [1, axis.whole] }
      : { metric: axis.metric, comparator: 'increase', rangeBp: [1, AGENT_LOOK_BP_MAX - axis.whole] });
  }
  return expectation(assertions);
}

interface Candidate {
  readonly code: AgentLookFindingCodeV1;
  readonly actionId: AgentLookFixIdV1;
  readonly cellIndex: number;
  readonly observedBp: number;
  readonly thresholdBp: number;
  readonly severityRatioBp: number;
  readonly expectation: AgentOutcomeExpectationV1;
}

function severityRatioBp(observedBp: number, thresholdBp: number, lowerIsWorse: boolean): number {
  const ratio = lowerIsWorse
    ? Math.round((AGENT_LOOK_CONTRAST_THRESHOLD_BP * AGENT_LOOK_BP_MAX) / Math.max(1, observedBp))
    : Math.round((observedBp * AGENT_LOOK_BP_MAX) / thresholdBp);
  return Math.min(AGENT_LOOK_SEVERITY_RATIO_CAP_BP, ratio);
}

/**
 * Builds every candidate, keeps at most one per action, ranks them and takes
 * three (§3.7).
 *
 * Determinism is a contract: identical input produces a deep-equal result, so
 * a re-render can never reshuffle the marks under the operator's cursor.
 * `null` means the batch is not evidence at all — a missing cell, a bad
 * baseline, or a grid the document cannot carry.
 */
export function deriveAgentLookFindingsV1(input: {
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly cells: readonly (AgentLookCellFactsV1 | null)[];
  readonly baseline: AgentLookBaselineFactsV1 | null;
}): readonly AgentLookFindingV1[] | null {
  const rects = agentLookGridRectsV1(input.documentWidth, input.documentHeight);
  if (!rects) return null;
  if (!input.baseline) return null;
  if (input.cells.length !== AGENT_LOOK_CELL_COUNT) return null;

  const candidates: Candidate[] = [];
  for (let cellIndex = 0; cellIndex < AGENT_LOOK_CELL_COUNT; cellIndex += 1) {
    const cell = input.cells[cellIndex];
    // A missing cell is never interpreted as a clean cell (§3.6).
    if (!cell || cell.cellIndex !== cellIndex) return null;
    const push = (code: AgentLookFindingCodeV1, actionId: AgentLookFixIdV1, observedBp: number, thresholdBp: number, lowerIsWorse: boolean) => {
      const expectation = agentLookExpectationV1(actionId, input.baseline!, cell);
      if (!expectation) return;
      candidates.push({
        code, actionId, cellIndex, observedBp, thresholdBp,
        severityRatioBp: severityRatioBp(observedBp, thresholdBp, lowerIsWorse),
        expectation,
      });
    };
    if (cell.clippingHighlightsBp >= AGENT_LOOK_CLIPPING_THRESHOLD_BP) {
      push('highlight-clipping-present', 'editor.image.auto-levels', cell.clippingHighlightsBp, AGENT_LOOK_CLIPPING_THRESHOLD_BP, false);
    }
    if (cell.clippingShadowsBp >= AGENT_LOOK_CLIPPING_THRESHOLD_BP) {
      push('shadow-clipping-present', 'editor.image.auto-levels', cell.clippingShadowsBp, AGENT_LOOK_CLIPPING_THRESHOLD_BP, false);
    }
    const castDeviation = Math.max(
      Math.abs(cell.whiteBalanceRedGreenBp - AGENT_LOOK_NEUTRAL_RATIO_BP),
      Math.abs(cell.whiteBalanceBlueGreenBp - AGENT_LOOK_NEUTRAL_RATIO_BP),
    );
    if (castDeviation >= AGENT_LOOK_CAST_THRESHOLD_BP) {
      push('gray-world-cast-estimate', 'editor.image.auto-white-balance', castDeviation, AGENT_LOOK_CAST_THRESHOLD_BP, false);
    }
    if (cell.contrastP01ToP99Bp <= AGENT_LOOK_CONTRAST_THRESHOLD_BP) {
      push('low-local-contrast', 'editor.image.auto-contrast', cell.contrastP01ToP99Bp, AGENT_LOOK_CONTRAST_THRESHOLD_BP, true);
    }
  }

  const perAction = new Map<AgentLookFixIdV1, Candidate>();
  for (const candidate of candidates) {
    const held = perAction.get(candidate.actionId);
    if (!held) { perAction.set(candidate.actionId, candidate); continue; }
    if (betterForAction(candidate, held)) perAction.set(candidate.actionId, candidate);
  }

  const ranked = [...perAction.values()].sort((left, right) => {
    if (left.severityRatioBp !== right.severityRatioBp) return right.severityRatioBp - left.severityRatioBp;
    const leftAction = AGENT_LOOK_ACTION_ORDER.indexOf(left.actionId);
    const rightAction = AGENT_LOOK_ACTION_ORDER.indexOf(right.actionId);
    if (leftAction !== rightAction) return leftAction - rightAction;
    return left.cellIndex - right.cellIndex;
  }).slice(0, AGENT_LOOK_MAX_FINDINGS);

  return Object.freeze(ranked.map((candidate, index) => {
    const rect = rects[candidate.cellIndex]!;
    return Object.freeze({
      version: AGENT_LOOK_FINDING_V1,
      id: `agent-look-${candidate.code}-${String(candidate.cellIndex)}`,
      ordinal: (index + 1) as 1 | 2 | 3,
      cellIndex: candidate.cellIndex,
      rect,
      anchor: Object.freeze({
        x: rect.x + Math.floor(rect.width / 2),
        y: rect.y + Math.floor(rect.height / 2),
      }),
      code: candidate.code,
      actionId: candidate.actionId,
      observedBp: candidate.observedBp,
      thresholdBp: candidate.thresholdBp,
      severityRatioBp: candidate.severityRatioBp,
      expectation: candidate.expectation,
      executionAuthority: 'none' as const,
    });
  }));
}

/**
 * Which of two candidates for the SAME action survives (§3.7).
 *
 * Auto Levels keeps the most severe clipping candidate and prefers a highlight
 * on a tie; Auto White Balance keeps the greatest gray-world deviation; Auto
 * Contrast keeps the lowest spread. All three then break a remaining tie on
 * the lower row-major cell, so the answer never depends on iteration order.
 */
function betterForAction(candidate: Candidate, held: Candidate): boolean {
  if (candidate.severityRatioBp !== held.severityRatioBp) return candidate.severityRatioBp > held.severityRatioBp;
  if (candidate.actionId === 'editor.image.auto-levels' && candidate.code !== held.code) {
    return candidate.code === 'highlight-clipping-present';
  }
  return candidate.cellIndex < held.cellIndex;
}
