import {
  AGENT_LOCAL_PLANNER_REFUSAL_COPY,
  type AgentLocalPlannerRefusalCodeV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';
import {
  AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1,
  AGENT_LOCAL_PLANNER_INTENTS_V1,
  type AgentLocalPlannerCompositeRecipeV1,
  type AgentLocalPlannerIntentIdV1,
} from '@/lib/automation/agent/local/agentLocalPlannerLexicon';

/**
 * The production discovery surface is projected from the planner's own
 * matchable intents. A new intent must supply a runnable starter here.
 *
 * CR2 replaced six of these sentences. They used to teach internal floats —
 * "Set temperature to 0.1." asked a photographer to invent a number nobody
 * outside this repository can guess — and the planner now routes the plain
 * direction-only sentence to a shipped preset instead. Every replaced sentence
 * MUST resolve through the frozen route table
 * (`agentLocalPlannerPresetRouting.ts`); a starter with no route is a bug, and
 * the starter test asserts that pairing.
 *
 * The vibrance starter is deliberately NOT replaced. CR2 ships no vibrance
 * route — `adjust-vibrance` and both chroma presets carry deliberately empty
 * metric templates, so there is no honest baseline read — and advertising
 * "Boost the vibrance a little." for a sentence the planner refuses would be a
 * worse affordance than the float it replaced. One of the fifteen keeps
 * teaching a number until the closed metric vocabulary gains a chroma scalar.
 */
const GOAL_BY_INTENT: Readonly<Record<AgentLocalPlannerIntentIdV1, string>> =
  Object.freeze({
    'adjust-exposure': 'Raise exposure a little.',
    'adjust-brightness-contrast': 'Make it a little brighter.',
    'adjust-vibrance': 'Set vibrance to 0.1.',
    'adjust-color-temperature': 'Make it a little warmer.',
    'adjust-sharpen': 'Make it sharper.',
    // IMP38 added six registry-effect intents; CR2 gave the two with a
    // direction-only route their plain sentence and left the four categorical
    // ones (posterize, solarize, invert, sepia) on their policy-proven
    // example commands, because a level count or a threshold is not a signed
    // magnitude a direction word can choose.
    'adjust-vignette': 'Add a touch of vignette.',
    'adjust-clarity': 'Add a little clarity.',
    'adjust-posterize': 'Add a posterize effect to the whole image with levels 4.',
    'adjust-solarize': 'Add a solarize effect to the whole image with threshold 0.5.',
    'adjust-invert': 'Apply an invert filter to the whole image.',
    'adjust-sepia': 'Add a sepia effect to the whole image with amount 0.8.',
    'layer-opacity': 'Set the active layer opacity to 80%.',
    'layer-visibility-hide': 'Hide the active layer.',
    'layer-visibility-show': 'Show the active layer.',
    'layer-blend-mode': 'Set the active layer blend mode to multiply.',
  });

/**
 * Starter titles are written, not derived. Flattening the intent id used to
 * produce labels like "Layer Visibility Hide" — grammatical only to someone who
 * already knows the enum. Keeping this a closed record also makes a new intent
 * a compile error until someone names it, exactly like `GOAL_BY_INTENT`.
 */
const TITLE_BY_INTENT: Readonly<Record<AgentLocalPlannerIntentIdV1, string>> =
  Object.freeze({
    'adjust-exposure': 'Exposure',
    'adjust-brightness-contrast': 'Brightness and Contrast',
    'adjust-vibrance': 'Vibrance',
    'adjust-color-temperature': 'Color Temperature',
    'adjust-sharpen': 'Sharpen',
    // IMP38 deliberate change: titles for the six registry-effect intents.
    'adjust-vignette': 'Vignette',
    'adjust-clarity': 'Clarity',
    'adjust-posterize': 'Posterize',
    'adjust-solarize': 'Solarize',
    'adjust-invert': 'Invert',
    'adjust-sepia': 'Sepia',
    'layer-opacity': 'Layer Opacity',
    'layer-visibility-hide': 'Hide the Layer',
    'layer-visibility-show': 'Show the Layer',
    'layer-blend-mode': 'Blend Mode',
  });

type AgentLocalPlannerCompositeRecipeIdV1 =
  AgentLocalPlannerCompositeRecipeV1['id'];

/** Human labels for the planner's five fixed, already-admitted plans. */
const TITLE_BY_COMPOSITE: Readonly<
  Record<AgentLocalPlannerCompositeRecipeIdV1, string>
> = Object.freeze({
  'warm-vintage': 'Warm Vintage Look',
  'isolate-and-adjust-background': 'Mask and Vignette the Background',
  'punchy-contrast': 'Punchy Contrast Look',
  'black-white-toned': 'Black-and-White Tone',
  'portrait-warm-soft': 'Warm, Soft Portrait',
});

const SINGLE_EDIT_STARTERS_V1 = AGENT_LOCAL_PLANNER_INTENTS_V1.map((intent) =>
  Object.freeze({
    goal: GOAL_BY_INTENT[intent.id],
    id: intent.id,
    intent,
    kind: 'single-edit' as const,
    stepCount: 1,
    title: TITLE_BY_INTENT[intent.id],
  }),
);

const REVIEWED_PLAN_STARTERS_V1 =
  AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1.map((recipe) =>
    Object.freeze({
      goal: recipe.exampleGoal,
      id: `plan-${recipe.id}`,
      kind: 'reviewed-plan' as const,
      recipe,
      stepCount: recipe.steps.length,
      title: TITLE_BY_COMPOSITE[recipe.id],
    }),
  );

export const KEYLESS_LOCAL_PLANNER_STARTERS_V1 = Object.freeze(
  [...SINGLE_EDIT_STARTERS_V1, ...REVIEWED_PLAN_STARTERS_V1],
);

/** Identity, not a duplicated capability count or catalog subset. */
export const KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1 = AGENT_LOCAL_PLANNER_INTENTS_V1;
/** Identity for fixed plan discovery; these are runtime recipes, not copy. */
export const KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1 =
  AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1;

/**
 * The one refusal whose remedy depends on what this build actually has. A
 * goal outside the closed local lexicon may still be provider work — but only
 * a build with a reachable companion can offer that, and a keyless build must
 * never name a source the person cannot select. The closed refusal table
 * itself stays provider-free; the suggestion is added here, where companion
 * availability is a known fact.
 */
const COMPANION_SUGGESTION_CODE: AgentLocalPlannerRefusalCodeV1 = 'goal-unmatched';

/** Appended verbatim, and only when the source it names can be chosen. */
const COMPANION_SUGGESTION_V1 = ' The Gemini source may handle it.';

/**
 * Refusal copy for display: the closed local string, plus the provider
 * suggestion only where it is both relevant and true.
 */
export function agentLocalPlannerRefusalCopyV1(
  code: AgentLocalPlannerRefusalCodeV1,
  options: Readonly<{ companionAvailable: boolean }>,
): string {
  const base = AGENT_LOCAL_PLANNER_REFUSAL_COPY[code];
  return options.companionAvailable && code === COMPANION_SUGGESTION_CODE
    ? `${base}${COMPANION_SUGGESTION_V1}`
    : base;
}
