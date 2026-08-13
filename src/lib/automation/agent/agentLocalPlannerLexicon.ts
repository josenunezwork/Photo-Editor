/**
 * Closed goal lexicon for the provider-free local planner (IMP15 lane E).
 *
 * This module is DATA plus two pure functions: a whole-word goal matcher and a
 * bounded proposal builder. It performs no I/O, reads no DOM, and calls no
 * provider. Everything it can ever emit is drawn from closed tables in this
 * file, and every emitted proposal must still pass the unchanged
 * `parseAgentProposalV1` grammar and the unchanged local execution policy
 * (`classifyAgentExecutionCall`) — the lexicon holds no authority of its own.
 *
 * Why the argument templates read values out of the GOAL TEXT rather than out
 * of measured metrics: the local execution policy proves every numeric
 * parameter of a mutation against the reviewed goal text
 * (`locallyBindsNumericValue` and friends in `agentExecutionPolicy.ts`), and
 * this lane is forbidden from loosening that policy. A metric-derived value
 * that the operator never typed can therefore never execute. Measured metrics
 * instead drive (a) the observe-before-act ordering, (b) no-op refusals when a
 * requested direction is already at its bound, and (c) the machine-checkable
 * expectation ranges, which ARE derived from the measured baseline (see
 * `agentLocalPlanner.ts`).
 *
 * Matching is NFKC-normalized, lowercased, and whole-word only: terms are
 * compared against complete `[\p{L}\p{N}]+` words, so "sharp" never fires
 * inside "unsharp" and "unsharp" is its own term. Two intents at equal top
 * rank are `ambiguous` — the matcher never picks one. A goal containing a
 * term for work this planner refuses to serve (delete, export, crop, select,
 * spatial, text, …) is `unsafe-shape` so the UI can say exactly why.
 */

import { getOpDefinition } from '@/engine/ops/registry';
import { AGENT_LAYER_BLEND_MODE_IDS } from './agentDocumentGraph';
import type { AgentAdjustmentOpV1 } from './agentAdjustment';
import { AGENT_EFFECT_OPS_V1 } from './agentEffect';
import type { AgentImageInspectionMetric } from './agentImageInspection';
import { AGENT_LAYER_MASK_OPERATIONS_V1 } from './agentLayerMask';
import type { AgentOutcomeMetricV1 } from './agentOutcomeAssertion';
import { AGENT_SELECTION_OPERATIONS_V1 } from './agentSelection';

const MAX_GOAL_LENGTH = 2_000;
const freeze = <T,>(value: T): T => Object.freeze(value);

export type AgentLocalPlannerIntentIdV1 =
  | 'adjust-exposure'
  | 'adjust-brightness-contrast'
  | 'adjust-vibrance'
  | 'adjust-color-temperature'
  | 'adjust-sharpen'
  | 'layer-opacity'
  | 'layer-visibility-hide'
  | 'layer-visibility-show'
  | 'layer-blend-mode';

export type AgentLocalPlannerToolV1 = 'gimpshop.add_adjustment' | 'gimpshop.set_layer_properties';

/**
 * One directional outcome prediction: a closed metric plus the sign of the
 * change the step's FIXED arguments imply. This is the whole of an expectation
 * template — the planner turns predictions into bounded assertions in the
 * `agent-outcome-expectation-v1` grammar (ADR 0026), with ranges derived from
 * the measured baseline where one exists. A template never invents a metric,
 * a magnitude, or a direction the fixed args cannot justify.
 */
export type AgentLocalPlannerExpectationPredictionV1 = Readonly<{
  readonly metric: AgentOutcomeMetricV1;
  readonly sign: 1 | -1;
}>;

/**
 * A closed, plan-only recipe.  It is intentionally separate from the
 * single-command intent table: its arguments are fixed lexicon literals, not
 * text extracted from a goal, and its ordered operation names are the drift
 * matcher's vocabulary (ADR 0021).  The planner still routes every emitted
 * call through the ordinary proposal parser.
 */
export interface AgentLocalPlannerCompositeRecipeV1 {
  readonly id:
    | 'warm-vintage'
    | 'isolate-and-adjust-background'
    | 'punchy-contrast'
    | 'black-white-toned'
    | 'portrait-warm-soft';
  /** Every term must occur as a whole word for this closed recipe to match. */
  readonly triggerTerms: readonly string[];
  /** Canonical positive goal used by the wire-idempotency test. */
  readonly exampleGoal: string;
  readonly steps: readonly Readonly<{
    readonly tool: 'gimpshop.manage_effect' | 'gimpshop.manage_selection' | 'gimpshop.manage_layer_mask';
    readonly targetKind: 'document' | 'active-layer';
    readonly operation: string;
    readonly args: Readonly<Record<string, unknown>>;
    /**
     * The step's CLOSED expectation template (slate 2.2a): each entry is a
     * direction this step's fixed args imply for one closed outcome metric.
     * An empty list means the fixed args genuinely predict no closed metric's
     * direction, and the step carries expectation `null` — an unfalsifiable
     * expectation would turn ADR 0026's repair loop into a false-positive
     * machine, so absence is the honest template.
     */
    readonly expectationPredictions: readonly AgentLocalPlannerExpectationPredictionV1[];
  }>[];
}

/**
 * The shipped local-planner breadth, kept beside the emitting data rather
 * than recreated by presentation code. The 198-command Agent Run surface is
 * intentionally broader than this keyless, fixed-argument subset.
 */
export const AGENT_LOCAL_PLANNER_LEXICON_BREADTH_V1 = freeze({
  singleIntentFamilies: freeze([
    freeze({ id: 'non-destructive-adjustments', intentIds: freeze(['adjust-exposure', 'adjust-brightness-contrast', 'adjust-vibrance', 'adjust-color-temperature', 'adjust-sharpen']) }),
    freeze({ id: 'active-layer-properties', intentIds: freeze(['layer-opacity', 'layer-visibility-hide', 'layer-visibility-show', 'layer-blend-mode']) }),
  ]),
  declinedCompositeWorkflows: freeze([
    freeze({ id: 'flatten-and-sharpen-for-export', reason: 'Flattening and export are destructive or external work, so neither belongs in the fixed local lexicon.' }),
    freeze({ id: 'straighten-and-crop-free-tidy', reason: 'Geometry and crop workflows need person-defined coordinates or bounds, which fixed local arguments may not invent.' }),
  ]),
});

export interface AgentLocalPlannerIntentV1 {
  /** Stable lexicon id; UI state only, never a document reference. */
  readonly id: AgentLocalPlannerIntentIdV1;
  /** Lowercased NFKC whole-word match terms. Each term belongs to one intent. */
  readonly terms: readonly string[];
  readonly tool: AgentLocalPlannerToolV1;
  /** For `gimpshop.add_adjustment` intents, the closed registry op. */
  readonly adjustmentOp?: AgentAdjustmentOpV1;
  /**
   * `goal-derived`: the direction comes from the sign of the goal-stated
   * value; fixed directions belong to the visibility intents; `null` means no
   * meaningful direction (blend mode).
   */
  readonly direction: 'increase' | 'decrease' | 'goal-derived' | null;
  /** Whole-image inspection groups the planner observes before acting. */
  readonly inspectionGroups: readonly AgentImageInspectionMetric[];
  /** Expectation metrics this intent predicts (subset actually emitted). */
  readonly expectationMetrics: readonly AgentOutcomeMetricV1[];
}

function intent(value: AgentLocalPlannerIntentV1): AgentLocalPlannerIntentV1 {
  return freeze({
    ...value,
    terms: freeze([...value.terms]),
    inspectionGroups: freeze([...value.inspectionGroups]),
    expectationMetrics: freeze([...value.expectationMetrics]),
  });
}

/**
 * The closed intent table. Only capabilities the catalog marks `agent-run` +
 * `agent-with-review` and that are genuinely non-destructive appear here:
 * registry-bounded non-destructive adjustments (`non-destructive-effects`)
 * and reversible layer properties (`layer-properties`). Destructive, spatial,
 * selection, export, text, and cross-document work is intentionally absent.
 */
export const AGENT_LOCAL_PLANNER_INTENTS_V1: readonly AgentLocalPlannerIntentV1[] = freeze([
  intent({
    id: 'adjust-exposure',
    terms: ['exposure', 'stops'],
    tool: 'gimpshop.add_adjustment',
    adjustmentOp: 'exposure',
    direction: 'goal-derived',
    inspectionGroups: ['luminance-percentiles'],
    expectationMetrics: ['luminance-p50'],
  }),
  intent({
    id: 'adjust-brightness-contrast',
    terms: ['brightness', 'contrast', 'brighten', 'brighter', 'darken', 'darker'],
    tool: 'gimpshop.add_adjustment',
    adjustmentOp: 'brightness-contrast',
    direction: 'goal-derived',
    inspectionGroups: ['luminance-percentiles', 'contrast'],
    expectationMetrics: ['luminance-p50', 'contrast-p01-to-p99'],
  }),
  intent({
    id: 'adjust-vibrance',
    terms: ['vibrance', 'saturate', 'saturation', 'desaturate', 'vivid'],
    tool: 'gimpshop.add_adjustment',
    adjustmentOp: 'vibrance',
    direction: 'goal-derived',
    // No closed inspection metric predicts saturation reliably, so this
    // intent observes nothing and emits no expectation (never a fake one).
    inspectionGroups: [],
    expectationMetrics: [],
  }),
  intent({
    id: 'adjust-color-temperature',
    terms: ['temperature', 'warm', 'warmer', 'cool', 'cooler', 'tint'],
    tool: 'gimpshop.add_adjustment',
    adjustmentOp: 'color-temperature',
    direction: 'goal-derived',
    inspectionGroups: ['channel-means'],
    expectationMetrics: ['channel-mean-red', 'channel-mean-blue'],
  }),
  intent({
    id: 'adjust-sharpen',
    terms: ['sharpen', 'sharpness', 'unsharp'],
    tool: 'gimpshop.add_adjustment',
    adjustmentOp: 'sharpen',
    direction: 'increase',
    inspectionGroups: ['edge-sharpness'],
    expectationMetrics: ['edge-sharpness-adjacent-rgb-delta'],
  }),
  intent({
    id: 'layer-opacity',
    terms: ['opacity', 'transparency', 'translucent'],
    tool: 'gimpshop.set_layer_properties',
    direction: 'goal-derived',
    inspectionGroups: ['alpha-coverage'],
    expectationMetrics: ['alpha-mean-opacity'],
  }),
  intent({
    id: 'layer-visibility-hide',
    terms: ['hide', 'conceal', 'invisible'],
    tool: 'gimpshop.set_layer_properties',
    direction: 'decrease',
    inspectionGroups: ['alpha-coverage'],
    expectationMetrics: ['alpha-mean-opacity'],
  }),
  intent({
    id: 'layer-visibility-show',
    terms: ['show', 'reveal', 'unhide'],
    tool: 'gimpshop.set_layer_properties',
    direction: 'increase',
    inspectionGroups: ['alpha-coverage'],
    expectationMetrics: ['alpha-mean-opacity'],
  }),
  intent({
    id: 'layer-blend-mode',
    terms: ['blend'],
    tool: 'gimpshop.set_layer_properties',
    direction: null,
    inspectionGroups: [],
    expectationMetrics: [],
  }),
]);

/**
 * Whole-word terms this planner refuses to serve, ever. A goal containing any
 * of these is `unsafe-shape` regardless of what else it matches: destructive,
 * spatial, selection, export, text, cross-document, and undo work stays
 * provider-or-human territory.
 */
export const AGENT_LOCAL_PLANNER_UNSAFE_TERMS_V1: readonly string[] = freeze([
  'delete', 'remove', 'erase', 'clear', 'redact', 'cut', 'crop', 'trim',
  'export', 'save', 'download', 'upload', 'file', 'files',
  'select', 'selection', 'deselect', 'mask', 'masks', 'region', 'regions',
  'resize', 'scale', 'rotate', 'flip', 'mirror', 'move', 'position', 'transform',
  'text', 'caption', 'title', 'font',
  'undo', 'revert', 'redo',
  'blur', 'denoise', 'noise', 'dehaze', 'merge', 'flatten', 'rasterize',
]);

function requiredOperation<T extends string>(values: readonly T[], expected: T): T {
  const found = values.find((value) => value === expected);
  if (found === undefined) throw new Error(`Missing closed local-planner operation: ${expected}`);
  return found;
}

const COLOR_TEMPERATURE_OPERATION = requiredOperation(AGENT_EFFECT_OPS_V1, 'color-temperature');
const VIGNETTE_OPERATION = requiredOperation(AGENT_EFFECT_OPS_V1, 'vignette');
const VIBRANCE_OPERATION = requiredOperation(AGENT_EFFECT_OPS_V1, 'vibrance');
const BRIGHTNESS_CONTRAST_OPERATION = requiredOperation(AGENT_EFFECT_OPS_V1, 'brightness-contrast');
const SHARPEN_OPERATION = requiredOperation(AGENT_EFFECT_OPS_V1, 'sharpen');
const BLACK_WHITE_OPERATION = requiredOperation(AGENT_EFFECT_OPS_V1, 'black-white');
const CLARITY_OPERATION = requiredOperation(AGENT_EFFECT_OPS_V1, 'clarity');
const COLOR_RANGE_OPERATION = requiredOperation(AGENT_SELECTION_OPERATIONS_V1, 'color-range');
const CLEAR_SELECTION_OPERATION = requiredOperation(AGENT_SELECTION_OPERATIONS_V1, 'clear');
const ADD_MASK_FROM_SELECTION_OPERATION = requiredOperation(AGENT_LAYER_MASK_OPERATIONS_V1, 'add-mask-from-selection');

const compositeRecipe = (recipe: AgentLocalPlannerCompositeRecipeV1): AgentLocalPlannerCompositeRecipeV1 => freeze({
  ...recipe,
  triggerTerms: freeze([...recipe.triggerTerms]),
  steps: freeze(recipe.steps.map((step) => freeze({
    ...step,
    args: freeze(Object.assign(Object.create(null), step.args)),
    expectationPredictions: freeze(step.expectationPredictions.map((prediction) => freeze({ ...prediction }))),
  }))),
});

/**
 * The complete provider-free composite vocabulary.  Values are fixed, parser
 * bounded literals; no free text, coordinates, handles, or inferred numbers
 * enter a recipe.
 */
export const AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1: readonly AgentLocalPlannerCompositeRecipeV1[] = freeze([
  compositeRecipe({
    id: 'warm-vintage',
    triggerTerms: ['warm', 'vintage', 'look'],
    exampleGoal: 'Give this a warm vintage look.',
    steps: [
      {
        tool: 'gimpshop.manage_effect', targetKind: 'document', operation: COLOR_TEMPERATURE_OPERATION,
        args: { action: 'add', target: 'document', op: COLOR_TEMPERATURE_OPERATION, params: { temperature: 0.25, tint: 0.05 } },
        // temperature +0.25 shifts the white point toward red and away from
        // blue on every non-degenerate image, so the fixed args justify the
        // SIGNS of both channel means and nothing about their magnitude —
        // the planner bounds each range against the measured baseline.
        expectationPredictions: [
          { metric: 'channel-mean-red', sign: 1 },
          { metric: 'channel-mean-blue', sign: -1 },
        ],
      },
      {
        tool: 'gimpshop.manage_effect', targetKind: 'document', operation: VIGNETTE_OPERATION,
        args: { action: 'add', target: 'document', op: VIGNETTE_OPERATION, params: { amount: -0.3, feather: 0.6 } },
        // amount −0.3 at feather 0.6 darkens everything outside a small
        // centre, which pulls the median luminance down whenever it has room
        // to fall. Direction only: how far it falls depends on the image.
        expectationPredictions: [{ metric: 'luminance-p50', sign: -1 }],
      },
    ],
  }),
  compositeRecipe({
    id: 'isolate-and-adjust-background',
    triggerTerms: ['select', 'background', 'mask', 'vignette'],
    exampleGoal: 'Select the background, mask it, and add a vignette.',
    steps: [
      {
        tool: 'gimpshop.manage_selection', targetKind: 'document', operation: COLOR_RANGE_OPERATION,
        args: { operation: COLOR_RANGE_OPERATION, reference: 'foreground', threshold: 24, feather: 0, criterion: 'composite', combine: 'replace' },
        // A selection changes no pixels, so no whole-image metric can move.
        expectationPredictions: [],
      },
      {
        tool: 'gimpshop.manage_layer_mask', targetKind: 'active-layer', operation: ADD_MASK_FROM_SELECTION_OPERATION,
        args: { operation: ADD_MASK_FROM_SELECTION_OPERATION },
        // How much alpha the mask removes depends on what the colour-range
        // selection captured on THIS image, not on the fixed args — a
        // full-coverage selection removes nothing. No honest direction exists.
        expectationPredictions: [],
      },
      // The mask captured the coverage; the still-active selection would make
      // the exact effect command refuse with `selection-active`, so the
      // recipe clears it first — the same thing a careful person does.
      {
        tool: 'gimpshop.manage_selection', targetKind: 'document', operation: CLEAR_SELECTION_OPERATION,
        args: { operation: CLEAR_SELECTION_OPERATION },
        // Clearing a selection changes no pixels.
        expectationPredictions: [],
      },
      {
        tool: 'gimpshop.manage_effect', targetKind: 'document', operation: VIGNETTE_OPERATION,
        args: { action: 'add', target: 'document', op: VIGNETTE_OPERATION, params: { amount: -0.3, feather: 0.6 } },
        // Same fixed args and same justification as the warm-vintage vignette.
        expectationPredictions: [{ metric: 'luminance-p50', sign: -1 }],
      },
    ],
  }),
  compositeRecipe({
    id: 'punchy-contrast',
    triggerTerms: ['punchy', 'contrast', 'look'],
    exampleGoal: 'Give this a punchy contrast look.',
    steps: [
      {
        tool: 'gimpshop.manage_effect', targetKind: 'document', operation: VIBRANCE_OPERATION,
        args: { action: 'add', target: 'document', op: VIBRANCE_OPERATION, params: { vibrance: 0.25, saturation: 0.08 } },
        // The closed metric vocabulary carries no chroma/saturation scalar, so
        // vibrance +0.25 predicts nothing measurable. Adding a chroma metric
        // would require extending `agentImageInspection` first and is the
        // ADR 0026-amendment follow-up — NOT invented here.
        expectationPredictions: [],
      },
      {
        tool: 'gimpshop.manage_effect', targetKind: 'document', operation: BRIGHTNESS_CONTRAST_OPERATION,
        args: { action: 'add', target: 'document', op: BRIGHTNESS_CONTRAST_OPERATION, params: { contrast: 0.22 } },
        // contrast +0.22 (no brightness term) widens the tonal spread, so the
        // p01→p99 span rises. Sign only; the spread's ceiling is image-bound.
        expectationPredictions: [{ metric: 'contrast-p01-to-p99', sign: 1 }],
      },
      {
        tool: 'gimpshop.manage_effect', targetKind: 'document', operation: SHARPEN_OPERATION,
        args: { action: 'add', target: 'document', op: SHARPEN_OPERATION, params: { stdDev: 0.9, scale: 0.8, threshold: 0 } },
        // scale 0.8 > 0 with threshold 0 amplifies every edge, so adjacent-RGB
        // deltas rise — the same sign the single-intent sharpen path predicts.
        expectationPredictions: [{ metric: 'edge-sharpness-adjacent-rgb-delta', sign: 1 }],
      },
    ],
  }),
  compositeRecipe({
    id: 'black-white-toned',
    triggerTerms: ['black', 'white', 'tone'],
    exampleGoal: 'Convert this portrait to black-and-white with a tone adjustment.',
    steps: [
      {
        tool: 'gimpshop.manage_effect', targetKind: 'document', operation: BLACK_WHITE_OPERATION,
        args: { action: 'add', target: 'document', op: BLACK_WHITE_OPERATION, params: { red: 0.5, yellow: 0.7, green: 0.5, cyan: 0.5, blue: 0.2, magenta: 0.6 } },
        // Desaturation is the real outcome, and no closed metric measures it
        // (the chroma-metric gap named on the vibrance step). The per-channel
        // mean directions depend on the image's hue balance, not on these
        // fixed mix weights, so no direction is honestly derivable.
        expectationPredictions: [],
      },
      {
        tool: 'gimpshop.manage_effect', targetKind: 'document', operation: BRIGHTNESS_CONTRAST_OPERATION,
        args: { action: 'add', target: 'document', op: BRIGHTNESS_CONTRAST_OPERATION, params: { contrast: 0.18 } },
        // contrast +0.18 widens the tonal spread — same justification as the
        // punchy-contrast step, at a smaller (still strictly positive) amount.
        expectationPredictions: [{ metric: 'contrast-p01-to-p99', sign: 1 }],
      },
    ],
  }),
  compositeRecipe({
    id: 'portrait-warm-soft',
    triggerTerms: ['portrait', 'warm', 'soften'],
    exampleGoal: 'Give this portrait a warm, soften treatment.',
    steps: [
      {
        tool: 'gimpshop.manage_effect', targetKind: 'document', operation: COLOR_TEMPERATURE_OPERATION,
        args: { action: 'add', target: 'document', op: COLOR_TEMPERATURE_OPERATION, params: { temperature: 0.18, tint: 0.04 } },
        // temperature +0.18: same red-up / blue-down white-point argument as
        // the warm-vintage step, at a smaller strictly positive amount.
        expectationPredictions: [
          { metric: 'channel-mean-red', sign: 1 },
          { metric: 'channel-mean-blue', sign: -1 },
        ],
      },
      {
        tool: 'gimpshop.manage_effect', targetKind: 'document', operation: CLARITY_OPERATION,
        args: { action: 'add', target: 'document', op: CLARITY_OPERATION, params: { amount: -0.18, radius: 42 } },
        // amount −0.18 is negative clarity: local contrast is reduced, so
        // adjacent-RGB edge deltas fall. Sign only — the softening magnitude
        // depends on how much edge energy the image had.
        expectationPredictions: [{ metric: 'edge-sharpness-adjacent-rgb-delta', sign: -1 }],
      },
    ],
  }),
]);

export type AgentLocalPlannerMatchV1 =
  | Readonly<{
      kind: 'matched';
      intent: AgentLocalPlannerIntentV1;
      /** Ranked (score desc, id asc) candidates; the head is the match. */
      ranking: readonly Readonly<{ id: AgentLocalPlannerIntentIdV1; score: number }>[];
    }>
  | Readonly<{ kind: 'ambiguous'; intentIds: readonly AgentLocalPlannerIntentIdV1[] }>
  | Readonly<{ kind: 'unmatched' }>
  | Readonly<{ kind: 'unsafe-shape'; matchedTerms: readonly string[] }>;

const FORBIDDEN_TEXT = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;

function goalWords(goal: string): readonly string[] {
  return goal.normalize('NFKC').toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Conservative composite matcher.  A composite must name every structural
 * part of its closed recipe; close-but-not-complete wording falls through to
 * the existing single-command matcher/refusal rather than guessing a plan.
 */
export function matchAgentLocalPlannerCompositeGoalV1(goal: unknown): AgentLocalPlannerCompositeRecipeV1 | null {
  if (typeof goal !== 'string' || goal.length === 0 || goal.length > MAX_GOAL_LENGTH || FORBIDDEN_TEXT.test(goal)) {
    return null;
  }
  const words = new Set(goalWords(goal));
  const orderedWords = goalWords(goal);
  const hasNegatedTrigger = (recipe: AgentLocalPlannerCompositeRecipeV1): boolean => orderedWords.some((word, index) => {
    if (!recipe.triggerTerms.includes(word)) return false;
    return orderedWords.slice(Math.max(0, index - 5), index).some((prior) => prior === 'not' || prior === 'no' || prior === 'without');
  });
  const matches = AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1.filter((recipe) =>
    recipe.triggerTerms.every((term) => words.has(term)) && !hasNegatedTrigger(recipe));
  // A goal that fits two fixed treatments is not a license to choose one.
  return matches.length === 1 ? matches[0] ?? null : null;
}

/**
 * Deterministic, pure whole-word matcher. Same goal string → same result,
 * always. Precedence: unsafe-shape → ambiguous → matched → unmatched.
 */
export function matchAgentLocalPlannerGoalV1(goal: unknown): AgentLocalPlannerMatchV1 {
  if (typeof goal !== 'string' || goal.length === 0 || goal.length > MAX_GOAL_LENGTH || FORBIDDEN_TEXT.test(goal)) {
    return freeze({ kind: 'unmatched' });
  }
  const words = new Set(goalWords(goal));
  const unsafe = AGENT_LOCAL_PLANNER_UNSAFE_TERMS_V1.filter((term) => words.has(term));
  if (unsafe.length > 0) return freeze({ kind: 'unsafe-shape', matchedTerms: freeze(unsafe) });
  const scored = AGENT_LOCAL_PLANNER_INTENTS_V1
    .map((candidate) => ({ candidate, score: candidate.terms.filter((term) => words.has(term)).length }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || (left.candidate.id < right.candidate.id ? -1 : 1));
  if (scored.length === 0) return freeze({ kind: 'unmatched' });
  const top = scored[0]!;
  const tied = scored.filter((entry) => entry.score === top.score);
  if (tied.length > 1) {
    return freeze({ kind: 'ambiguous', intentIds: freeze(tied.map((entry) => entry.candidate.id)) });
  }
  return freeze({
    kind: 'matched',
    intent: top.candidate,
    ranking: freeze(scored.map((entry) => freeze({ id: entry.candidate.id, score: entry.score }))),
  });
}

/** Provider-safe facts the builder may consult; never a live document object. */
export interface AgentLocalPlannerBuildContextV1 {
  /** Opaque provider-safe handle of the observed active layer, if any. */
  readonly activeLayerHandle: string | null;
  /** Observed active-layer facts from the same observation. */
  readonly activeLayer: Readonly<{ visible: boolean; locked: boolean; opacityBps: number; blendMode: string }> | null;
}

export type AgentLocalPlannerBuildV1 =
  | Readonly<{
      ok: true;
      tool: AgentLocalPlannerToolV1;
      args: Readonly<Record<string, unknown>>;
      /**
       * Directional facts for the expectation builder: metric plus the signed
       * goal-stated delta driving it (visibility uses ±1). The planner turns
       * these into bounded assertions against the measured baseline.
       */
      readonly predictions: readonly Readonly<{ metric: AgentOutcomeMetricV1; sign: 1 | -1 }>[];
    }>
  | Readonly<{ ok: false; reason: 'incomplete-command' | 'target-unavailable' | 'no-op' }>;

const buildFailure = (reason: 'incomplete-command' | 'target-unavailable' | 'no-op'): AgentLocalPlannerBuildV1 =>
  freeze({ ok: false, reason });

/** Mirrors the execution policy's goal normalization for word/number reads. */
function normalizedGoal(goal: string): string {
  return goal
    .normalize('NFKC')
    .toLocaleLowerCase('en-US')
    .replace(/_/gu, ' ')
    .replace(/([\p{L}])-([\p{L}])/gu, '$1 $2')
    .trim();
}

function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

const NUMBER = '([+\\-−]?\\d+(?:\\.\\d+)?)';

/** Reads one `label … value` (or `value … label`) binding; null when absent. */
function readNumericBinding(goal: string, label: string, unit: string): number | null {
  const key = escapePattern(label).replace(/\s+/gu, '\\s+');
  const suffix = unit.length > 0 ? `(?:\\s*${unit})?` : '';
  const forward = new RegExp(`\\b${key}\\b\\s*(?:(?:is|=|:|to|at|of)\\s*)?${NUMBER}${suffix}(?![\\p{L}\\p{N}])`, 'u');
  const backward = new RegExp(`${NUMBER}${suffix}\\s*(?:(?:for|of|at)\\s*)?\\b${key}\\b`, 'u');
  const match = forward.exec(goal) ?? backward.exec(goal);
  if (!match?.[1]) return null;
  const parsed = Number(match[1].replace('−', '-'));
  return Number.isFinite(parsed) ? parsed : null;
}

const ACTIVE_LAYER_TARGET = '(?:the\\s+)?(?:active|selected|current)(?:\\s+(?:top|bottom))?\\s+(?:layer|group)';

function spacedParamName(name: string): string {
  return name.replace(/([a-z])([A-Z])/gu, '$1 $2').toLocaleLowerCase('en-US');
}

function buildAdjustment(
  op: AgentAdjustmentOpV1,
  goal: string,
): AgentLocalPlannerBuildV1 {
  const definition = getOpDefinition(op);
  const params: Record<string, number> = Object.create(null);
  for (const spec of definition.params) {
    if (spec.kind !== 'slider' && spec.kind !== 'angle') continue;
    const label = spacedParamName(spec.name);
    if (!new RegExp(`\\b${escapePattern(label).replace(/\s+/gu, '\\s+')}\\b`, 'u').test(goal)) continue;
    const unit = label === 'exposure' ? '(?:stops?)' : '';
    const value = readNumericBinding(goal, label, unit);
    if (value === null || value < spec.min || value > spec.max) return buildFailure('incomplete-command');
    params[spec.name] = value;
  }
  if (Object.keys(params).length === 0) return buildFailure('incomplete-command');
  const predictions: { metric: AgentOutcomeMetricV1; sign: 1 | -1 }[] = [];
  const push = (metric: AgentOutcomeMetricV1, value: number | undefined): void => {
    if (typeof value === 'number' && value !== 0) predictions.push({ metric, sign: value > 0 ? 1 : -1 });
  };
  if (op === 'exposure') push('luminance-p50', params.exposure);
  if (op === 'brightness-contrast') {
    push('luminance-p50', params.brightness);
    push('contrast-p01-to-p99', params.contrast);
  }
  if (op === 'color-temperature' && typeof params.temperature === 'number' && params.temperature !== 0) {
    predictions.push({ metric: 'channel-mean-red', sign: params.temperature > 0 ? 1 : -1 });
    predictions.push({ metric: 'channel-mean-blue', sign: params.temperature > 0 ? -1 : 1 });
  }
  if (op === 'sharpen' && (params.scale === undefined || params.scale > 0)) {
    predictions.push({ metric: 'edge-sharpness-adjacent-rgb-delta', sign: 1 });
  }
  if (Object.values(params).every((value) => value === 0)) return buildFailure('no-op');
  return freeze({
    ok: true,
    tool: 'gimpshop.add_adjustment',
    args: freeze(Object.assign(Object.create(null), {
      action: 'add' as const,
      target: 'document' as const,
      op,
      params: freeze(params),
    })),
    predictions: freeze(predictions.map((entry) => freeze(entry))),
  });
}

function buildLayerOpacity(goal: string, context: AgentLocalPlannerBuildContextV1): AgentLocalPlannerBuildV1 {
  if (!context.activeLayerHandle || !context.activeLayer || context.activeLayer.locked) {
    return buildFailure('target-unavailable');
  }
  const direct = new RegExp(
    `\\b(?:set|change|adjust|make)\\b\\s+${ACTIVE_LAYER_TARGET}\\s+opacity\\s*(?:(?:to|:|=)\\s*)?${NUMBER}(?:\\s*(?:%|percent))?(?![\\p{L}\\p{N}])`,
    'u',
  ).exec(goal);
  if (!direct?.[1]) return buildFailure('incomplete-command');
  const percent = Number(direct[1].replace('−', '-'));
  const opacityBps = percent * 100;
  if (!Number.isFinite(percent) || !Number.isSafeInteger(opacityBps) || opacityBps < 0 || opacityBps > 10_000) {
    return buildFailure('incomplete-command');
  }
  if (opacityBps === context.activeLayer.opacityBps) return buildFailure('no-op');
  return freeze({
    ok: true,
    tool: 'gimpshop.set_layer_properties',
    args: freeze(Object.assign(Object.create(null), { layer: context.activeLayerHandle, opacityBps })),
    predictions: freeze([
      freeze({ metric: 'alpha-mean-opacity' as const, sign: opacityBps > context.activeLayer.opacityBps ? 1 as const : -1 as const }),
    ]),
  });
}

function buildLayerVisibility(
  goal: string,
  context: AgentLocalPlannerBuildContextV1,
  visible: boolean,
): AgentLocalPlannerBuildV1 {
  if (!context.activeLayerHandle || !context.activeLayer || context.activeLayer.locked) {
    return buildFailure('target-unavailable');
  }
  const pattern = visible
    ? new RegExp(`(?:\\b(?:show|reveal)\\b\\s+${ACTIVE_LAYER_TARGET}|\\b(?:make|set|turn)\\b\\s+${ACTIVE_LAYER_TARGET}\\s+(?:to\\s+)?(?:visible|on)\\b)`, 'u')
    : new RegExp(`(?:\\b(?:hide|conceal)\\b\\s+${ACTIVE_LAYER_TARGET}|\\b(?:make|set|turn)\\b\\s+${ACTIVE_LAYER_TARGET}\\s+(?:to\\s+)?(?:hidden|invisible|off)\\b)`, 'u');
  if (!pattern.test(goal)) return buildFailure('incomplete-command');
  if (context.activeLayer.visible === visible) return buildFailure('no-op');
  return freeze({
    ok: true,
    tool: 'gimpshop.set_layer_properties',
    args: freeze(Object.assign(Object.create(null), { layer: context.activeLayerHandle, visible })),
    predictions: freeze([
      freeze({ metric: 'alpha-mean-opacity' as const, sign: visible ? 1 as const : -1 as const }),
    ]),
  });
}

function buildLayerBlendMode(goal: string, context: AgentLocalPlannerBuildContextV1): AgentLocalPlannerBuildV1 {
  if (!context.activeLayerHandle || !context.activeLayer || context.activeLayer.locked) {
    return buildFailure('target-unavailable');
  }
  const dehyphenated = goal.replace(/-/gu, ' ');
  const mentioned = AGENT_LAYER_BLEND_MODE_IDS.filter((mode) =>
    new RegExp(`\\b${escapePattern(mode.replace(/-/gu, ' ')).replace(/\s+/gu, '\\s+')}\\b`, 'u').test(dehyphenated));
  if (mentioned.length !== 1) return buildFailure('incomplete-command');
  const mode = mentioned[0]!;
  const spacedMode = escapePattern(mode.replace(/-/gu, ' ')).replace(/\s+/gu, '\\s+');
  const setMode = new RegExp(`\\b(?:set|change|make)\\b\\s+${ACTIVE_LAYER_TARGET}\\s+blend\\s+mode\\s*(?:(?:to|:|=)\\s*)?\\b${spacedMode}\\b`, 'u');
  const useMode = new RegExp(`\\buse\\b\\s+\\b${spacedMode}\\b\\s+blend\\s+mode\\s+on\\s+${ACTIVE_LAYER_TARGET}`, 'u');
  if (!setMode.test(dehyphenated) && !useMode.test(dehyphenated)) return buildFailure('incomplete-command');
  if (context.activeLayer.blendMode === mode) return buildFailure('no-op');
  return freeze({
    ok: true,
    tool: 'gimpshop.set_layer_properties',
    args: freeze(Object.assign(Object.create(null), { layer: context.activeLayerHandle, blendMode: mode })),
    predictions: freeze([]),
  });
}

/**
 * Builds the single bounded mutation proposal for a matched intent, reading
 * every value out of the goal text (see the module comment for why). Returns
 * a closed failure instead of guessing: `incomplete-command` when a value or
 * required phrasing is absent, `target-unavailable` when the observed editor
 * state cannot host the edit, `no-op` when the request would change nothing.
 */
export function buildAgentLocalPlannerProposalV1(
  matchedIntent: AgentLocalPlannerIntentV1,
  goal: string,
  context: AgentLocalPlannerBuildContextV1,
): AgentLocalPlannerBuildV1 {
  const normalized = normalizedGoal(goal);
  if (normalized.length === 0) return buildFailure('incomplete-command');
  if (matchedIntent.tool === 'gimpshop.add_adjustment') {
    if (!matchedIntent.adjustmentOp) return buildFailure('incomplete-command');
    return buildAdjustment(matchedIntent.adjustmentOp, normalized);
  }
  if (matchedIntent.id === 'layer-opacity') return buildLayerOpacity(normalized, context);
  if (matchedIntent.id === 'layer-visibility-hide') return buildLayerVisibility(normalized, context, false);
  if (matchedIntent.id === 'layer-visibility-show') return buildLayerVisibility(normalized, context, true);
  return buildLayerBlendMode(normalized, context);
}

/* ------------------------------------------------------------------ *
 * ADR 0027: clause segmentation → per-clause matching → plan synthesis
 * ------------------------------------------------------------------ */

/**
 * ADR 0027's clause cap. One synthesized plan carries at most this many
 * clause steps because the planner prepends one baseline `inspect_image`
 * observe step and the plan-proposal wire grammar admits at most
 * `AGENT_PLAN_MAX_STEPS_V1 = 8` steps. The relation
 * `AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1 + 1 === AGENT_PLAN_MAX_STEPS_V1`
 * is pinned by test (this leaf must not import the protocol hub, so the bound
 * is a literal here).
 */
export const AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1 = 7;

/**
 * The CLOSED segmentation grammar, pinned by ADR 0027 — this regex is the
 * grammar, not an approximation of one written elsewhere:
 *
 * - A sentence-boundary character `.` `!` `?` or a comma splits, UNLESS it
 *   sits immediately between two ASCII digits (so "0.5" and "1,024" never
 *   split mid-number).
 * - The coordinating conjunctions `and` and `then` split when they stand as
 *   whole words (not letter/digit-adjacent, ASCII spelling, any case). An
 *   "and then" pair yields an empty fragment between its two boundaries,
 *   which the segmenter discards, so it acts as one boundary.
 *
 * Nothing else splits. There is no nesting, no quoting, and no repair.
 */
const AGENT_LOCAL_PLANNER_CLAUSE_BOUNDARY_V1 =
  /(?<![0-9])[.!?,]|[.!?,](?![0-9])|(?<![\p{L}\p{N}])(?:and|then)(?![\p{L}\p{N}])/giu;

/**
 * Splits a goal into candidate clauses under the closed grammar above.
 * Fragments containing no `[\p{L}\p{N}]+` word are delimiter residue and are
 * discarded. Returns null for a malformed goal (same guards as the matchers).
 * Clause text is the trimmed ORIGINAL substring, because act-time argument
 * extraction reads values out of exactly what the operator typed.
 */
export function segmentAgentLocalPlannerGoalClausesV1(goal: unknown): readonly string[] | null {
  if (typeof goal !== 'string' || goal.length === 0 || goal.length > MAX_GOAL_LENGTH || FORBIDDEN_TEXT.test(goal)) {
    return null;
  }
  return freeze(
    goal
      .split(AGENT_LOCAL_PLANNER_CLAUSE_BOUNDARY_V1)
      .map((fragment) => fragment.trim())
      .filter((fragment) => goalWords(fragment).length > 0),
  );
}

export type AgentLocalPlannerSynthesisV1 =
  | Readonly<{
      kind: 'synthesized';
      /** Ordered exactly as stated in the goal; duplicates are permitted. */
      clauses: readonly Readonly<{ text: string; intent: AgentLocalPlannerIntentV1 }>[];
    }>
  | Readonly<{ kind: 'clause-ambiguous'; clauseText: string; intentIds: readonly AgentLocalPlannerIntentIdV1[] }>
  | Readonly<{ kind: 'too-many-clauses'; clauseCount: number }>
  | Readonly<{ kind: 'clause-unmatched'; clauseText: string }>
  | Readonly<{ kind: 'not-applicable' }>;

/**
 * ADR 0027 plan synthesis: segment the goal, then require every clause to
 * match EXACTLY ONE intent at a unique top score via the unchanged
 * `matchAgentLocalPlannerGoalV1`. A clause that is ambiguous or unmatched
 * fails the WHOLE synthesis — partitioning supported clauses away from
 * unsupported ones is explicitly future work under a separate ADR 0024
 * amendment, not built here.
 *
 * The individually-admissible invariant: because each clause is matched by
 * the single-intent matcher, a synthesized plan can only union intents from
 * the closed intent table — intents the single-intent path already serves.
 * Synthesis introduces no operation, argument, or authority of its own;
 * argument values are still extracted from the operator's clause text at act
 * time by `buildAgentLocalPlannerProposalV1`, so the execution policy's
 * proof-against-goal-text holds byte-unchanged.
 *
 * `not-applicable` (malformed goal, or fewer than two clauses) and
 * `clause-unmatched` tell the caller synthesis adds nothing over the
 * whole-goal refusal it already holds; they are never their own refusal.
 */
export function synthesizeAgentLocalPlannerGoalV1(goal: unknown): AgentLocalPlannerSynthesisV1 {
  const clauses = segmentAgentLocalPlannerGoalClausesV1(goal);
  if (!clauses || clauses.length < 2) return freeze({ kind: 'not-applicable' });
  if (clauses.length > AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1) {
    return freeze({ kind: 'too-many-clauses', clauseCount: clauses.length });
  }
  const matched: Readonly<{ text: string; intent: AgentLocalPlannerIntentV1 }>[] = [];
  for (const text of clauses) {
    const match = matchAgentLocalPlannerGoalV1(text);
    if (match.kind === 'ambiguous') {
      return freeze({ kind: 'clause-ambiguous', clauseText: text, intentIds: match.intentIds });
    }
    // `unmatched` fails the synthesis. `unsafe-shape` is defensively treated
    // the same way: the planner refuses an unsafe WHOLE goal before ever
    // trying synthesis, so an unsafe clause here means the caller skipped
    // that gate — fail closed rather than plan around it.
    if (match.kind !== 'matched') return freeze({ kind: 'clause-unmatched', clauseText: text });
    matched.push(freeze({ text, intent: match.intent }));
  }
  return freeze({ kind: 'synthesized', clauses: freeze(matched) });
}
