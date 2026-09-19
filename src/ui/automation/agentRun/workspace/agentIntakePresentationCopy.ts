import type { AgentIntakePaceV1 } from '@/ui/automation/agentRun/autopilot/agentIntakeProofRule';

/** Presentation copy for the one Agent Run intake. It does not describe authority. */
export const AGENT_INTAKE_PACE_LEGEND_COPY = 'Pace';
export const AGENT_INTAKE_LOCAL_INTRO_COPY =
  'Say what you want. Planning stays on this device; the pace says how much you review.';
export const AGENT_INTAKE_REVIEWED_INTRO_COPY =
  'Say what you want. Nothing runs and nothing is shared until you approve it.';

export const AGENT_INTAKE_PACE_CHOICES_V1: readonly Readonly<{
  pace: AgentIntakePaceV1;
  label: string;
  /** Compact ink for the narrow three-way control; the label remains the accessible name. */
  visibleLabel: string;
  description: string;
}>[] = Object.freeze([
  Object.freeze({
    pace: 'dont-stop' as const,
    label: "Don't stop",
    visibleLabel: "Don't stop",
    description: 'Work through the whole request, then show me the result.',
  }),
  Object.freeze({
    pace: 'plan' as const,
    label: 'Review the plan, then run',
    visibleLabel: 'Review plan',
    description:
      'Show me an ordered plan first. Once I approve it, its listed reversible edits run without stopping; everything else still waits for me.',
  }),
  Object.freeze({
    pace: 'review' as const,
    label: 'Review each edit',
    visibleLabel: 'Review each edit',
    description: 'Show me an exact preview of every edit and wait for me.',
  }),
]);

export { AGENT_INTAKE_STEPS_COPY } from '@/ui/automation/agentRun/autopilot/autopilotCopy';
export const AGENT_INTAKE_STEPS_REVIEW_COPY = 'Review Steps';
