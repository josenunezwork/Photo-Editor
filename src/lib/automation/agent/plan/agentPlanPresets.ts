/**
 * ADR 0034: the closed shipped-preset table for qualitative provider goals.
 *
 * This module is DATA plus one pure resolver. It performs no I/O, reads no
 * DOM, executes nothing, and holds no authority of its own: a preset id is a
 * *reference to system-shipped constants*, in the same trust class as the
 * `gimpshop.apply_portable_look` catalog and the local planner's composite
 * recipe literals — audited, versioned, operator-visible values that this
 * repository ships and pins by test. A provider-proposed plan step may name a
 * preset id; the harness resolves it against this table only, the plan card
 * renders the CONCRETE values before approval, and execution flows solely
 * through the unchanged ADR 0021 `approvedPlanStep` channel afterwards.
 *
 * Value provenance (pinned by `agentPlanPresets.test.ts`): every parameter
 * value below is derived from the local planner's lexicon —
 *
 * - composite-recipe fixed literals where a recipe ships the value
 *   (`AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1`: warm-vintage,
 *   punchy-contrast, black-white-toned, portrait-warm-soft), so the provider
 *   seat and the keyless seat speak byte-identical numbers;
 * - the intent table's pinned canonical example values otherwise (each
 *   intent's `exampleGoal` is already test-pinned to build and execute);
 * - sign-mirrored variants only where the lexicon's own `goal-derived`
 *   direction serves both signs (cool is warm's mirror, darken is brighten's).
 *
 * Every preset's params must pass the SAME closed parser the equivalent
 * direct tool call would face (`parseAgentAddAdjustmentV1`,
 * `parseAgentManageEffectV1`, `parseAgentSetLayerPropertiesV1`); the pinned
 * test makes a preset that could not execute legally impossible to ship.
 */

import type { AgentAdjustmentOpV1 } from '@/lib/automation/agent/agentAdjustment';
import { AGENT_EFFECT_OPS_V1, type AgentEffectOpV1 } from '@/lib/automation/agent/agentEffect';
import type { AgentLocalPlannerExpectationPredictionV1 } from '@/lib/automation/agent/local/agentLocalPlannerLexicon';

const freeze = <T,>(value: T): T => Object.freeze(value);

/**
 * The closed id grammar (ADR 0034). Also the pattern the provider-facing
 * `propose_plan` step schema declares for its optional `presetId` key, so the
 * two can never disagree about what an id may look like.
 */
export const AGENT_PLAN_PRESET_ID_PATTERN_V1 = /^[a-z][a-z0-9-]{1,40}$/;

export type AgentPlanPresetIdV1 =
  | 'warm-subtle'
  | 'warm-strong'
  | 'cool-subtle'
  | 'brighten-subtle'
  | 'darken-subtle'
  | 'contrast-subtle'
  | 'contrast-punchy'
  | 'saturate-subtle'
  | 'desaturate-subtle'
  | 'exposure-brighten'
  | 'exposure-darken'
  | 'sharpen-crisp'
  | 'soften-subtle'
  | 'clarity-boost'
  | 'vignette-subtle'
  | 'sepia-classic'
  | 'posterize-classic'
  | 'solarize-classic'
  | 'invert-colors'
  | 'layer-fade-subtle'
  | 'layer-hide'
  | 'layer-show'
  | 'layer-blend-multiply';

/** The three closed tools a preset may parametrize; a strict subset of the plan-eligible set. */
export type AgentPlanPresetToolV1 =
  | 'gimpshop.add_adjustment'
  | 'gimpshop.manage_effect'
  | 'gimpshop.set_layer_properties';

export interface AgentPlanPresetV1 {
  readonly id: AgentPlanPresetIdV1;
  /** Operator-facing local copy for the plan card row. Never model text. */
  readonly label: string;
  readonly tool: AgentPlanPresetToolV1;
  readonly targetKind: 'document' | 'active-layer';
  /**
   * The closed operation for tools with an operation vocabulary
   * (`AGENT_PLAN_STEP_OPERATIONS_V1`); absent for
   * `gimpshop.set_layer_properties`, whose vocabulary is empty. Membership is
   * asserted at module init below and pinned by test.
   */
  readonly operation?: AgentAdjustmentOpV1 | AgentEffectOpV1;
  /**
   * The system-shipped constant parameters. For the two `add`-shaped tools
   * these are the registry op's params record; for
   * `gimpshop.set_layer_properties` they are the property record WITHOUT the
   * `layer` handle (the handle is run-time observation state, never a shipped
   * constant — the act names the observed active layer at act time).
   */
  readonly params: Readonly<Record<string, number | boolean | string>>;
  /**
   * The preset's CLOSED expectation template, in the lexicon's `{metric,
   * sign}` prediction shape: only directions the fixed params honestly
   * justify, with the same physics arguments the lexicon records. An empty
   * template is the honest answer where no closed metric measures the outcome
   * (the chroma-metric gap) or where the direction depends on the image or on
   * current layer state rather than on the shipped values.
   */
  readonly expectationTemplate: readonly AgentLocalPlannerExpectationPredictionV1[];
}

/**
 * Registry-derived effect ops are asserted present at module init, exactly
 * like the lexicon's own `requiredOperation` guard: if the registry changes
 * under us the module throws at import (caught by every test run) instead of
 * shipping a preset that resolves to a nonexistent op.
 */
function requiredEffectOp(expected: AgentEffectOpV1): AgentEffectOpV1 {
  const found = AGENT_EFFECT_OPS_V1.find((value) => value === expected);
  if (found === undefined) throw new Error(`Missing closed effect op for plan preset: ${expected}`);
  return found;
}

const VIGNETTE_OP = requiredEffectOp('vignette');
const CLARITY_OP = requiredEffectOp('clarity');
const POSTERIZE_OP = requiredEffectOp('posterize');
const SOLARIZE_OP = requiredEffectOp('solarize');
const INVERT_OP = requiredEffectOp('invert-perceptual');
const SEPIA_OP = requiredEffectOp('sepia');

function preset(value: AgentPlanPresetV1): AgentPlanPresetV1 {
  return freeze({
    ...value,
    params: freeze(Object.assign(Object.create(null), value.params) as Record<string, number | boolean | string>),
    expectationTemplate: freeze(value.expectationTemplate.map((prediction) => freeze({ ...prediction }))),
  });
}

/**
 * The closed table. Coverage (pinned by test): every one of the 15 lexicon
 * intents has at least one preset speaking its value vocabulary, with
 * strength variants where the lexicon ships two magnitudes.
 */
export const AGENT_PLAN_PRESETS_V1: Readonly<Record<AgentPlanPresetIdV1, AgentPlanPresetV1>> = freeze({
  'warm-subtle': preset({
    id: 'warm-subtle',
    label: 'Warm slightly',
    tool: 'gimpshop.add_adjustment',
    targetKind: 'document',
    operation: 'color-temperature',
    // portrait-warm-soft recipe literals: temperature 0.18, tint 0.04.
    params: { temperature: 0.18, tint: 0.04 },
    // Positive temperature shifts the white point toward red and away from
    // blue on every non-degenerate image — signs only, never magnitude.
    expectationTemplate: [
      { metric: 'channel-mean-red', sign: 1 },
      { metric: 'channel-mean-blue', sign: -1 },
    ],
  }),
  'warm-strong': preset({
    id: 'warm-strong',
    label: 'Warm noticeably',
    tool: 'gimpshop.add_adjustment',
    targetKind: 'document',
    operation: 'color-temperature',
    // warm-vintage recipe literals: temperature 0.25, tint 0.05.
    params: { temperature: 0.25, tint: 0.05 },
    expectationTemplate: [
      { metric: 'channel-mean-red', sign: 1 },
      { metric: 'channel-mean-blue', sign: -1 },
    ],
  }),
  'cool-subtle': preset({
    id: 'cool-subtle',
    label: 'Cool slightly',
    tool: 'gimpshop.add_adjustment',
    targetKind: 'document',
    operation: 'color-temperature',
    // Sign mirror of warm-subtle: the lexicon's color-temperature intent is
    // `goal-derived` and serves "cool"/"cooler" with the same magnitude
    // vocabulary in the negative direction.
    params: { temperature: -0.18, tint: -0.04 },
    expectationTemplate: [
      { metric: 'channel-mean-red', sign: -1 },
      { metric: 'channel-mean-blue', sign: 1 },
    ],
  }),
  'brighten-subtle': preset({
    id: 'brighten-subtle',
    label: 'Brighten slightly',
    tool: 'gimpshop.add_adjustment',
    targetKind: 'document',
    operation: 'brightness-contrast',
    // The intent table's pinned canonical values: brightness 0.2, contrast 0.1.
    params: { brightness: 0.2, contrast: 0.1 },
    expectationTemplate: [
      { metric: 'luminance-p50', sign: 1 },
      { metric: 'contrast-p01-to-p99', sign: 1 },
    ],
  }),
  'darken-subtle': preset({
    id: 'darken-subtle',
    label: 'Darken slightly',
    tool: 'gimpshop.add_adjustment',
    targetKind: 'document',
    operation: 'brightness-contrast',
    // Sign mirror of brighten-subtle's brightness term (goal-derived intent).
    params: { brightness: -0.2 },
    expectationTemplate: [{ metric: 'luminance-p50', sign: -1 }],
  }),
  'contrast-subtle': preset({
    id: 'contrast-subtle',
    label: 'Add gentle contrast',
    tool: 'gimpshop.add_adjustment',
    targetKind: 'document',
    operation: 'brightness-contrast',
    // black-white-toned recipe literal: contrast 0.18.
    params: { contrast: 0.18 },
    expectationTemplate: [{ metric: 'contrast-p01-to-p99', sign: 1 }],
  }),
  'contrast-punchy': preset({
    id: 'contrast-punchy',
    label: 'Add punchy contrast',
    tool: 'gimpshop.add_adjustment',
    targetKind: 'document',
    operation: 'brightness-contrast',
    // punchy-contrast recipe literal: contrast 0.22.
    params: { contrast: 0.22 },
    expectationTemplate: [{ metric: 'contrast-p01-to-p99', sign: 1 }],
  }),
  'saturate-subtle': preset({
    id: 'saturate-subtle',
    label: 'Boost color vibrance',
    tool: 'gimpshop.add_adjustment',
    targetKind: 'document',
    operation: 'vibrance',
    // punchy-contrast recipe literals: vibrance 0.25, saturation 0.08.
    params: { vibrance: 0.25, saturation: 0.08 },
    // The closed metric vocabulary has no chroma scalar (the named ADR 0026
    // amendment follow-up), so an empty template is the honest answer.
    expectationTemplate: [],
  }),
  'desaturate-subtle': preset({
    id: 'desaturate-subtle',
    label: 'Mute color vibrance',
    tool: 'gimpshop.add_adjustment',
    targetKind: 'document',
    operation: 'vibrance',
    // Sign mirror of saturate-subtle (goal-derived intent serves "desaturate").
    params: { vibrance: -0.25, saturation: -0.08 },
    expectationTemplate: [],
  }),
  'exposure-brighten': preset({
    id: 'exposure-brighten',
    label: 'Raise exposure half a stop',
    tool: 'gimpshop.add_adjustment',
    targetKind: 'document',
    operation: 'exposure',
    // The intent table's pinned canonical value: exposure 0.5 stops.
    params: { exposure: 0.5 },
    expectationTemplate: [{ metric: 'luminance-p50', sign: 1 }],
  }),
  'exposure-darken': preset({
    id: 'exposure-darken',
    label: 'Lower exposure half a stop',
    tool: 'gimpshop.add_adjustment',
    targetKind: 'document',
    operation: 'exposure',
    // Sign mirror of exposure-brighten (goal-derived intent).
    params: { exposure: -0.5 },
    expectationTemplate: [{ metric: 'luminance-p50', sign: -1 }],
  }),
  'sharpen-crisp': preset({
    id: 'sharpen-crisp',
    label: 'Sharpen details',
    tool: 'gimpshop.add_adjustment',
    targetKind: 'document',
    operation: 'sharpen',
    // punchy-contrast recipe literals: stdDev 0.9, scale 0.8, threshold 0.
    params: { stdDev: 0.9, scale: 0.8, threshold: 0 },
    // scale > 0 at threshold 0 amplifies every edge, so adjacent-RGB deltas
    // rise — the same sign the lexicon's sharpen paths predict.
    expectationTemplate: [{ metric: 'edge-sharpness-adjacent-rgb-delta', sign: 1 }],
  }),
  'soften-subtle': preset({
    id: 'soften-subtle',
    label: 'Soften details',
    tool: 'gimpshop.manage_effect',
    targetKind: 'document',
    operation: CLARITY_OP,
    // portrait-warm-soft recipe literals: amount −0.18, radius 42. Negative
    // clarity is reduced local contrast, so edge deltas fall.
    params: { amount: -0.18, radius: 42 },
    expectationTemplate: [{ metric: 'edge-sharpness-adjacent-rgb-delta', sign: -1 }],
  }),
  'clarity-boost': preset({
    id: 'clarity-boost',
    label: 'Boost clarity',
    tool: 'gimpshop.manage_effect',
    targetKind: 'document',
    operation: CLARITY_OP,
    // The intent table's pinned canonical values: amount 0.3, radius 40.
    params: { amount: 0.3, radius: 40 },
    expectationTemplate: [{ metric: 'edge-sharpness-adjacent-rgb-delta', sign: 1 }],
  }),
  'vignette-subtle': preset({
    id: 'vignette-subtle',
    label: 'Add a soft dark vignette',
    tool: 'gimpshop.manage_effect',
    targetKind: 'document',
    operation: VIGNETTE_OP,
    // warm-vintage recipe literals: amount −0.3, feather 0.6. The recipe's
    // wide-feather coverage argument carries over: these FIXED args darken
    // enough of the frame to pull the median down whenever it has room.
    params: { amount: -0.3, feather: 0.6 },
    expectationTemplate: [{ metric: 'luminance-p50', sign: -1 }],
  }),
  'sepia-classic': preset({
    id: 'sepia-classic',
    label: 'Apply a sepia tone',
    tool: 'gimpshop.manage_effect',
    targetKind: 'document',
    operation: SEPIA_OP,
    // The intent table's pinned canonical value: amount 0.8. Per-channel mean
    // directions under the sepia mix depend on the image's channel balance,
    // so the template stays empty (the lexicon's own pinned-empty argument).
    params: { amount: 0.8 },
    expectationTemplate: [],
  }),
  'posterize-classic': preset({
    id: 'posterize-classic',
    label: 'Posterize to four levels',
    tool: 'gimpshop.manage_effect',
    targetKind: 'document',
    operation: POSTERIZE_OP,
    // The intent table's pinned canonical value: levels 4. Percentile motion
    // under quantization is a histogram fact, not an args fact — empty.
    params: { levels: 4 },
    expectationTemplate: [],
  }),
  'solarize-classic': preset({
    id: 'solarize-classic',
    label: 'Solarize at the midpoint',
    tool: 'gimpshop.manage_effect',
    targetKind: 'document',
    operation: SOLARIZE_OP,
    // The intent table's pinned canonical value: threshold 0.5. Whole-image
    // direction depends on how much of THIS image sits above it — empty.
    params: { threshold: 0.5 },
    expectationTemplate: [],
  }),
  'invert-colors': preset({
    id: 'invert-colors',
    label: 'Invert the colors',
    tool: 'gimpshop.manage_effect',
    targetKind: 'document',
    operation: INVERT_OP,
    // Parameterless registry op; the empty record is the complete surface.
    params: {},
    // The median's direction under inversion is a fact about the baseline
    // (above or below mid), not about the args — empty, per the lexicon.
    expectationTemplate: [],
  }),
  'layer-fade-subtle': preset({
    id: 'layer-fade-subtle',
    label: 'Set the active layer to 60% opacity',
    tool: 'gimpshop.set_layer_properties',
    targetKind: 'active-layer',
    // The intent table's pinned canonical value: opacity 60% = 6000 bps. The
    // `layer` handle is run-time observation state, added at act time.
    params: { opacityBps: 6000 },
    // Whether 6000 raises or lowers the mean depends on the layer's CURRENT
    // opacity, which shipped constants cannot know — empty is honest.
    expectationTemplate: [],
  }),
  'layer-hide': preset({
    id: 'layer-hide',
    label: 'Hide the active layer',
    tool: 'gimpshop.set_layer_properties',
    targetKind: 'active-layer',
    params: { visible: false },
    // The lexicon's fixed direction for the hide intent.
    expectationTemplate: [{ metric: 'alpha-mean-opacity', sign: -1 }],
  }),
  'layer-show': preset({
    id: 'layer-show',
    label: 'Show the active layer',
    tool: 'gimpshop.set_layer_properties',
    targetKind: 'active-layer',
    params: { visible: true },
    // The lexicon's fixed direction for the show intent.
    expectationTemplate: [{ metric: 'alpha-mean-opacity', sign: 1 }],
  }),
  'layer-blend-multiply': preset({
    id: 'layer-blend-multiply',
    label: 'Set the active layer blend mode to multiply',
    tool: 'gimpshop.set_layer_properties',
    targetKind: 'active-layer',
    // The intent table's pinned canonical mode. Blend-mode outcomes carry no
    // honest whole-image direction (the lexicon's own null template).
    params: { blendMode: 'multiply' },
    expectationTemplate: [],
  }),
} satisfies Record<AgentPlanPresetIdV1, AgentPlanPresetV1>);

/** Stable, sorted id list — the provider schema's closed enum source. */
export const AGENT_PLAN_PRESET_IDS_V1: readonly AgentPlanPresetIdV1[] = freeze(
  (Object.keys(AGENT_PLAN_PRESETS_V1) as AgentPlanPresetIdV1[]).sort(),
);

/**
 * Resolves a preset id against the closed table. Returns the SAME frozen
 * record for the same id on every call (`Object.is`-stable — consumers may
 * key caches and drift comparisons on identity), and null for anything else:
 * non-strings, pattern-invalid ids, and pattern-valid ids the table does not
 * ship. There is no fuzzy match and no fallback.
 */
export function resolveAgentPlanPresetV1(id: unknown): AgentPlanPresetV1 | null {
  if (typeof id !== 'string' || !AGENT_PLAN_PRESET_ID_PATTERN_V1.test(id)) return null;
  if (!AGENT_PLAN_PRESET_IDS_V1.includes(id as AgentPlanPresetIdV1)) return null;
  return AGENT_PLAN_PRESETS_V1[id as AgentPlanPresetIdV1];
}

/**
 * The cache-stable taught catalog for the provider system text (ADR 0034):
 * one line per preset naming the id, the closed tool/operation, and the exact
 * shipped values the plan card will show. A deterministic pure function of
 * the closed table — never per-turn state — so system-instruction bytes stay
 * stable within a run.
 */
export const AGENT_PLAN_PRESET_TEACHING_V1: string = freeze(
  'Shipped plan-step presets (use presetId on a propose_plan step for a qualitative goal; '
  + 'values are system-shipped constants shown to the operator before approval):\n'
  + AGENT_PLAN_PRESET_IDS_V1
    .map((id) => {
      const entry = AGENT_PLAN_PRESETS_V1[id];
      const values = Object.keys(entry.params)
        .map((name) => `${name} ${String(entry.params[name])}`)
        .join(', ');
      return `- ${id}: ${entry.tool}${entry.operation === undefined ? '' : ` ${entry.operation}`}`
        + ` (${entry.targetKind})${values.length > 0 ? ` — ${values}` : ''}`;
    })
    .join('\n'),
);
