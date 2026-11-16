/**
 * Closed goal lexicon for the provider-free local planner.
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
import { AGENT_LAYER_BLEND_MODE_IDS } from '@/lib/automation/agent/agentDocumentGraph';
import type { AgentAdjustmentOpV1 } from '@/lib/automation/agent/agentAdjustment';
import { AGENT_EFFECT_OPS_V1, agentEffectAddStatedParamsV1, type AgentEffectOpV1 } from '@/lib/automation/agent/agentEffect';
import type { AgentImageInspectionMetric } from '@/lib/automation/agent/agentImageInspection';
import { AGENT_LAYER_MASK_OPERATIONS_V1 } from '@/lib/automation/agent/layer/agentLayerMask';
import type { AgentOutcomeMetricV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import { AGENT_SELECTION_OPERATIONS_V1 } from '@/lib/automation/agent/selection/agentSelection';
import {
  goalHasDisallowedNegativeConstruction as compoundGoalHasDisallowedNegativeV1,
  goalHasInterrogativeModal as compoundGoalHasInterrogativeModalV1,
  goalHasMetaInstruction as compoundGoalHasMetaInstructionV1,
  hasDirectCommandClause,
} from '@/lib/automation/core/agentPositiveGoalGrammar';

const MAX_GOAL_LENGTH = 2_000;
const freeze = <T,>(value: T): T => Object.freeze(value);

export type AgentLocalPlannerIntentIdV1 =
  | 'adjust-exposure'
  | 'adjust-brightness-contrast'
  | 'adjust-vibrance'
  | 'adjust-color-temperature'
  | 'adjust-sharpen'
  | 'adjust-vignette'
  | 'adjust-clarity'
  | 'adjust-posterize'
  | 'adjust-solarize'
  | 'adjust-invert'
  | 'adjust-sepia'
  | 'layer-opacity'
  | 'layer-visibility-hide'
  | 'layer-visibility-show'
  | 'layer-blend-mode';

/**
 * IMP38 lexicon breadth: `gimpshop.manage_effect` joins the single-intent tool
 * set for registry effect ops outside the five-op adjustment wire contract.
 * Effect intents are document-target `add` commands only; the unchanged
 * execution policy (`goalExplicitlyAllowsEffect`) demands EVERY registry
 * parameter of the op be named and numerically bound in the goal text, so the
 * builder below mirrors exactly that rule.
 */
export type AgentLocalPlannerToolV1 =
  | 'gimpshop.add_adjustment'
  | 'gimpshop.manage_effect'
  | 'gimpshop.set_layer_properties';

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
     * The step's CLOSED expectation template: each entry is a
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
 * The pure initializer contains only fresh literals and freezes; observable
 * work inside it could be removed when this export is unused.
 */
export const AGENT_LOCAL_PLANNER_LEXICON_BREADTH_V1 = /*#__PURE__*/ (() => freeze({
  singleIntentFamilies: freeze([
    freeze({ id: 'non-destructive-adjustments', intentIds: freeze(['adjust-exposure', 'adjust-brightness-contrast', 'adjust-vibrance', 'adjust-color-temperature', 'adjust-sharpen']) }),
    freeze({ id: 'registry-effects', intentIds: freeze(['adjust-vignette', 'adjust-clarity', 'adjust-posterize', 'adjust-solarize', 'adjust-invert', 'adjust-sepia']) }),
    freeze({ id: 'active-layer-properties', intentIds: freeze(['layer-opacity', 'layer-visibility-hide', 'layer-visibility-show', 'layer-blend-mode']) }),
  ]),
  declinedCompositeWorkflows: freeze([
    freeze({ id: 'flatten-and-sharpen-for-export', reason: 'Flattening and export are destructive or external work, so neither belongs in the fixed local lexicon.' }),
    freeze({ id: 'straighten-and-crop-free-tidy', reason: 'Geometry and crop workflows need person-defined coordinates or bounds, which fixed local arguments may not invent.' }),
  ]),
  /**
   * IMP38 considered-and-declined single intents, recorded as data so the next
   * widening pass does not re-litigate them. The unsafe-term table stays
   * authoritative: an intent whose only natural phrasing contains an unsafe
   * term is structurally out of scope, never a reason to soften that table.
   */
  declinedSingleIntents: freeze([
    freeze({ id: 'gaussian-blur', reason: 'The policy grammar requires the op name, and every phrasing of it contains the unsafe term "blur"; the goal is unsafe-shape before matching can happen.' }),
    freeze({ id: 'noise-grain', reason: 'No closed registry effect op serves grain or noise reduction (the denoise family is photo-actions, and film grain is seed-driven), and "noise"/"denoise" are unsafe terms besides.' }),
    freeze({ id: 'hue-saturation', reason: 'The policy grammar requires the "hue saturation" op name and a bound "saturation" value, and "saturation"/"saturate" already trigger adjust-vibrance, so every admissible goal ties two intents (ambiguous).' }),
    freeze({ id: 'threshold', reason: 'A "threshold" trigger term would tie against adjust-sharpen whenever a sharpen goal states its own threshold parameter, regressing previously served goals into ambiguity.' }),
    freeze({ id: 'black-white-single', reason: 'The policy requires all six channel weights named and bound in goal text; no natural sentence carries them, and the composite black-white-toned recipe already serves the phrasing.' }),
    freeze({ id: 'layer-lock-unlock-rename', reason: 'gimpshop.manage_layer_stack is class layer-stack, outside the plan-deferrable classes, so a matched lock/rename clause would put a plan-step-forbidden step into every synthesized or partitioned plan and dead-end mixed goals that partition serves today.' }),
    freeze({ id: 'add-text-headline', reason: 'The policy admits operator-quoted text content, but its grammar requires the words "text layer", and "text" is an unsafe term; every admissible goal is unsafe-shape before matching. Out of scope without weakening the unsafe table.' }),
  ]),
}))();

export interface AgentLocalPlannerIntentV1 {
  /** Stable lexicon id; UI state only, never a document reference. */
  readonly id: AgentLocalPlannerIntentIdV1;
  /** Lowercased NFKC whole-word match terms. Each term belongs to one intent. */
  readonly terms: readonly string[];
  readonly tool: AgentLocalPlannerToolV1;
  /** For `gimpshop.add_adjustment` intents, the closed registry op. */
  readonly adjustmentOp?: AgentAdjustmentOpV1;
  /**
   * For `gimpshop.manage_effect` intents, the closed registry op. Fully
   * numeric (slider/angle) parameter surfaces only, so every argument value
   * is goal-text-provable under the unchanged execution policy.
   */
  readonly effectOp?: AgentEffectOpV1;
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
  /**
   * Canonical positive goal, pinned by test to (a) match exactly this intent,
   * (b) build a complete bounded proposal, and (c) pass the unchanged
   * execution policy. New intents regress here first, loudly.
   */
  readonly exampleGoal: string;
}

function intent(value: AgentLocalPlannerIntentV1): AgentLocalPlannerIntentV1 {
  return freeze({
    ...value,
    terms: freeze([...value.terms]),
    inspectionGroups: freeze([...value.inspectionGroups]),
    expectationMetrics: freeze([...value.expectationMetrics]),
  });
}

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
const POSTERIZE_OPERATION = requiredOperation(AGENT_EFFECT_OPS_V1, 'posterize');
const SOLARIZE_OPERATION = requiredOperation(AGENT_EFFECT_OPS_V1, 'solarize');
const INVERT_OPERATION = requiredOperation(AGENT_EFFECT_OPS_V1, 'invert-perceptual');
const SEPIA_OPERATION = requiredOperation(AGENT_EFFECT_OPS_V1, 'sepia');
const COLOR_RANGE_OPERATION = requiredOperation(AGENT_SELECTION_OPERATIONS_V1, 'color-range');
const CLEAR_SELECTION_OPERATION = requiredOperation(AGENT_SELECTION_OPERATIONS_V1, 'clear');
const ADD_MASK_FROM_SELECTION_OPERATION = requiredOperation(AGENT_LAYER_MASK_OPERATIONS_V1, 'add-mask-from-selection');

/**
 * The closed intent table. Only capabilities the catalog marks `agent-run` +
 * `agent-with-review` and that are genuinely non-destructive appear here:
 * registry-bounded non-destructive adjustments and effects
 * (`non-destructive-effects`) and reversible layer properties
 * (`layer-properties`). Destructive, spatial, selection, export, text, and
 * cross-document work is intentionally absent.
 *
 * Effect intents (IMP38) admit only registry ops whose entire parameter
 * surface is numeric sliders/angles: the unchanged execution policy proves a
 * document-target effect `add` by requiring EVERY registry parameter named
 * and bound in the goal text, so an op with a choice/color/levels parameter
 * has no goal-text-provable arg shape here (see `declinedSingleIntents`).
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
    exampleGoal: 'Add an exposure adjustment to the whole image with exposure 0.5.',
  }),
  intent({
    id: 'adjust-brightness-contrast',
    terms: ['brightness', 'contrast', 'brighten', 'brighter', 'darken', 'darker'],
    tool: 'gimpshop.add_adjustment',
    adjustmentOp: 'brightness-contrast',
    direction: 'goal-derived',
    inspectionGroups: ['luminance-percentiles', 'contrast'],
    expectationMetrics: ['luminance-p50', 'contrast-p01-to-p99'],
    exampleGoal: 'Add a brightness contrast adjustment to the whole image with brightness 0.2 and contrast 0.1.',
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
    exampleGoal: 'Add a vibrance adjustment to the whole image with vibrance 0.3.',
  }),
  intent({
    id: 'adjust-color-temperature',
    terms: ['temperature', 'warm', 'warmer', 'warmth', 'cool', 'cooler', 'tint'],
    tool: 'gimpshop.add_adjustment',
    adjustmentOp: 'color-temperature',
    direction: 'goal-derived',
    inspectionGroups: ['channel-means'],
    expectationMetrics: ['channel-mean-red', 'channel-mean-blue'],
    exampleGoal: 'Add a color temperature adjustment to the whole image with temperature 0.2.',
  }),
  intent({
    id: 'adjust-sharpen',
    // CR2 adds the exact whole word `sharper`. It is the direction-only form
    // of the same intent ("make it sharper"), and it is added as a literal
    // term — never as fuzzy or prefix matching, which would let `sharper`
    // steal unrelated words.
    terms: ['sharpen', 'sharpness', 'sharper', 'unsharp'],
    tool: 'gimpshop.add_adjustment',
    adjustmentOp: 'sharpen',
    direction: 'increase',
    inspectionGroups: ['edge-sharpness'],
    expectationMetrics: ['edge-sharpness-adjacent-rgb-delta'],
    // "scale" is an unsafe term (spatial family), so the canonical sharpen
    // command binds std dev instead — the shipped "Sharpen with scale 1."
    // starter is unsafe-shaped for the same reason (pre-existing, pinned in
    // the collision-regression suite).
    exampleGoal: 'Add a sharpen adjustment to the whole image with std dev 0.9.',
  }),
  intent({
    id: 'adjust-vignette',
    terms: ['vignette'],
    tool: 'gimpshop.manage_effect',
    effectOp: VIGNETTE_OPERATION,
    direction: 'goal-derived',
    // Pinned-empty template: whether the MEDIAN luminance moves depends on
    // the operator-chosen midpoint/roundness/feather coverage (a high
    // midpoint leaves the median pixel untouched), so the amount's sign alone
    // cannot honestly promise any whole-image metric. The warm-vintage recipe
    // predicts luminance-p50 only because its FIXED wide-feather args
    // guarantee coverage; operator-chosen args do not.
    inspectionGroups: [],
    expectationMetrics: [],
    exampleGoal: 'Add a vignette effect to the whole image with amount -0.3, midpoint 0.5, roundness 0.5, and feather 0.6.',
  }),
  intent({
    id: 'adjust-clarity',
    terms: ['clarity'],
    tool: 'gimpshop.manage_effect',
    effectOp: CLARITY_OPERATION,
    direction: 'goal-derived',
    // Same physics as the portrait-warm-soft recipe step: clarity is signed
    // local contrast, so the goal-stated amount's sign predicts the direction
    // of adjacent-RGB edge deltas — and nothing about magnitude.
    inspectionGroups: ['edge-sharpness'],
    expectationMetrics: ['edge-sharpness-adjacent-rgb-delta'],
    exampleGoal: 'Add a clarity effect to the whole image with amount 0.3 and radius 40.',
  }),
  intent({
    id: 'adjust-posterize',
    terms: ['posterize'],
    tool: 'gimpshop.manage_effect',
    effectOp: POSTERIZE_OPERATION,
    direction: null,
    // Pinned-empty template: quantizing to N levels moves each percentile
    // toward its nearest quantization step, a direction that depends on the
    // image's histogram, not on the goal-stated level count.
    inspectionGroups: [],
    expectationMetrics: [],
    exampleGoal: 'Add a posterize effect to the whole image with levels 4.',
  }),
  intent({
    id: 'adjust-solarize',
    terms: ['solarize'],
    tool: 'gimpshop.manage_effect',
    effectOp: SOLARIZE_OPERATION,
    direction: null,
    // Pinned-empty template: solarize inverts only the pixels above the
    // goal-stated threshold, so every whole-image direction depends on how
    // much of THIS image sits above it. No honest fixed sign exists.
    inspectionGroups: [],
    expectationMetrics: [],
    exampleGoal: 'Add a solarize effect to the whole image with threshold 0.5.',
  }),
  intent({
    id: 'adjust-invert',
    terms: ['invert'],
    tool: 'gimpshop.manage_effect',
    effectOp: INVERT_OPERATION,
    direction: null,
    // Pinned-empty template: inversion flips luminance AROUND the midpoint,
    // so the median's direction is a fact about the measured baseline (above
    // or below mid), not about the args — and the closed prediction shape
    // carries a fixed sign, which would be a guess here.
    inspectionGroups: [],
    expectationMetrics: [],
    exampleGoal: 'Apply an invert filter to the whole image.',
  }),
  intent({
    id: 'adjust-sepia',
    terms: ['sepia'],
    tool: 'gimpshop.manage_effect',
    effectOp: SEPIA_OPERATION,
    direction: null,
    // Pinned-empty template: the closed metric vocabulary has no chroma
    // scalar (the named ADR 0026-amendment follow-up), and the per-channel
    // mean directions under the sepia mix depend on the image's channel
    // balance, not on the goal-stated amount.
    inspectionGroups: [],
    expectationMetrics: [],
    exampleGoal: 'Add a sepia effect to the whole image with amount 0.8.',
  }),
  intent({
    id: 'layer-opacity',
    terms: ['opacity', 'transparency', 'translucent'],
    tool: 'gimpshop.set_layer_properties',
    direction: 'goal-derived',
    // Opacity is an exact document-graph property. Whole-composite alpha is
    // not a valid witness: it can stay at zero for a transparent layer or at
    // full coverage over an opaque backdrop. Rely on the checked property
    // command, revision receipt, Undo, and result review instead of guessing.
    inspectionGroups: [],
    expectationMetrics: [],
    exampleGoal: 'Set the active layer opacity to 60%.',
  }),
  intent({
    id: 'layer-visibility-hide',
    terms: ['hide', 'conceal', 'invisible'],
    tool: 'gimpshop.set_layer_properties',
    direction: 'decrease',
    inspectionGroups: [],
    expectationMetrics: [],
    exampleGoal: 'Hide the active layer.',
  }),
  intent({
    id: 'layer-visibility-show',
    terms: ['show', 'reveal', 'unhide'],
    tool: 'gimpshop.set_layer_properties',
    direction: 'increase',
    inspectionGroups: [],
    expectationMetrics: [],
    exampleGoal: 'Show the active layer.',
  }),
  intent({
    id: 'layer-blend-mode',
    terms: ['blend'],
    tool: 'gimpshop.set_layer_properties',
    direction: null,
    inspectionGroups: [],
    expectationMetrics: [],
    exampleGoal: 'Set the active layer blend mode to multiply.',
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
 * Closed negation/constraint markers. A fixed composite treatment has no way
 * to honor a carve-out ("… but do not touch the sky"), so ANY of these words
 * beside a complete trigger set disqualifies the composite match — the old
 * guard covered only negated *trigger* words and let the constraint vanish
 * silently (the IMP47-found defect). "don" and "t" are what "don't"
 * tokenizes to under `goalWords` (letters/digits only), so "don" stands in
 * for the contraction.
 */
export const AGENT_LOCAL_PLANNER_NEGATION_TERMS_V1: readonly string[] = freeze([
  'avoid', 'don', 'dont', 'except', 'never', 'no', 'not', 'without',
]);

function goalHasNegationTermV1(goal: string): boolean {
  const words = new Set(goalWords(goal));
  return AGENT_LOCAL_PLANNER_NEGATION_TERMS_V1.some((term) => words.has(term));
}

/** The unique trigger-complete recipe for a validated goal, negation aside. */
function compositeTriggerMatchV1(goal: unknown): AgentLocalPlannerCompositeRecipeV1 | null {
  if (typeof goal !== 'string' || goal.length === 0 || goal.length > MAX_GOAL_LENGTH || FORBIDDEN_TEXT.test(goal)) {
    return null;
  }
  const words = new Set(goalWords(goal));
  const matches = AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1.filter((recipe) =>
    recipe.triggerTerms.every((term) => words.has(term)));
  // A goal that fits two fixed treatments is not a license to choose one.
  return matches.length === 1 ? matches[0] ?? null : null;
}

/**
 * Conservative composite matcher.  A composite must name every structural
 * part of its closed recipe; close-but-not-complete wording falls through to
 * the existing single-command matcher/refusal rather than guessing a plan.
 * A goal carrying any closed negation marker never matches: the fixed
 * treatment cannot serve a constraint, and planning around one silently is
 * exactly what ADR 0024's partition and ADR 0027's refuse-don't-guess rule
 * exist to prevent (`matchAgentLocalPlannerNegatedCompositeGoalV1` lets the
 * planner see that this is why the match declined).
 */
export function matchAgentLocalPlannerCompositeGoalV1(goal: unknown): AgentLocalPlannerCompositeRecipeV1 | null {
  const recipe = compositeTriggerMatchV1(goal);
  if (!recipe || (typeof goal === 'string' && goalHasNegationTermV1(goal))) return null;
  return recipe;
}

/**
 * The complement of the matcher above: the unique recipe a goal names in full
 * while ALSO carrying a negation constraint the fixed treatment cannot serve
 * ("Make a warm vintage look but do not touch the sky."). Detection only —
 * the planner uses it to refuse the indivisible recipe intact under ADR 0024
 * and ADR 0027, never to run or silently partition it.
 */
export function matchAgentLocalPlannerNegatedCompositeGoalV1(goal: unknown): AgentLocalPlannerCompositeRecipeV1 | null {
  const recipe = compositeTriggerMatchV1(goal);
  if (!recipe || typeof goal !== 'string' || !goalHasNegationTermV1(goal)) return null;
  return recipe;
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
  const visibilityClauses = segmentAgentLocalPlannerGoalClausesV1(goal);
  const supplementDirections = visibilitySupplementDirectionsV1(goal);
  const compoundQualifiedVisibility = visibilityClauses && visibilityClauses.length > 1 &&
    (supplementDirections.hide || supplementDirections.show);
  const scored = AGENT_LOCAL_PLANNER_INTENTS_V1
    .map((candidate) => {
      const termScore = candidate.terms.filter((term) => words.has(term)).length;
      const exactClauseMatch = candidate.id === 'layer-visibility-hide'
        ? matchesQualifiedLayerVisibilityClauseV1(goal, false)
        : candidate.id === 'layer-visibility-show'
          ? matchesQualifiedLayerVisibilityClauseV1(goal, true)
          : false;
      return { candidate, score: Math.max(termScore, exactClauseMatch ? 1 : 0) };
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || (left.candidate.id < right.candidate.id ? -1 : 1));
  // A new alias inside a compound goal cannot take the direct path: synthesis
  // or partition must account for every neighboring clause.
  if (compoundQualifiedVisibility) {
    if (scored.length > 1) return freeze({ kind: 'ambiguous', intentIds: freeze(scored.map((entry) => entry.candidate.id)) });
    return freeze({ kind: 'unmatched' });
  }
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

/**
 * Mirrors the execution policy's goal normalization for word/number reads.
 *
 * Exported (CR2) so the direction-only preset router reads goal text through
 * the SAME normalization the builder below uses. A near-identical private copy
 * there would be a silent divergence waiting to happen: the router's veto has
 * to see exactly the characters the builder saw when it refused.
 */
export function normalizeAgentLocalPlannerGoalTextV1(goal: string): string {
  return goal
    .normalize('NFKC')
    .toLocaleLowerCase('en-US')
    .replace(/_/gu, ' ')
    .replace(/([\p{L}])-([\p{L}])/gu, '$1 $2')
    .trim();
}

const normalizedGoal = normalizeAgentLocalPlannerGoalTextV1;

function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

const NUMBER = '([+\\-−]?\\d+(?:\\.\\d+)?)';

type NumericBindingV1 = readonly [literal: string, position: number, forward: boolean];

/**
 * Scans `label … value` then `value … label` bindings in the builder's
 * precedence order. The numeric-token position prevents both forms from
 * counting the same physical value twice.
 */
function scanNumericBindings(
  goal: string,
  label: string,
  unit: string,
): readonly NumericBindingV1[] {
  const key = escapePattern(label).replace(/\s+/gu, '\\s+');
  const suffix = unit.length > 0 ? `(?:\\s*${unit})?` : '';
  const sources: readonly (readonly [source: string, forward: boolean])[] = [
    [`\\b${key}\\b\\s*(?:(?:is|=|:|to|at|of)\\s*)?${NUMBER}${suffix}(?![\\p{L}\\p{N}])`, true],
    [`${NUMBER}${suffix}\\s*(?:(?:for|of|at)\\s*)?\\b${key}\\b`, false],
  ];
  const bindings: NumericBindingV1[] = [];
  for (const [source, forward] of sources) {
    const expression = new RegExp(source, 'gu');
    let match: RegExpExecArray | null;
    while ((match = expression.exec(goal)) !== null) {
      const numeric = match[1];
      if (!numeric) continue;
      bindings.push([numeric, match.index + match[0].indexOf(numeric), forward]);
    }
  }
  return bindings;
}

/** Reads the first `label … value` (or `value … label`) binding; null when absent. */
function readNumericBinding(goal: string, label: string, unit: string): number | null {
  const literal = scanNumericBindings(goal, label, unit)[0]?.[0];
  if (!literal) return null;
  const parsed = Number(literal.replace('−', '-'));
  return Number.isFinite(parsed) ? parsed : null;
}

const ACTIVE_LAYER_TARGET = '(?:the\\s+)?(?:active|selected|current)(?:\\s+(?:top|bottom))?\\s+(?:layer|group)';

function layerVisibilityPatternSourceV1(visible: boolean): string {
  return visible
    ? `(?:\\b(?:show|reveal)\\b\\s+${ACTIVE_LAYER_TARGET}|\\b(?:make|set|turn)\\b\\s+${ACTIVE_LAYER_TARGET}\\s+(?:to\\s+)?(?:visible|on)\\b)`
    : `(?:\\b(?:hide|conceal)\\b\\s+${ACTIVE_LAYER_TARGET}|\\b(?:make|set|turn)\\b\\s+${ACTIVE_LAYER_TARGET}\\s+(?:to\\s+)?(?:hidden|invisible|off)\\b)`;
}

function visibilitySupplementDirectionsV1(goal: string): Readonly<{ hide: boolean; show: boolean }> {
  const clauses = segmentAgentLocalPlannerGoalClausesV1(goal);
  if (!clauses || goal.includes('?') || goalHasNegationTermV1(goal)) return freeze({ hide: false, show: false });
  const needs = (clause: string, visible: boolean, legacyTerms: readonly string[]): boolean => {
    const normalized = normalizeAgentLocalPlannerGoalTextV1(clause);
    const pattern = new RegExp(`^\\s*(?:please\\s+)?${layerVisibilityPatternSourceV1(visible)}(?:\\s+please)?\\s*$`, 'u');
    return pattern.test(normalized) && !legacyTerms.some((term) => goalWords(clause).includes(term));
  };
  return freeze({
    hide: clauses.some((clause) => needs(clause, false, ['hide', 'conceal', 'invisible'])),
    show: clauses.some((clause) => needs(clause, true, ['show', 'reveal', 'unhide'])),
  });
}

function matchesQualifiedLayerVisibilityClauseV1(goal: string, visible: boolean): boolean {
  if (goal.includes('?') || goalHasNegationTermV1(goal)) return false;
  const clauses = segmentAgentLocalPlannerGoalClausesV1(goal);
  if (!clauses) return false;
  const pattern = new RegExp(`^\\s*(?:please\\s+)?${layerVisibilityPatternSourceV1(visible)}(?:\\s+please)?\\s*$`, 'u');
  return clauses.some((clause) =>
    !goalHasNegationTermV1(clause) && pattern.test(normalizeAgentLocalPlannerGoalTextV1(clause)));
}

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

/**
 * Registry effect ops whose zero `amount` is the identity transform. Their
 * builder refuses `no-op` at amount 0 instead of proposing a change that
 * changes nothing. Deliberately NOT solarize (threshold 0 still inverts every
 * pixel above black), posterize (levels start at 1, and 1 is a hard quantize),
 * or invert (parameterless, always a change).
 */
const AMOUNT_IDENTITY_EFFECT_OPS: readonly AgentEffectOpV1[] = freeze([
  VIGNETTE_OPERATION,
  CLARITY_OPERATION,
  SEPIA_OPERATION,
]);

/**
 * Builds a document-target `manage_effect` add. Mirrors the execution
 * policy's own proof rule for unplanned effect adds: EVERY registry parameter
 * of the op must be stated and numerically bound in the goal text — a partial
 * parameter list would parse but be rejected as `effect_goal_unproven`, so
 * refusing `incomplete-command` here is the same rule, stated earlier and
 * with a friendlier refusal.
 */
function buildEffectAdd(op: AgentEffectOpV1, goal: string): AgentLocalPlannerBuildV1 {
  const params: Record<string, number> = Object.create(null);
  // Vignette placement is never read from goal text: omitted, it keeps the
  // centred default, which is the one placement the policy admits unstated.
  for (const spec of agentEffectAddStatedParamsV1(op)) {
    // The intent table only admits fully numeric ops; a non-numeric spec here
    // means the registry changed under us, and the honest answer is refusal.
    if (spec.kind !== 'slider' && spec.kind !== 'angle') return buildFailure('incomplete-command');
    const value = readNumericBinding(goal, spacedParamName(spec.name), '');
    if (value === null || value < spec.min || value > spec.max) return buildFailure('incomplete-command');
    params[spec.name] = value;
  }
  if (AMOUNT_IDENTITY_EFFECT_OPS.includes(op) && params.amount === 0) return buildFailure('no-op');
  const predictions: { metric: AgentOutcomeMetricV1; sign: 1 | -1 }[] = [];
  // Clarity is signed local contrast: the goal-stated amount's sign predicts
  // the direction of adjacent-RGB edge deltas (portrait-warm-soft precedent).
  // Every other effect intent's template is pinned empty at the intent table.
  if (op === CLARITY_OPERATION && typeof params.amount === 'number' && params.amount !== 0) {
    predictions.push({ metric: 'edge-sharpness-adjacent-rgb-delta', sign: params.amount > 0 ? 1 : -1 });
  }
  return freeze({
    ok: true,
    tool: 'gimpshop.manage_effect',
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
    predictions: freeze([]),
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
  const pattern = new RegExp(layerVisibilityPatternSourceV1(visible), 'u');
  if (!pattern.test(goal)) return buildFailure('incomplete-command');
  if (context.activeLayer.visible === visible) return buildFailure('no-op');
  return freeze({
    ok: true,
    tool: 'gimpshop.set_layer_properties',
    args: freeze(Object.assign(Object.create(null), { layer: context.activeLayerHandle, visible })),
    predictions: freeze([]),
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
  if (matchedIntent.tool === 'gimpshop.manage_effect') {
    if (!matchedIntent.effectOp) return buildFailure('incomplete-command');
    return buildEffectAdd(matchedIntent.effectOp, normalized);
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

/**
 * One clause the planner can serve: the trimmed operator-authored substring
 * plus the exactly-one intent it matched. Shared by ADR 0027 synthesis (all
 * clauses supported) and the ADR 0024 amendment's partition (some are not).
 */
export type AgentLocalPlannerSupportedClauseV1 = Readonly<{ text: string; intent: AgentLocalPlannerIntentV1 }>;

export type AgentLocalPlannerMatchedCompoundV1 =
  | Readonly<{ kind: 'not-compound' }>
  | Readonly<{ kind: 'route-existing-plan'; clauses: readonly AgentLocalPlannerSupportedClauseV1[] }>
  | Readonly<{
      kind: 'route-existing-partition';
      clauses: readonly AgentLocalPlannerSupportedClauseV1[];
      unserved: readonly AgentLocalPlannerUnservedClauseV1[];
    }>
  | Readonly<{ kind: 'terminal-refusal' }>;

const NOT_COMPOUND = freeze({ kind: 'not-compound' } as const);
const TERMINAL_REFUSAL = freeze({ kind: 'terminal-refusal' } as const);




/** The settings goal text may bind: an effect add never reads vignette placement from words. */
function goalParamSpecsV1(intent: AgentLocalPlannerIntentV1): ReturnType<typeof agentEffectAddStatedParamsV1> {
  if (intent.adjustmentOp) return getOpDefinition(intent.adjustmentOp).params;
  return intent.effectOp ? agentEffectAddStatedParamsV1(intent.effectOp) : [];
}

function numericParameterNamesV1(
  text: string,
  intent: AgentLocalPlannerIntentV1,
  exactWholeFragment = false,
): readonly string[] {
  const operation = intent.adjustmentOp ?? intent.effectOp;
  if (!operation) return [];
  const normalized = normalizeAgentLocalPlannerGoalTextV1(text);
  const names: string[] = [];
  for (const spec of goalParamSpecsV1(intent)) {
    if (spec.kind !== 'slider' && spec.kind !== 'angle') continue;
    const label = spacedParamName(spec.name);
    const unit = spec.name === 'exposure' ? '(?:stops?)' : '';
    const value = readNumericBinding(normalized, label, unit);
    if (value === null || value < spec.min || value > spec.max) continue;
    if (exactWholeFragment) {
      const pattern = escapePattern(label).replace(/\s+/gu, '\\s+');
      const suffix = spec.name === 'exposure' ? '(?:\\s*(?:stops?))?' : '';
      const forward = new RegExp(`^(?:with\\s+)?${pattern}\\s*(?:(?:is|=|:|to|at|of)\\s*)?${NUMBER}${suffix}\\s*[.!]?$`, 'u');
      const backward = new RegExp(`^${NUMBER}${suffix}\\s*(?:(?:for|of|at)\\s*)?${pattern}\\s*[.!]?$`, 'u');
      if (!forward.test(normalized) && !backward.test(normalized)) continue;
    }
    names.push(spec.name);
  }
  return names;
}

function hasRepeatedNumericBindingV1(
  text: string,
  intent: AgentLocalPlannerIntentV1,
): boolean {
  const operation = intent.adjustmentOp ?? intent.effectOp;
  if (!operation) return false;
  const normalized = normalizeAgentLocalPlannerGoalTextV1(text);
  const fields = goalParamSpecsV1(intent)
    .filter((spec) => spec.kind === 'slider' || spec.kind === 'angle')
    .map((spec) =>
      scanNumericBindings(
        normalized,
        spacedParamName(spec.name),
        spec.name === 'exposure' ? '(?:stops?)' : '',
      ));
  // A number followed by the next field label is its previous field's forward
  // binding, not a second backward binding for the next field.
  const forwardPositions = new Set(fields.flatMap((bindings) =>
    bindings.filter(([, , forward]) => forward).map(([, position]) => position),
  ));
  return fields.some((bindings) => bindings.filter(([, position, forward]) =>
    forward || !forwardPositions.has(position)).length > 1);
}

function hasCompleteCommandV1(
  text: string,
  intent: AgentLocalPlannerIntentV1,
): boolean {
  const operation = intent.adjustmentOp ?? intent.effectOp;
  if (!operation) return false;
  const specs = goalParamSpecsV1(intent);
  const bound = numericParameterNamesV1(text, intent).length;
  // Adjustment builders accept one bound numeric parameter; effect builders
  // require every registry parameter before policy can admit them. A
  // zero-parameter effect is complete only as an explicit imperative.
  return intent.adjustmentOp
    ? bound > 0
    : specs.length > 0
      ? bound === specs.length
      : hasDirectCommandClause(
          normalizeAgentLocalPlannerGoalTextV1(text),
          ['add', 'apply', 'use'],
        );
}

function isCompleteImperativeDocumentFragmentV1(fragment: string, requireUniqueMatch: boolean): boolean {
  const normalized = normalizeAgentLocalPlannerGoalTextV1(fragment);
  if (!hasDirectCommandClause(normalized, ['add', 'apply', 'use'])) return false;
  const match = matchAgentLocalPlannerGoalV1(normalized);
  if (match.kind !== 'matched' || (requireUniqueMatch && match.ranking.length !== 1)
    || (match.intent.tool !== 'gimpshop.add_adjustment' && match.intent.tool !== 'gimpshop.manage_effect')) return false;
  const build = buildAgentLocalPlannerProposalV1(match.intent, normalized, { activeLayer: null, activeLayerHandle: null });
  return build.ok && build.args.target === 'document';
}

function hasMultipleCompleteImperativeDocumentFragmentsV1(
  fragments: readonly string[],
  requireUniqueMatch: boolean,
): boolean {
  let complete = 0;
  for (const fragment of fragments) {
    if (!isCompleteImperativeDocumentFragmentV1(fragment, requireUniqueMatch)) continue;
    complete += 1;
    if (complete > 1) return true;
  }
  return false;
}

/**
 * Refuses independently complete document edits joined by `plus`. Raw clauses
 * preserve unsafe-route boundaries; normalized whole-goal operands retain
 * numeric continuations and require a unique intent before they count.
 */
export function hasUnsegmentedCompleteImperativeFragmentsV1(goal: unknown): boolean {
  const raw = segmentAgentLocalPlannerGoalClausesV1(goal);
  if (!raw || typeof goal !== 'string') return false;
  for (const clause of raw) {
    const fragments = normalizeAgentLocalPlannerGoalTextV1(clause)
      .split(/(?<![\p{L}\p{N}])plus(?![\p{L}\p{N}])/giu)
      .map((fragment) => fragment.trim())
      .filter((fragment) => goalWords(fragment).length > 0);
    if (fragments.length > 1 && hasMultipleCompleteImperativeDocumentFragmentsV1(fragments, false)) return true;
  }
  const operands = normalizeAgentLocalPlannerGoalTextV1(goal)
    .split(/(?<![\p{L}\p{N}])plus(?![\p{L}\p{N}])/giu)
    .map((fragment) => fragment.trim())
    .filter((fragment) => goalWords(fragment).length > 0);
  return operands.length > 1 && hasMultipleCompleteImperativeDocumentFragmentsV1(operands, true);
}

/** Classifies closed segmented compounds before direct planning. */
export function classifyAgentLocalPlannerMatchedCompoundV1(goal: unknown): AgentLocalPlannerMatchedCompoundV1 {
  if (hasUnsegmentedCompleteImperativeFragmentsV1(goal)) return TERMINAL_REFUSAL;
  const raw = segmentAgentLocalPlannerGoalClausesV1(goal);
  if (!raw || typeof goal !== 'string') return NOT_COMPOUND;
  if (raw.length > AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1) return TERMINAL_REFUSAL;
  for (const text of raw) {
    const match = matchAgentLocalPlannerGoalV1(text);
    if (match.kind === 'matched' && hasRepeatedNumericBindingV1(text, match.intent)) {
      return TERMINAL_REFUSAL;
    }
  }
  if (raw.length < 2) return NOT_COMPOUND;
  const normalized = normalizeAgentLocalPlannerGoalTextV1(goal);
  if (normalized.includes('?') || compoundGoalHasInterrogativeModalV1(normalized)
    || compoundGoalHasMetaInstructionV1(normalized) || compoundGoalHasDisallowedNegativeV1(normalized)) {
    return TERMINAL_REFUSAL;
  }
  const clauses = raw.filter((text) => normalizeAgentLocalPlannerGoalTextV1(text) !== 'please');
  if (clauses.length < 2) return NOT_COMPOUND;
  const whole = matchAgentLocalPlannerGoalV1(goal);
  const wholeIntent = whole.kind === 'matched' ? whole.intent : null;
  const supported: AgentLocalPlannerSupportedClauseV1[] = [];
  const unserved: AgentLocalPlannerUnservedClauseV1[] = [];
  const boundNames = new Set<string>();
  let hasWholeSupport = false;
  let hasParameterResidue = false;
  for (const text of clauses) {
    const match = matchAgentLocalPlannerGoalV1(text);
    const residue = hasWholeSupport && wholeIntent
      ? numericParameterNamesV1(text, wholeIntent, true).find((name) => !boundNames.has(name))
      : undefined;
    if (residue) {
      hasParameterResidue = true;
      boundNames.add(residue);
      continue;
    }
    if (match.kind === 'matched') {
      supported.push(freeze({ text, intent: match.intent }));
      if (wholeIntent && match.intent.id === wholeIntent.id) {
        hasWholeSupport = true;
        for (const name of numericParameterNamesV1(text, wholeIntent)) boundNames.add(name);
      }
      continue;
    }
    if (match.kind === 'unsafe-shape') {
      unserved.push(freeze({ text, reason: `unsafe-term:${match.matchedTerms[0]!}` as const }));
    } else if (match.kind === 'ambiguous' || match.kind === 'unmatched') {
      unserved.push(freeze({ text, reason: match.kind }));
    }
  }
  if (supported.length === 0) return wholeIntent ? TERMINAL_REFUSAL : NOT_COMPOUND;
  const ids = supported.map((entry) => entry.intent.id);
  const duplicate = new Set(ids).size !== ids.length;
  const repeatedCompleteIntent = supported.some(
    (entry, index) =>
      hasCompleteCommandV1(entry.text, entry.intent) &&
      supported.slice(index + 1).some(
        (later) =>
          later.intent.id === entry.intent.id &&
          hasCompleteCommandV1(later.text, later.intent),
      ),
  );
  // A direct builder retains a single binding. Two complete commands for the
  // same operation must refuse instead of silently discarding the later one.
  if (repeatedCompleteIntent) return TERMINAL_REFUSAL;
  const allSupportedMatchWhole = wholeIntent !== null && supported.every((entry) => entry.intent.id === wholeIntent.id);
  if (allSupportedMatchWhole && unserved.length === 0 && (!hasParameterResidue || supported.length === 1)) return NOT_COMPOUND;
  if (duplicate || (hasParameterResidue && (supported.length > 1 || unserved.length > 0))) {
    return TERMINAL_REFUSAL;
  }
  const visibilityConflict = ids.includes('layer-visibility-hide') && ids.includes('layer-visibility-show');
  if (visibilityConflict) return TERMINAL_REFUSAL;
  if (unserved.length > 0) {
    const rowCount = supported.length + (supported.some((entry) => entry.intent.inspectionGroups.length > 0) ? 1 : 0);
    return rowCount >= 2 && supported.length <= AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1
      ? freeze({ kind: 'route-existing-partition', clauses: freeze(supported), unserved: freeze(unserved) })
      : TERMINAL_REFUSAL;
  }
  return supported.length > 1
    ? freeze({ kind: 'route-existing-plan', clauses: freeze(supported) })
    : NOT_COMPOUND;
}

export type AgentLocalPlannerSynthesisV1 =
  | Readonly<{
      kind: 'synthesized';
      /** Ordered exactly as stated in the goal; duplicates are permitted. */
      clauses: readonly AgentLocalPlannerSupportedClauseV1[];
    }>
  | Readonly<{ kind: 'clause-ambiguous'; clauseText: string; intentIds: readonly AgentLocalPlannerIntentIdV1[] }>
  | Readonly<{ kind: 'too-many-clauses'; clauseCount: number }>
  | Readonly<{ kind: 'clause-unmatched'; clauseText: string }>
  | Readonly<{ kind: 'not-applicable' }>;

/**
 * ADR 0027 plan synthesis: segment the goal, then require every clause to
 * match EXACTLY ONE intent at a unique top score via the unchanged
 * `matchAgentLocalPlannerGoalV1`. A clause that is ambiguous or unmatched
 * fails the WHOLE synthesis — a synthesized plan never silently drops a
 * clause. Mixed goals are instead served by the ADR 0024 amendment's
 * `partitionAgentLocalPlannerGoalClausesV1` below, which the planner tries
 * AFTER synthesis fails and which carries the unserved clauses as an explicit
 * operator-visible remainder rather than dropping them.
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
  const matched: AgentLocalPlannerSupportedClauseV1[] = [];
  for (const text of clauses) {
    const match = matchAgentLocalPlannerGoalV1(text);
    if (match.kind === 'ambiguous') {
      return freeze({ kind: 'clause-ambiguous', clauseText: text, intentIds: match.intentIds });
    }
    // `unmatched` fails the synthesis. `unsafe-shape` is defensively treated
    // the same way: an unsafe clause never synthesizes — the planner routes
    // unsafe-containing goals through the ADR 0024 amendment's partition
    // instead, which lists the clause as unserved rather than planning it.
    if (match.kind !== 'matched') return freeze({ kind: 'clause-unmatched', clauseText: text });
    const conflictsVisibility = matched.some((entry) =>
      (entry.intent.id === 'layer-visibility-hide' && match.intent.id === 'layer-visibility-show') ||
      (entry.intent.id === 'layer-visibility-show' && match.intent.id === 'layer-visibility-hide'));
    if (conflictsVisibility) {
      return freeze({
        kind: 'clause-ambiguous',
        clauseText: text,
        intentIds: freeze(['layer-visibility-hide', 'layer-visibility-show']),
      });
    }
    matched.push(freeze({ text, intent: match.intent }));
  }
  return freeze({ kind: 'synthesized', clauses: freeze(matched) });
}

/* ------------------------------------------------------------------ *
 * ADR 0024 amendment: partition, not veto
 * ------------------------------------------------------------------ */

/**
 * Per-clause reason a partitioned goal's clause went unserved. A CLOSED
 * vocabulary in the existing closed-table idiom: `unmatched` and `ambiguous`
 * are literal; `unsafe-term:<term>`'s suffix is always drawn from the closed
 * `AGENT_LOCAL_PLANNER_UNSAFE_TERMS_V1` table (pinned by test), so the whole
 * reason space is finite and enumerable. Never model text.
 */
export type AgentLocalPlannerUnservedClauseReasonV1 =
  | 'unmatched'
  | 'ambiguous'
  | `unsafe-term:${string}`;

/**
 * One unserved clause of a partitioned goal: the trimmed OPERATOR-AUTHORED
 * substring exactly as typed (never normalized, never model text) plus the
 * closed reason code. Display-only: an unserved clause never becomes a step,
 * an argument, or any other executable thing.
 */
export type AgentLocalPlannerUnservedClauseV1 = Readonly<{
  text: string;
  reason: AgentLocalPlannerUnservedClauseReasonV1;
}>;

export type AgentLocalPlannerPartitionV1 =
  | Readonly<{
      kind: 'partitioned';
      /** Clauses the closed lexicon serves, ordered exactly as stated. */
      supported: readonly AgentLocalPlannerSupportedClauseV1[];
      /** Clauses handed back to the operator, ordered exactly as stated. */
      unserved: readonly AgentLocalPlannerUnservedClauseV1[];
    }>
  | Readonly<{ kind: 'not-applicable' }>;

/**
 * ADR 0024 amendment ("the honest ceiling is a partition, not a veto"):
 * segment the goal under ADR 0027's unchanged closed grammar, then classify
 * every clause independently with the unchanged single-intent matcher —
 * supported (exactly one intent at a unique top score), or unserved with a
 * closed reason (`unsafe-term:<term>` / `unmatched` / `ambiguous`).
 *
 * Partition applies ONLY to genuinely mixed goals: it returns `partitioned`
 * when at least one clause is supported AND at least one is not. Everything
 * else is `not-applicable`, so
 *
 * - a single-clause goal keeps today's behavior byte-identical (one clause
 *   can never be both supported and unserved);
 * - a fully-supported multi-clause goal stays on the ADR 0027 synthesis path
 *   (which the planner tries first) untouched;
 * - a zero-supported goal keeps today's whole-goal refusals unchanged.
 *
 * An unsafe clause can NEVER become a step: only `matched` clauses enter
 * `supported`, and the per-clause matcher's precedence puts `unsafe-shape`
 * ahead of `matched`, so a clause containing an unsafe term is structurally
 * excluded from the supported list. Partition grants nothing: the supported
 * clauses flow through the same plan-proposal offer, human plan decision,
 * drift matcher, and byte-unchanged execution policy as ADR 0027 synthesis.
 */
export function partitionAgentLocalPlannerGoalClausesV1(goal: unknown): AgentLocalPlannerPartitionV1 {
  const clauses = segmentAgentLocalPlannerGoalClausesV1(goal);
  if (!clauses || clauses.length < 2) return freeze({ kind: 'not-applicable' });
  const supported: AgentLocalPlannerSupportedClauseV1[] = [];
  const unserved: AgentLocalPlannerUnservedClauseV1[] = [];
  for (const text of clauses) {
    const match = matchAgentLocalPlannerGoalV1(text);
    if (match.kind === 'matched') {
      supported.push(freeze({ text, intent: match.intent }));
    } else if (match.kind === 'unsafe-shape') {
      // `matchedTerms` is non-empty by construction for `unsafe-shape`; the
      // first entry is the closed table's first matching term.
      unserved.push(freeze({ text, reason: `unsafe-term:${match.matchedTerms[0]!}` as const }));
    } else {
      unserved.push(freeze({ text, reason: match.kind }));
    }
  }
  const hasVisibilityConflict = supported.some((entry) => entry.intent.id === 'layer-visibility-hide') &&
    supported.some((entry) => entry.intent.id === 'layer-visibility-show');
  if (supported.length === 0 || unserved.length === 0 || hasVisibilityConflict) return freeze({ kind: 'not-applicable' });
  return freeze({ kind: 'partitioned', supported: freeze(supported), unserved: freeze(unserved) });
}
