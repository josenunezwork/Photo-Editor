import {
  AGENT_LOCAL_PLANNER_REFUSAL_COPY,
  type AgentLocalPlannerRefusalCodeV1,
} from "@/lib/automation/agent/agentLocalPlanner";
import {
  AGENT_LOCAL_PLANNER_INTENTS_V1,
  type AgentLocalPlannerIntentIdV1,
} from "@/lib/automation/agent/agentLocalPlannerLexicon";

/**
 * The production discovery surface is projected from the planner's own
 * matchable intents. A new intent must supply a runnable starter here.
 */
const GOAL_BY_INTENT: Readonly<Record<AgentLocalPlannerIntentIdV1, string>> =
  Object.freeze({
    "adjust-exposure": "Set exposure to 1 stop.",
    "adjust-brightness-contrast": "Set brightness to 0.1 and contrast to 0.1.",
    "adjust-vibrance": "Set vibrance to 0.1.",
    "adjust-color-temperature": "Set temperature to 0.1.",
    "adjust-sharpen": "Sharpen with scale 1.",
    "layer-opacity": "Set the active layer opacity to 80%.",
    "layer-visibility-hide": "Hide the active layer.",
    "layer-visibility-show": "Show the active layer.",
    "layer-blend-mode": "Set the active layer blend mode to multiply.",
  });

/**
 * Starter titles are written, not derived. Flattening the intent id used to
 * produce labels like "Layer Visibility Hide" — grammatical only to someone who
 * already knows the enum. Keeping this a closed record also makes a new intent
 * a compile error until someone names it, exactly like `GOAL_BY_INTENT`.
 */
const TITLE_BY_INTENT: Readonly<Record<AgentLocalPlannerIntentIdV1, string>> =
  Object.freeze({
    "adjust-exposure": "Exposure",
    "adjust-brightness-contrast": "Brightness and Contrast",
    "adjust-vibrance": "Vibrance",
    "adjust-color-temperature": "Color Temperature",
    "adjust-sharpen": "Sharpen",
    "layer-opacity": "Layer Opacity",
    "layer-visibility-hide": "Hide the Layer",
    "layer-visibility-show": "Show the Layer",
    "layer-blend-mode": "Blend Mode",
  });

export const KEYLESS_LOCAL_PLANNER_STARTERS_V1 = Object.freeze(
  AGENT_LOCAL_PLANNER_INTENTS_V1.map((intent) =>
    Object.freeze({
      goal: GOAL_BY_INTENT[intent.id],
      id: intent.id,
      intent,
      title: TITLE_BY_INTENT[intent.id],
    }),
  ),
);

/** Identity, not a duplicated capability count or catalog subset. */
export const KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1 = AGENT_LOCAL_PLANNER_INTENTS_V1;

/**
 * The one refusal whose remedy depends on what this build actually has. A
 * goal outside the closed local lexicon may still be provider work — but only
 * a build with a reachable companion can offer that, and a keyless build must
 * never name a source the person cannot select. The closed refusal table
 * itself stays provider-free; the suggestion is added here, where companion
 * availability is a known fact.
 */
const COMPANION_SUGGESTION_CODE: AgentLocalPlannerRefusalCodeV1 = "goal-unmatched";

/** Appended verbatim, and only when the source it names can be chosen. */
const COMPANION_SUGGESTION_V1 = " The Gemini source may handle it.";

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
