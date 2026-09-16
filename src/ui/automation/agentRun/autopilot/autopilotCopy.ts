/**
 * The Autopilot surface is intentionally small: the initial submission is the
 * only task grant, so its words must describe that one gesture accurately.
 */
import {
  AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1,
  AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1,
  AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_V1,
  AGENT_AUTOPILOT_MAX_TURNS_V1,
  AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1,
} from '@/lib/automation/agent/run/agentAutopilotLimits';
import { countNoun } from '@/lib/shell/copyFormat';

export type AutopilotProviderRouteV1 =
  | 'companion'
  | 'hosted'
  | 'gemini-browser'
  | 'openai-browser'
  | 'unavailable';

export const AUTOPILOT_PROVIDER_ROUTE_LABEL: Readonly<Record<AutopilotProviderRouteV1, string>> = Object.freeze({
  companion: 'Local companion',
  hosted: 'Hosted model',
  'gemini-browser': 'Google Gemini',
  'openai-browser': 'OpenAI',
  unavailable: 'None configured',
});

/** A closed route label for disclosure; the selected model remains exact. */
export function autopilotProviderLabel(
  route: AutopilotProviderRouteV1,
  model: string | null,
): string {
  const routeLabel = AUTOPILOT_PROVIDER_ROUTE_LABEL[route];
  return route === 'unavailable' || !model?.trim()
    ? routeLabel
    : `${routeLabel}: ${model.trim()}`;
}

const AUTOPILOT_CONFIGURE_MODEL_BEFORE_STARTING = 'Choose a configured model before starting Autopilot.';

export const AUTOPILOT_COPY = Object.freeze({
  title: 'Autopilot',
  promptLabel: 'What should I make?',
  promptPlaceholder: 'Describe the result you want…',
  makeIt: 'Make It',
  openWorkspace: 'End Ask & Open Autopilot',
  askExitUnavailable: 'Finish or stop the current Ask run before opening Autopilot.',
  stop: 'Stop',
  details: 'What this authorizes',
  detailsSummary: 'One task, a protected source, and an editable result.',
  sourcePrefix: 'Output:',
  providerPrefix: 'Model:',
  sharingPrefix: 'Shares:',
  limitPrefix: 'Limit:',
  providerSharing: 'Your prompt, document details, and bounded current and result previews are shared with this configured recipient. Provider charges may apply.',
  noConfiguredModel: 'None configured',
  configureModelBeforeStarting: AUTOPILOT_CONFIGURE_MODEL_BEFORE_STARTING,
  configureModel: 'Configure Model',
  finishingPrevious: 'Finishing the previous task…',
  executionUnavailable: 'Local automation is not ready yet.',
  policyUnavailable: 'Operation policy is unavailable. Reopen Agent Run and try again.',
  outputUnavailable: 'The editable-output service is not ready yet.',
  providerUnavailable: AUTOPILOT_CONFIGURE_MODEL_BEFORE_STARTING,
  capabilityExamples: 'It can work with supported adjustments, looks, layers, selections, transforms, text, and canvas geometry.',
  providerLimits: `Up to ${countNoun(AGENT_AUTOPILOT_MAX_TURNS_V1, 'planning step')}, ${countNoun(AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_V1, 'provider request')}, ${AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1} edit attempts, ${AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1} visual checks, and ${AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1 / 60_000} minutes, whichever comes first.`,
  outputFromDocument: (name: string) => `A new editable copy of “${name}” will be created. Your original stays protected.`,
  outputNewCanvas: 'A new editable canvas will be created for this task.',
  preparing: 'Preparing an editable output…',
  stoppedWithOutput: 'Stopped. The editable output remains available with any completed work.',
  stoppedBeforeOutput: 'Stopped before an editable output was created.',
  unsupported: 'This task is not supported by the available tools.',
  partial: 'Part of the task was completed. The editable output remains available.',
  created: 'Editable output created.',
  failedWithOutput: 'Autopilot could not complete this task. The editable output remains available with any completed work.',
  failedWithoutOutput: 'Autopilot could not complete this task before an editable output was created.',
  uncertain: 'Autopilot stopped because the output state could not be confirmed. The output is retained for inspection.',
  uncertainBeforeOutput: 'Autopilot stopped because the output state could not be confirmed. No editable output was confirmed.',
  budget: 'Autopilot reached its fixed task limit. The editable output remains available.',
  budgetBeforeOutput: 'Autopilot reached its fixed task limit before an editable output was created.',
  admissionFailed: 'Autopilot could not start. No editable output was created.',
  makeAnother: 'Make Another',
  editRequest: 'Edit Request',
  viewOutput: 'View Output',
  boundary: 'It cannot open or save files, export or download, publish or use Cloud backup, change accounts or payments, set up a provider, schedule jobs, fan out to projects, or act on another document or task.',
  characterCount: (count: number, limit: number) => `${count}/${limit}`,
});

export const AUTOPILOT_STAGE_COPY = Object.freeze({
  'preparing-output': 'Preparing editable output',
  'interpreting-task': 'Interpreting task',
  'requesting-model': 'Requesting model work',
  'applying-edit': 'Applying supported edit',
  'checking-output': 'Checking editable output',
});

export const AUTOPILOT_OPERATION_COPY = Object.freeze({
  'inspect-document': 'Inspecting document',
  'apply-adjustment': 'Applying adjustment',
  'apply-look': 'Applying look',
  'edit-layer': 'Editing layer',
  'update-selection': 'Updating selection',
  'transform-layer': 'Transforming layer',
  'create-text': 'Creating text',
  'resize-canvas': 'Resizing canvas',
  'verify-output': 'Verifying output',
});
