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

function title(intentId: string): string {
  return intentId.replace(/-/gu, " ").replace(/\b\p{L}/gu, (letter) =>
    letter.toLocaleUpperCase("en-US"),
  );
}

export const KEYLESS_LOCAL_PLANNER_STARTERS_V1 = Object.freeze(
  AGENT_LOCAL_PLANNER_INTENTS_V1.map((intent) =>
    Object.freeze({
      goal: GOAL_BY_INTENT[intent.id],
      id: intent.id,
      intent,
      title: title(intent.id),
    }),
  ),
);

/** Identity, not a duplicated capability count or catalog subset. */
export const KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1 = AGENT_LOCAL_PLANNER_INTENTS_V1;
