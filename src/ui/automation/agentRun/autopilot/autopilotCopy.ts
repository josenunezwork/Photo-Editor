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
import type { AgentAutopilotProofRuleV1 } from '@/lib/automation/agent/trust/agentAutopilotTaskGrant';
import { countNoun } from '@/lib/shell/copyFormat';

import { AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1 } from '@/lib/automation/agent/trust/agentInstantSession';

import type { AgentIntakeEntryV1, AgentIntakePaceV1 } from './agentIntakeProofRule';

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

const AUTOPILOT_CONFIGURE_MODEL_BEFORE_STARTING = 'Choose a configured model before pressing Make It.';

export const AUTOPILOT_COPY = Object.freeze({
  title: 'Autopilot',
  /** The accessible name of the seat's disclosure section; it names what the section says, not a place. */
  disclosureLabel: 'What this run will do',
  promptLabel: 'What should I make?',
  promptPlaceholder: 'Describe the result you want…',
  makeIt: 'Make It',
  stop: 'Stop',
  details: 'What this authorizes',
  requestedOutputPrefix: 'Requested output:',
  sourcePrefix: 'Output:',
  providerPrefix: 'Model:',
  localProcessingPrefix: 'Processing:',
  sharingPrefix: 'Shares:',
  limitPrefix: 'Limit:',
  providerSharing: 'Your prompt, document details, and bounded current and result previews are shared with this configured recipient. Provider charges may apply.',
  noConfiguredModel: 'None configured',
  localProcessing: 'No model recipient is configured. Any available local processing stays on this device.',
  configureModelBeforeStarting: AUTOPILOT_CONFIGURE_MODEL_BEFORE_STARTING,
  configureModel: 'Configure Model',
  finishingPrevious: 'Finishing the previous task…',
  executionUnavailable: 'Local automation is not ready yet.',
  policyUnavailable: 'Operation policy is unavailable. Reopen Agent Run and try again.',
  outputUnavailable: 'The editable-output service is not ready yet.',
  localDocumentRequired: 'Open or create a document before starting an on-device run.',
  localOutputNeedsDocument: 'Open or create a document to run supported local edits with a Library restore point.',
  reviewedOutputNeedsDocument: 'Open or create a document to review edits on it.',
  providerUnavailable: AUTOPILOT_CONFIGURE_MODEL_BEFORE_STARTING,
  legacyStepsRequireV3: 'This Steps list uses Procedure V1 or V2. It remains available for reviewed local execution; load a Procedure V3 step list before pressing Make It.',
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

/** Stable descriptions the one intake may associate with its primary action. */
export const AUTOPILOT_OUTPUT_DESCRIPTION_ID = 'agent-run-output-description';
export const AUTOPILOT_BLOCKER_DESCRIPTION_ID = 'agent-run-blocker-description';

/** Copy for navigation-only recovery from a known local Instant prerequisite. */
export const AUTOPILOT_PREREQUISITE_ACTION_COPY = Object.freeze({
  document: 'Open or Create a Document…',
  project: 'Open Library Projects…',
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

/*
 * ── OAS M4 (ADR 0088) — ONE ordered blocker line at the one intake ───────────
 *
 * Until this milestone the panel's five flat unavailability strings were
 * chosen by a five-way ternary written inline in `AgentRunWorkspace.tsx`. The
 * order in which those five conditions are asked is the whole of the message —
 * a person whose model is unconfigured AND whose previous task is still
 * finishing must be told about the task, because that is the one that clears
 * on its own — and an order that lives inside a JSX prop cannot be tested in
 * order. This is that order, as a pure function, tested clause by clause.
 *
 * The pattern is `localRegionTreatmentPreviewBlocker`: the first applicable
 * sentence, or `null` when nothing blocks the intake.
 */
/*
 * OAS M4 (decisions 7 and 9) — the two intake affordances beside the prompt.
 *
 * Neither is a mode and neither mints: pressing one opens an existing reviewed
 * surface (M2's region pause, M3's steps route), and what it leaves behind is
 * one fact the derivation reads. The done-state word is a fact about this
 * intake, not praise for the person.
 */
export const AGENT_INTAKE_MARK_COPY = 'Mark a region';
export const AGENT_INTAKE_MARK_DONE_COPY = 'Region marked — change it';
export const AGENT_INTAKE_STEPS_COPY = 'Steps';

export interface AgentIntakeBlockerStateV1 {
  /** A legacy Steps admission cannot settle a checked-local Make It task. */
  readonly checkedLocalAdmissionBlocker: boolean;
  /** A previous task is still settling or still preparing its output. */
  readonly finishingPrevious: boolean;
  /** Local automation (the execution seam) has published its actions. */
  readonly executionReady: boolean;
  /** The operation policy resolved; without it nothing may be admitted. */
  readonly operationPolicyReady: boolean;
  /** The editable-output service is mounted. */
  readonly outputServiceReady: boolean;
  /** A configured recipient exists for the seat's effective run source. */
  readonly providerConfigured: boolean;
  /**
   * OAS M6 (decision 18) — the entry the seat is on. The reviewed seat states
   * its own reason beside Prepare Exact Preview (`prepareReason`), so nothing
   * about a model or an editable output is asked of it; the Instant seat's
   * only remaining question is whether a restore point can be saved.
   */
  readonly entry: AgentIntakeEntryV1;
  /** Under `instant-run`: why no Library restore point can be saved, or null. */
  readonly restorePointBlocker: string | null;
}

/**
 * The one human-readable reason the intake cannot start a run, or null.
 *
 * The first three clauses are true of every entry. After them the line
 * follows the position and the route (decision 18): the reviewed seat has
 * its own reason and gets none here; the Instant seat is blocked only by the
 * restore point; the task seat by its output service and its model.
 */
export function agentIntakeBlockerV1(
  state: AgentIntakeBlockerStateV1,
): string | null {
  if (state.finishingPrevious) return AUTOPILOT_COPY.finishingPrevious;
  if (!state.executionReady) return AUTOPILOT_COPY.executionUnavailable;
  if (!state.operationPolicyReady) return AUTOPILOT_COPY.policyUnavailable;
  if (state.checkedLocalAdmissionBlocker) return AUTOPILOT_COPY.legacyStepsRequireV3;
  if (state.entry === 'reviewed-run') return null;
  if (state.entry === 'instant-run') return state.restorePointBlocker;
  if (!state.outputServiceReady) return AUTOPILOT_COPY.outputUnavailable;
  if (!state.providerConfigured) return AUTOPILOT_COPY.providerUnavailable;
  return null;
}

/** The document a reviewed position names: the open one, or “<name>” itself. */
function openDocumentPhrase(sourceDocumentName: string | null): string {
  return sourceDocumentName === null
    ? 'the open document itself'
    : `“${sourceDocumentName}” itself`;
}

/** What the one intake would do at the press, as the three facts the Output line reads. */
export interface AgentIntakePositionV1 {
  readonly proofRule: AgentAutopilotProofRuleV1;
  readonly pace: AgentIntakePaceV1;
  readonly entry: AgentIntakeEntryV1;
}

/**
 * OAS M4 (ADR 0088, root's decision 9) / OAS M6 (decision 18) — the
 * disclosure's Output line follows the position and the route, because it
 * describes a different document and a different tempo under each.
 *
 * `task` on the model route is ADR 0087's invariant: the run works on a new
 * editable copy and the original stays protected, because nobody witnesses
 * the run. `task` on the local route is ADR 0070's Instant: up to four
 * supported local edits on the OPEN document, a Library restore point saved
 * first. `each-mutation` is ADR 0004/0024's reviewed run, verbatim, on the
 * open document — under "Review each edit" a person approves an exact preview
 * of every mutation; under "Review the plan, then run" (ADR 0013) the plan is
 * approved once and its listed reversible edits run, everything else still
 * waiting. `marked-region` and `checked-local` mint through the same site
 * `task` does and are prepared the same way, so they say what `task` says;
 * the words here describe what the code does, not what a rung is named.
 */
export function agentIntakeOutputLineV1(
  position: AgentIntakePositionV1,
  sourceDocumentName: string | null,
): string {
  if (sourceDocumentName === null && position.entry === 'instant-run')
    return AUTOPILOT_COPY.localOutputNeedsDocument;
  if (sourceDocumentName === null && position.proofRule === 'each-mutation')
    return AUTOPILOT_COPY.reviewedOutputNeedsDocument;
  if (position.entry === 'instant-run')
    return `Up to ${countNoun(AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1, 'supported local edit')} are applied to ${openDocumentPhrase(sourceDocumentName)} without pausing, after a Library restore point is saved.`;
  if (position.proofRule !== 'each-mutation')
    return sourceDocumentName === null
      ? AUTOPILOT_COPY.outputNewCanvas
      : AUTOPILOT_COPY.outputFromDocument(sourceDocumentName);
  if (position.pace === 'plan')
    return `You approve an ordered plan once; its listed reversible edits are then applied to ${openDocumentPhrase(sourceDocumentName)}, and everything else still waits for you.`;
  return `Each edit is applied to ${openDocumentPhrase(sourceDocumentName)}, after you approve an exact preview of it.`;
}
