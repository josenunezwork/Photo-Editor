import { EXISTING_TEXT_UPDATE_COPY } from './existingTextUpdateOutcome';
import {
  AgentCompanionFailureError,
  isAgentCompanionFailureError,
} from '@/lib/automation/provider/agentCompanion';
// CR8 § 3.1: the voice table is keyed by the evaluator's own closed code union,
// so a code renamed there is a compile error here. `import type` only — the
// evaluator is dynamic-import-only for every production consumer, and
// `isolatedModules` guarantees this line emits nothing.
import type { AgentEditCriticCodeV1 } from '@/lib/automation/agent/agentEditCritic';
import type { AgentOperatorFeedbackPolicyCodeV1 } from '@/lib/automation/agent/agentExecutionPolicy';
import {
  AGENT_LOCAL_PLANNER_REFUSAL_COPY,
  isAgentBrowserProviderSourceV1,
  type AgentLocalPlannerRefusalCodeV1,
  type AgentRunSourceV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';
import type {
  AgentProposalV1,
  AgentRunBudgetV1,
  AgentTurnStreamStageV1,
} from '@/lib/automation/agent/agentRunProtocol';
import type {
  ProposalPreviewOutcomeV1,
  ProposalStrengthVariantExactValueV1,
  ProposalStrengthVariantPreviewOutcomeV1,
} from '@/automationRuntime/proposalPreviewCoordinator';
import type { AgentInstantAdmissionRefusalV1 } from '@/lib/automation/agent/trust/agentInstantSession';
import type { AgentPresetPlanDisplayValueV1 } from '@/ui/automation/agentRun/plan/presetPlanAdmission';
import { AUTOMATION_PHOTO_ACTIONS } from '@/lib/automation/recipe/recipes';

import type { TimelineEntry } from './types';
import { countNoun } from '@/lib/shell/copyFormat';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Stream, policy, and status tables                             — Enum-keyed closed tables the run surfaces read; never model text.
//   2. Checkpoint status, receipts, and message builders             — One coded vocabulary plus the functions that resolve a code to a sentence.
//   3. Provider recipients, transfer, and consent sentences          — Every disclosure that names who receives bytes shares one recipient source.
//   4. CR1 canvas reply: the one chip host                           — The single chip/listbox host’s labels and the program’s verb table.
//   5. CR3 canvas reply: the strength handle                         — The rail’s readouts, its published frame group, and the plan step rows.
//   6. CR4 canvas reply: run history and rewind                      — Reversal copy, held together by the three rules stated at its head.
//   7. Procedure recovery, repair, and grep-stable presentation copy — Sentences asserted outside their renderers, so they live where tests import them.
//   8. CR4 Half A: the Instant posture table                         — Kept last on purpose so the CR4 lanes rebase cleanly against one another.
//   9. CR8 critic voices: the closed label and stance table          — One repository-authored voice per shipped critic code, and nothing else about the photograph.
//  10. CR6c: the two phone seats the sheet used to cover             — The post-edit marks seat and the armed-ring seat, both borrowing § 4’s verb table.
// Search for "── N." to jump. This file is the Agent Run copy module: user-facing sentences live here and render sites interpolate them (AGENTS.md § Copy conventions).
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Stream, policy, and status tables ──

/** Closed local copy for the ADR 0009 stream stages; never model text. */
export const STREAM_STAGE_COPY: Readonly<Record<AgentTurnStreamStageV1, string>> =
  Object.freeze({
    preparing: 'Preparing one bounded turn for Gemini…',
    'request-sent': 'Request sent to Gemini…',
    'provider-response': "Receiving Gemini's response…",
    validating: 'Validating the proposal on this device…',
  });

/** Enum-driven local copy for the closed operator-feedback policy codes. */
export const OPERATOR_FEEDBACK_COPY: Readonly<
  Record<AgentOperatorFeedbackPolicyCodeV1, string>
> = Object.freeze({
  allowed_operator_feedback:
    'Feedback accepted. It goes to Gemini as the next turn of this run.',
  feedback_consent_required:
    'Your feedback has not been sent. Typed words leave this device, so they need the segment consent that names typed feedback. Approve that consent first.',
  feedback_invalid: 'Feedback must be plain text of 1–500 characters.',
  feedback_turn_budget_exhausted:
    'This run has no turns left, so feedback cannot be sent. Start a new run to keep going.',
});

/** Fail-closed disclosure when only aggregate saved-policy state reaches the trust dial. */
export const AGENT_TRUST_DIAL_TIGHTENED_POLICY_GUARD_COPY =
  'Session grants are unavailable while your saved Agent Operation Policy tightens any class. That policy can require immediate review or refuse an operation before a session grant applies.';

/**
 * Every non-success preview/variant outcome code the coordinator can return,
 * plus the one local "variant staged" notice. The closed union makes the copy
 * record exhaustive, so no lookup needs a fallback.
 */
export type ProposalPreviewCopyCodeV1 =
  | Exclude<ProposalPreviewOutcomeV1['code'], 'previewed'>
  | Exclude<
      ProposalStrengthVariantPreviewOutcomeV1['code'],
      'strength-variants-previewed'
    >
  | 'comparison-expired'
  | 'variant-selected'
  | 'variant-selected-plan'
  | 'proposed-variant-kept';

/**
 * Enum-driven local copy for the closed proposal-preview outcome codes. A
 * preview failure never changes run state; it only surfaces one of these.
 */
export const PROPOSAL_PREVIEW_COPY: Readonly<
  Record<ProposalPreviewCopyCodeV1, string>
> = Object.freeze({
  'family-not-previewable':
    'This kind of change cannot be previewed on this device. Review its exact values before approving.',
  'unknown-family':
    'This kind of change cannot be previewed on this device. Review its exact values before approving.',
  'invalid-proposal':
    'This proposal is no longer valid, so it was not previewed. Nothing changed; prepare a new exact preview to continue.',
  'document-missing': 'Open the document again before previewing.',
  'branch-unavailable':
    'The preview needs a throwaway copy of the document and could not make one. Nothing changed.',
  'witness-unavailable':
    'The preview could not set up the check that proves it put the document back, so it did not run. Nothing changed.',
  'proposal-not-applicable':
    'This proposal does not apply to the document as it is now, so there was nothing to preview.',
  'capture-unavailable':
    'The preview image could not be captured for this document. Nothing changed.',
  'document-changed':
    'The document changed while the preview was being prepared. Nothing changed; render a fresh preview from the current document.',
  'restore-mismatch':
    'The preview was rolled back, but the editor could not prove the document is exactly as it was. Open History and check the last few steps before you continue.',
  cancelled: 'Preview cancelled. Nothing changed.',
  'no-scalable-delta':
    'This edit has no adjustable strength. Review its proposed values below.',
  'variant-preview-unavailable':
    'Exact options are not available for this proposal right now. You can still approve it at its proposed values.',
  'comparison-expired':
    'This comparison expired because its exact document or option set is no longer current. Nothing was staged; render fresh options to continue.',
  'variant-selected':
    'Staged a different option. Nothing was applied and no budget was used — review the exact values, then approve when you are ready.',
  'variant-selected-plan':
    'Staged a different option. Nothing was applied. If you approve these values, the reviewed plan will end and ordinary one-at-a-time limits will apply.',
  'proposed-variant-kept':
    'Kept the proposal’s exact values. Nothing was applied and no budget was used — approve when you are ready.',
});

export const ACTION_LABELS = new Map(
  AUTOMATION_PHOTO_ACTIONS.map((action) => [action.id, action.label]),
);
export const CAPABILITY_GAP_COPY: Readonly<Record<string, string>> = Object.freeze({
  'unsupported-command':
    'Agent Run has no command for that. Rephrase it as an edit it supports, or make the change yourself in the editor.',
  'missing-observation':
    'Agent Run needs to look at the document as it is now. Prepare a new exact preview to continue.',
  'local-companion-unavailable':
    'The local Gemini companion is not connected. Reconnect it, then prepare a new exact preview.',
  adjustment_target_unavailable:
    'This edit needs an editable layer. Select one, then prepare a new exact preview.',
  transform_target_unavailable:
    'This edit needs a layer it can transform. Select one, then prepare a new exact preview.',
  recipe_action_target_unavailable:
    'This edit needs a raster layer. Select one, then prepare a new exact preview.',
  whole_image_scope_unavailable:
    'This edit has to apply to the whole image, and it cannot right now. Check the document, then prepare a new exact preview.',
  capability_gap:
    'This run cannot do that. Rephrase it as an edit Agent Run supports, or make the change yourself in the editor.',
});

const LOCAL_AGENT_NO_SAFE_ACTION_STATUS_COPY =
  'The local planner found no safe next action, so it stopped. Nothing left the browser.';

const LOCAL_PLANNER_REFUSAL_STATUS_PREFIX = 'local-planner-';
export const AGENT_LOCAL_PLANNER_REFUSAL_STATUS_COPY =
  'The local planner stopped here. Nothing left the browser.';
export const AGENT_LOCAL_PLANNER_HISTORY_LABEL_COPY = 'Local planner';
export const AGENT_LOCAL_PLANNER_REFUSAL_EARLIER_EDITS_COPY =
  'The run stopped before its next action. Earlier edits are recorded below.';

export function localPlannerRefusalExplanation(
  statusCode: string,
): string | null {
  if (!statusCode.startsWith(LOCAL_PLANNER_REFUSAL_STATUS_PREFIX)) return null;
  const reasonCode = statusCode.slice(LOCAL_PLANNER_REFUSAL_STATUS_PREFIX.length);
  if (!Object.hasOwn(AGENT_LOCAL_PLANNER_REFUSAL_COPY, reasonCode)) return null;
  return AGENT_LOCAL_PLANNER_REFUSAL_COPY[
    reasonCode as AgentLocalPlannerRefusalCodeV1
  ];
}

export const AGENT_RUN_PREVIEW_NEEDS_DOCUMENT_COPY =
  'Open or create a document before preparing an Agent Run preview.';

export const STATUS_COPY: Readonly<Record<string, string>> = Object.freeze({
  ...EXISTING_TEXT_UPDATE_COPY,
  'checking-companion': 'Checking the local Gemini companion…',
  'preparing-exact-preview': 'Preparing exact preview…',
  'preview-cancelled':
    'Preview preparation was cancelled. Prepare a new exact preview before continuing.',
  'companion-ready': 'Local Gemini companion ready: Gemini 3.6 Flash.',
  'companion-unavailable':
    'The local Gemini companion is not running. Start it with ~/.config/ai-keys/run.zsh npm run automation:agent-companion, then check again.',
  'companion-incompatible':
    'The local companion is running, but not with the Gemini 3.6 Flash Agent Run profile this needs. Restart it with that profile, then check again.',
  'source-changed-recapture-required':
    'The run source or provider route changed, so the earlier preview and review no longer apply. Prepare a new exact preview before continuing.',
  // ADR 0046. Deliberately describes the SHAPE that was refused and never
  // repeats the value: the pasted text is a credential, and a status line is
  // exactly the kind of surface that ends up in a screenshot.
  'provider-key-rejected':
    'That key was not stored. A provider key must be a single unbroken value with no spaces or line breaks — check that the whole key was pasted and nothing was wrapped.',
  busy: 'The local Gemini companion is busy with another turn. Wait for it to finish, then prepare a new exact preview.',
  cancelled:
    'Cancelled. Nothing was changed and no edit was started. Prepare a new exact preview if you want to try again.',
  'invalid-request':
    'Nothing was sent: this request did not pass its local safety check. Prepare a new exact preview and try again.',
  'invalid-response':
    "The document was not changed. Gemini's response could not be validated, so it was discarded. Prepare a new exact preview to try again.",
  'invalid-plan':
    'Gemini could not produce a valid plan, so nothing ran. Rephrase the goal and prepare a new exact preview.',
  'provider-request-failed':
    'The document was not changed. Gemini did not finish the request. Check the companion connection, then prepare a new exact preview.',
  'provider-unavailable':
    'The document was not changed. Gemini is temporarily unavailable. Wait a moment, then prepare a new exact preview.',
  'rate-limited':
    'This request did not change the document. It was rate-limited, so the run stopped and no further request will be made automatically. Check the selected provider or service limits, then prepare a new exact preview when you are ready to try again.',
  'stale-response':
    "The document was not changed. Gemini's response no longer matches the preview it was sent, so it was discarded. Prepare a new exact preview.",
  timeout:
    'The document was not changed. Gemini did not answer in time. Check the companion, then prepare a new exact preview.',
  'document-or-canvas-unavailable': AGENT_RUN_PREVIEW_NEEDS_DOCUMENT_COPY,
  'exact-preview-prepared':
    'The exact preview is ready. Review what will be sent, then approve the next turn.',
  'profile-changed-recapture-required':
    'You changed the profile, so the earlier preview and consent no longer apply. Prepare a new exact preview to continue with the profile you picked.',
  'exact-preview-unavailable':
    'Nothing was sent: the exact preview could not be prepared, so there was nothing to send. Prepare it again.',
  'provider-turn-requested':
    'Waiting for Gemini to propose one bounded next action…',
  'plan-review-ready':
    'The plan is ready. Approve it to continue, or decline it.',
  'proposal-review-ready':
    'The exact proposal is ready. Approve it to continue, or start over.',
  'approved-proposal-preparing':
    'Processing the approved action with local checks.',
  'local-read-complete':
    'Agent Run read the current editor state. The document was not changed.',
  'local-mutation-applied':
    'One change was applied to the document, and it returned a valid receipt. You can undo it. Nothing has checked how it looks yet, so review the result.',
  'renderer-unavailable-after-commit':
    'The change was made, but the canvas stopped rendering before the result could be checked. Prepare a recovery preview to see it, or undo the change.',
  'visual-check-required':
    'Checking the result means sending a fresh picture of the document. Prepare a new exact preview and give consent to continue.',
  'local-region-review-required':
    'This goal needs you to mark the regions yourself and choose how to treat them. Gemini did not select or change any area of the image.',
  'paused-after-bounded-action':
    'Paused after finishing the action that was already running.',
  'pause-requested':
    'Pausing. The action already running will finish first.',
  'stop-requested':
    'Stopping. Nothing new will start and any late results are thrown away, though an action already running may finish first. Anything already sent to Google cannot be taken back.',
  'run-stopped':
    'Agent Run stopped. Any change it already made is still there, and you can undo it.',
  'run-cleared': 'Run cleared.',
  'partial-mutation-needs-attention':
    'The document was changed, but the action did not return a complete receipt, so exactly what changed is not known. Look at the document before continuing. Undo may be available.',
  'commit-state-uncertain':
    'The document may have been changed — the action returned no complete receipt, so this is not certain. Agent Run stopped. Check the document, and undo if you need to.',
  'rollback-integrity-failed':
    'A pixel edit could not confirm that it undid itself. Agent Run stopped. Check the document, and undo if you need to.',
  'raster-transform-canvas-unavailable':
    'No pixel edit was started, because the canvas is unavailable. Restore the canvas, then prepare a new exact preview.',
  'reentrant-mutation-needs-attention':
    'The document changed more than once during a single action, which should not happen. Agent Run spent the rest of its edit budget and stopped so you can check the result.',
  'pixel-action-unverified':
    'A pixel edit could not be verified, so what is on the canvas now is uncertain. Look at the image, and reload the document if it looks wrong. Do not retry this run.',
  'document-changed-during-action':
    'The document changed while the action was running, so the run stopped.',
  'local-action-failed':
    'The action failed. No error details from the provider were kept. Prepare a new exact preview to try again.',
  'local-inspection-unavailable':
    'Agent Run could not read the requested image measurement on this device, so it stopped without changing anything. Check that the canvas is rendering and contains visible pixels, then prepare a new exact preview.',
  'agent-observation-failed':
    'Nothing was sent and nothing was changed. Agent Run could not validate what it read from the editor. Prepare a new exact preview.',
  'request-preflight-failed':
    'Nothing was sent and nothing was changed. The request failed its local checks before it left this device. Prepare a new exact preview.',
  'provider-turn-failed':
    'The turn failed before Gemini produced a proposal, so nothing was applied. Prepare a new exact preview to try again.',
  'proposal-execution-failed':
    'The proposal passed its checks but could not be carried out on this device. Check the document before continuing.',
  'observation-fence-check-failed':
    'The run stopped: it could not confirm that the document and the list of available commands are still the ones it started with.',
  'execution-policy-check-failed':
    'The proposal did not pass the local execution policy, so the run stopped without changing anything.',
  'repeated-rejected-proposal':
    'Gemini proposed the same action again, and it still could not be supported or proven. The run stopped. Rephrase the goal, or make the change yourself in the editor.',
  'layer-edit-session-failed':
    'The layer edit failed while it was running. Check the layer, and undo if it looks wrong.',
  'visual-budget-exhausted':
    'This run has used all of its visual checks. Start a new run to keep going.',
  'mutation-budget-exhausted':
    'This run has used all of the changes it was allowed to make. Review the result, or start a new run.',
  'turn-budget-exhausted':
    'This run has used all of its turns, so nothing more will start. Review the result, or prepare a new exact preview for a new run.',
  'final-preview-prepared-locally':
    'A final preview of the result was made on this device and was not sent to any provider. Review it, and undo the change if you do not want to keep it.',
  'local-review-project-add-failed':
    'The document could not be added to that project, so no local region review was opened. Nothing changed.',
  'local-review-handoff-failed':
    'Local Region Review could not be opened. Nothing changed; try again.',
  'local-region-review-opened':
    'Local Region Review is open for the selected document. You mark the regions and choose the treatment — Agent Run does not.',
  // OAS M2 (ADR 0088) — the two ways a region pause ends. Neither ends the
  // run, so both say what happened to the run as well as to the review.
  'local-region-review-settled':
    'The regions you marked were treated on this device, and this run continued from where it paused. Nothing was sent to a provider.',
  'local-region-review-cancelled':
    'You left the local region review without treating anything. This run is where it was before, and it was not ended.',
  'result-undone':
    'The change was undone. That run is closed; prepare a fresh exact preview to start another.',
  'operator-feedback-turn':
    'Your feedback is ready to continue this run. Continuing uses one turn and gives no permission to change anything.',
  'trust-policy-changed-recapture-required':
    'You changed the review policy, so the earlier preview and consent no longer apply. Prepare a new exact preview to continue.',
  'milestone-review-deferred':
    'This non-destructive change was on the approved list, so its review waits for the milestone instead of happening now. Its checkpoint and receipt were kept. Prepare a fresh preview and consent to continue.',
  'milestone-assertion-auto-undo':
    'A change that was waiting for milestone review did not match what it said it would do, so it was undone. The run is closed; review the document.',
  // ADR 0026 repair outcomes. The reverted attempt keeps the run open and
  // returns its edit allowance, but it still pauses: a re-attempt is a new edit
  // and needs its own consented preview, exactly like any other.
  'repair-attempt-reverted':
    'That edit did not match its stated expectation, so it was undone and its edit allowance was returned. The run is still open; prepare a fresh preview and consent to let it try a different approach.',
  'repair-repaired':
    'An earlier attempt at this edit missed its stated expectation and was undone. A later attempt matched it, and that is the edit you are reviewing.',
  'repair-non-converging':
    'A repeated attempt did not get any closer to the stated expectation, so the run stopped instead of trying the same thing again. The document was left unchanged.',
  'repair-retry-budget-exhausted':
    'This step used all of its attempts without matching its stated expectation. The last attempt was undone and the run is closed.',
  'repair-refund-cap-reached':
    'This run has used its whole allowance of undone attempts, so it stopped rather than continuing. The last attempt was undone.',
  'repair-revert-failed':
    'A failed attempt could not be proven undone, so nothing further was attempted and the run is closed. Check the document before continuing.',
  'repair-not-retry-eligible':
    'This kind of step is not re-attempted automatically. The failed edit was undone and the run is closed for your review.',
  // IMP18 lane F — ADR 0014 tighten-only Agent Operation Policy status copy.
  'agent-operation-policy-review-required':
    'Your Agent Operation Policy asks you to review this kind of operation, so you are reviewing it now. A session grant would have deferred it, but your policy wins.',
  'agent-operation-policy-unreadable':
    'Your saved Agent Operation Policy could not be read. Until it can, every operation is reviewed before it runs and nothing is blocked. The saved value was left untouched — fix it, or choose Reset to Catalog Defaults.',
  'agent-operation-policy-blocked':
    'Your Agent Operation Policy blocks this kind of operation, so it was refused before you were ever asked to approve it. Nothing was changed and no budget was used.',
  'repeated-policy-blocked-proposal':
    'The same blocked kind of operation was proposed again, so the run stopped. Rephrase the goal, or set that operation to Allow or Ask in Agent Operation Policy.',
  // IMP18 lane C — ADR 0013 Plan Mode status copy. Every one of these is a
  // primary outcome of the feature, so none may fall through to the
  // kebab-flattening humanizer at the bottom of `statusMessage`.
  'agent-plan-declaration-capped':
    'Plan Mode is unavailable for this build because its plan declaration does not fit the provider tool limit. The run continues under its ordinary review settings and budgets. This fallback did not change the document.',
  // This is a fail-closed plan-identity guard after a proven repair revert,
  // not a seventh ADR 0026 repair decision outcome.
  'agent-plan-cursor-moved':
    'The edit was proven undone and its edit allowance was returned, but the approved plan changed before its exact step could be restored. The plan was not revived, and the run is closed.',
  'agent-plan-step-recovery-failed':
    'Agent Run stopped because the approved plan could no longer be verified. Review the retained goal, then choose Prepare Exact Preview for a new run.',
  'agent-plan-approved':
    'Plan approved. The bounded allowance shown on the card now applies only to those listed reversible steps; they are reviewed together at the milestone, and every change still takes its own checkpoint and exact result review.',
  'agent-plan-declined':
    'You declined this plan. The run continues with every change reviewed one at a time, exactly as before.',
  'agent-plan-drift':
    'The proposal no longer matched the approved plan, so the plan allowance was dropped, the ordinary four-edit limit applies again, and remaining changes are reviewed one at a time. Nothing was undone and the run is still going.',
  'agent-plan-capability-gap':
    'The agent says it cannot do what it planned, so the plan was dropped and every remaining change goes back to being reviewed one at a time. Nothing was undone.',
  'agent-plan-not-armed':
    'A plan arrived, but Plan Mode is off, so it was refused and nothing was changed. Turn on Plan Mode if you want the agent to propose plans.',
  'agent-plan-already-proposed':
    'This run already had a plan proposed, so the second one was refused. A run reviews at most one plan.',
  'agent-plan-not-first-turn':
    'A plan may only describe a run before it changes anything. This one arrived too late and was refused, and nothing was changed.',
  'agent-plan-after-mutation':
    'This run has already changed the document, so a plan describing it can no longer be approved. The plan was refused and nothing was undone.',
  'agent-plan-over-budget':
    'This plan does not fit the bounded plan allowance that could be shown for approval, so it was refused before anything was changed.',
  'agent-plan-step-forbidden':
    'This plan names a kind of operation whose review may never be moved to a milestone, so it was refused before anything was changed.',
  'agent-plan-step-policy-blocked':
    'Your Agent Operation Policy blocks a kind of operation named in this plan, so the whole plan was refused and nothing was changed.',
  'agent-plan-step-policy-review-required':
    'Your Agent Operation Policy asks you to review a kind of operation named in this plan, so the plan was refused and those changes stay reviewed one at a time.',
  'agent-plan-malformed':
    'The plan did not match the form a plan has to take, so it was refused rather than patched up. Nothing was changed.',
  'agent-plan-too-short':
    'A plan has to lay out at least two ordered steps, so this one was refused.',
  'agent-plan-too-long':
    // = AGENT_PLAN_MAX_STEPS_V1 (agentRunProtocol.ts); spelled out to match
    // the "at least two" sibling above.
    'A plan may lay out at most eight ordered steps, so this one was refused rather than trimmed.',
  'agent-unknown-tool':
    'The plan named an operation that plans are not allowed to cover, so it was refused and nothing was changed.',
  'agent-unknown-target':
    'A plan step may target the whole document, the active layer, or nothing at all. This plan named something else, so it was refused.',
  'agent-unknown-operation':
    'A plan step named no operation, a forbidden one, or one its tool does not have, so the plan was refused and nothing was changed.',
  'repeated-refused-plan-proposal':
    'The same plan was refused for the same reason again, so the run stopped. Change the goal, the review timing, or Plan Mode before running again.',
  // IMP15 lane E — provider-free local planner status copy.
  'local-planner-turn-requested':
    'The local planner is choosing one bounded next action on this device. Nothing leaves the browser.',
  'local-planner-refused':
    'The local planner would not take this goal, so it stopped. Nothing left the browser and nothing was changed.',
  'local-agent-completed':
    'The local planner says it is done, judged against the last verified look at the document. Nothing left the browser.',
  'local-agent-needs-user-input':
    'Nothing was changed and nothing left the browser. The local planner needs a clearer outcome or limit — update the goal and prepare a new exact preview.',
  'local-agent-budget-exhausted':
    'The local planner stopped because this run is out of budget. Nothing left the browser.',
  'local-agent-no-safe-action': LOCAL_AGENT_NO_SAFE_ACTION_STATUS_COPY,
  'local-planner-no-safe-action': LOCAL_AGENT_NO_SAFE_ACTION_STATUS_COPY,
  // IMP15 lane A — whole-run rollback receipts.
  'run-rolled-back':
    "The whole run was undone using the editor's own Undo. Every undone change is still in History if you want it back, and the run is closed.",
  'run-rollback-unverified':
    'Undoing the whole run could not be verified, so the document may not be where you expect. Open History and settle it with Undo or Redo before continuing.',
  // IMP18 lane D — step-level rewind receipts.
  'run-rewound-to-checkpoint':
    "The run was rewound to one of its own checkpoints using the editor's own Undo. Earlier changes were kept, every undone change is still in History, and the run is closed.",
  'run-rewind-unverified':
    'The rewind could not be verified, so the document may not be where you expect. Open History and settle it with Undo or Redo before continuing.',
});

// ── 2. Checkpoint status, receipts, and message builders ──

export const AGENT_RESULT_EXAMPLE_SAVING_LABEL_COPY = 'Saving Example…';

/**
 * The checkpoint status line's closed vocabulary.
 *
 * IMP31 item 12. These ~24 sentences lived as literals inside
 * `AgentRunWorkspace.tsx`, which put them out of reach of anyone maintaining
 * the product voice, and let three of them exist as hand-copies that a rewrite
 * would have silently desynchronised.
 *
 * They are a **sibling** of `STATUS_COPY`, not new keys in it, for two reasons.
 * `STATUS_COPY` is keyed by run status codes — the values `setStatusCode` and
 * `addTimeline` emit, that `statusMessage` renders into the status panel, the
 * receipt tail, the timeline and the authority notice — and its key set is
 * pinned to closed protocol enums by the parity tests in
 * `copy.repair.policy.test.ts` (which enumerates keys by prefix) and
 * `copy.policy.test.ts`. Mixing in codes the run protocol can never emit would
 * both break that pinning and make the fallthrough humanizer in `statusMessage`
 * reachable for a vocabulary that has nothing to do with it. These codes name
 * outcomes of a person's direct action on the surface — keep, revert,
 * checkpoint, export, discard — and address exactly one element.
 */
export type CheckpointStatusCodeV1 =
  | 'active-document-switched'
  | 'checkpoint-bindings-mismatch'
  | 'checkpoint-saving'
  | 'checkpoint-saved'
  | 'checkpoint-saved-earlier-progress'
  | 'checkpoint-save-refused'
  | 'checkpoint-save-failed'
  | 'checkpoint-missing'
  | 'checkpoint-resumed-redacted'
  | 'checkpoint-resumed-with-goal'
  | 'keep-result-ineligible'
  | 'result-kept-memory-off'
  | 'result-kept-example-saving'
  | 'result-kept-example-saved'
  | 'result-kept-example-ineligible'
  | 'result-kept-example-save-failed'
  | 'revert-unavailable-history-moved'
  | 'revert-unverified'
  | 'repair-revert-refused'
  | 'repair-attempt-undone'
  | 'deferred-undo-unavailable-history-moved'
  | 'deferred-result-undone'
  | 'candidates-unavailable'
  | 'candidate-sheet-discarded'
  | 'export-request-removed'
  | 'export-download-requested'
  | 'export-download-uncertain'
  | 'export-request-unprepared'
  | 'goal-locked-by-live-run';

/**
 * The standing clause for a live run's lock, shared by the transient checkpoint
 * reaction and the Ask region's own persistent sentence so the two cannot drift.
 */
export const AGENT_GOAL_LOCKED_BY_LIVE_RUN_COPY =
  'A run is going. The goal and these choices stay locked until it ends or you Stop it.';

export const AGENT_CHECKPOINT_REPLACEMENT_COPY = Object.freeze({
  save: 'Save Checkpoint to Jobs',
  replace: 'Save New Recovery Checkpoint',
  missing: 'The saved checkpoint is missing. Save a new recovery checkpoint explicitly to keep this open run’s current recovery progress. Your document edits stay unchanged.',
  pending: 'Saving a new recovery checkpoint… Automatic saving and Park cannot replace the missing record.',
  consumed: 'This replacement attempt did not confirm complete saved coverage. It will not be retried automatically. Keep this run open and review Jobs before deciding how to recover.',
  unavailable: 'A new recovery checkpoint can be saved only while this run is at a safe boundary and the previous checkpoint writer has settled.',
});

/**
 * Each sentence leads with what happened to the person's image, then what that
 * means, then what to do next. What was *checked* and what was merely
 * *attempted* stay distinguishable in words: a revert that passed its history
 * fences says so, and one that did not says the state is uncertain rather than
 * claiming it was put back.
 */
export const CHECKPOINT_STATUS_COPY: Readonly<
  Record<CheckpointStatusCodeV1, string>
> = Object.freeze({
  'active-document-switched':
    "You switched documents, so the previous run was cleared. Anything it already changed is still in the other document's History. Prepare a new exact preview to run against this one.",
  'checkpoint-bindings-mismatch':
    'The checkpoint was not continued and nothing was changed. It was saved against a different goal, exact source, catalog, or engine than the one you just reviewed. It is still in Jobs, unchanged — re-enter the matching goal and prepare a preview of the same source.',
  'checkpoint-saving': 'Saving a local recovery checkpoint…',
  'checkpoint-saved':
    'The recovery checkpoint in Jobs covers the progress confirmed at this safe boundary. Saving it made no additional change to your document. Continuing it later always starts with a fresh reviewed preview and consent.',
  'checkpoint-saved-earlier-progress':
    'An earlier safe boundary was saved in Jobs. Newer progress is still here and has not been confirmed saved. Keep this tab open until a current recovery checkpoint is confirmed. Saving the checkpoint made no additional change to your document; continuing it later requires a fresh reviewed preview and consent.',
  // Two ways for one write to not happen: the local store declined it, or it
  // threw. The person's next move is the same, so only the reason clause
  // differs — but a shared sentence would hide which one occurred in a log.
  'checkpoint-save-refused':
    'The recovery checkpoint was not saved: the local Jobs store turned the write down. The save attempt made no additional change to your document and the run is still here, but closing this tab now would lose its progress.',
  'checkpoint-save-failed':
    'The recovery checkpoint could not be saved. The save attempt made no additional change to your document and the run is still here, but closing this tab now would lose its progress.',
  'checkpoint-missing':
    'The saved recovery checkpoint is missing. Your document edits and this open run remain here. In Run Settings & Privacy, choose Save New Recovery Checkpoint at a safe boundary to save recovery progress again. Automatic saving and Park will not recreate the missing record.',
  'checkpoint-resumed-redacted':
    "Your document was not changed. Only the interrupted run's redacted progress was loaded — no goal text, no proposal, and no permission to change anything came back with it. Re-enter the matching goal and prepare a new exact source preview to carry on.",
  // AX9: the rehydrating sibling of the sentence above. The run itself still
  // does not come back — only the person's own locally saved goal text does,
  // as a draft, and the fresh preview and consent stand exactly as before.
  'checkpoint-resumed-with-goal':
    'Your document was not changed, and the run itself did not come back — no proposal, and no permission to change anything. Only your own goal text, saved on this device, was drafted back into the goal box so you do not have to retype it. Prepare a new exact source preview and give consent again to carry on.',
  'keep-result-ineligible':
    'Your document was not changed. It has moved on since that result, so the result can no longer be kept as a local outcome example and nothing was saved.',
  'result-kept-memory-off':
    'The edit stays in your document. Local outcome memory is off, so nothing was recorded about it.',
  'result-kept-example-saving':
    'The edit stays in your document. Saving the local planning example…',
  'result-kept-example-saved':
    'The edit stays in your document, and a privacy-safe example was saved on this device. It records the kind of edit, never your image or your goal text.',
  'result-kept-example-ineligible':
    'The edit stays in your document. This edit is not eligible for a local outcome example, so nothing was recorded.',
  'result-kept-example-save-failed':
    'The edit stays in your document and is unaffected. The privacy-safe outcome example could not be saved, so nothing was recorded.',
  'revert-unavailable-history-moved':
    "Nothing was undone. History no longer holds the exact reviewed state this revert was checked against, so Agent Run left it alone. Step back with the editor's own Undo if you want to.",
  // The revert ran and its history fences did not hold. Saying the document is
  // uncertain is the whole content of this message; "could not be verified"
  // read as a process complaint rather than a fact about the image.
  'revert-unverified':
    'Undo ran, but the editor could not prove the document is exactly as it was, so what is on screen now is uncertain. Open History and check the last few steps before you continue.',
  'repair-revert-refused':
    'Nothing was undone. The exact one-use checkpoint proof for this repair was no longer available, so no edit allowance was returned and the run is closed.',
  'repair-attempt-undone':
    "The edit was undone, and the revert was checked against History. The run's edit allowance was returned and the run is still open — prepare a fresh exact preview and consent to let it try a different approach.",
  'deferred-undo-unavailable-history-moved':
    'Nothing was undone. This deferred edit is no longer the most recent step in History, so it cannot be undone on its own. Undo the later deferred edits first, or open History and step back there.',
  'deferred-result-undone':
    'That deferred edit was undone and the document is back to the step before it. The run it came from is now closed, and any other deferred edits still need Keep or Undo from you.',
  'candidates-unavailable':
    'Your document was not changed. The local comparison could not be built for it, so there is nothing to compare. Try again, or adjust the layer yourself in the editor.',
  'candidate-sheet-discarded':
    'The comparison was discarded and your document is unchanged. Generate a new local comparison when you want to compare again.',
  'export-request-removed':
    'You turned down the export request. No download was requested. Your document was not changed.',
  'export-download-requested':
    "The download was handed to your browser. Whether it reaches your disk is the browser's decision, so check your downloads to confirm it saved.",
  'export-download-uncertain':
    'The browser download could not be confirmed. Check your browser’s downloads before trying again. No automatic retry will occur.',
  'export-request-unprepared':
    'The export could not be prepared, so no download was requested. Your document was not changed.',
  'goal-locked-by-live-run':
    `The goal was not replaced. ${AGENT_GOAL_LOCKED_BY_LIVE_RUN_COPY} Draft a new goal from history after that.`,
});

/**
 * The one checkpoint status that carries a value. It is a function rather than
 * a table entry so the percentage cannot drift out of the sentence, and it
 * closes on the same "Undo is available" ending `localMutationDetail` uses for
 * every other applied edit.
 */
export function candidateOpacityAppliedMessage(opacity: number): string {
  return `Set the active layer to ${Math.round(opacity * 100).toString()}% opacity. That is one local edit, and Undo is available.`;
}

/**
 * The run receipt handoff's feedback line — a different element from the
 * checkpoint status, so a separate table, exactly as `STREAM_STAGE_COPY` and
 * `PROPOSAL_PREVIEW_COPY` are separated by the surface they address.
 *
 * These four sentences are deliberately left at their existing wording:
 * `AgentRunHistoryPanel.tsx` carries a byte-identical hand-copy of all four
 * (its own `setFeedback` calls) and `docs/manual/agent-run.md` quotes two of
 * them. Rewriting here alone would make the two receipt surfaces disagree —
 * the exact defect this lift exists to prevent. Point the history panel at this
 * table first, then the copy owner can rewrite all four in one place.
 */
export type ReceiptFeedbackCodeV1 =
  | 'receipt-copied'
  | 'receipt-copy-failed'
  | 'receipt-download-requested'
  | 'receipt-download-failed';

export const RECEIPT_FEEDBACK_COPY: Readonly<
  Record<ReceiptFeedbackCodeV1, string>
> = Object.freeze({
  'receipt-copied': 'Run receipt copied locally.',
  'receipt-copy-failed':
    'Could not copy the run receipt. You can download it instead.',
  'receipt-download-requested':
    'Run receipt download requested. Confirm it saved.',
  'receipt-download-failed': 'Could not download the run receipt.',
});

export function fixedFailureCode(error: unknown): string {
  if (
    error instanceof AgentCompanionFailureError ||
    isAgentCompanionFailureError(error)
  )
    return error.code;
  return 'local-action-failed';
}

const LOCAL_PLANNER_STATUS_COPY: Readonly<Record<string, string>> = Object.freeze({
  'exact-preview-prepared':
    'The exact preview is ready. Review what the on-device planner will use, then approve the next turn. Nothing leaves this browser.',
  'exact-preview-unavailable':
    'The exact preview could not be prepared, so the on-device planner has nothing current to inspect. Prepare it again.',
  'invalid-request':
    'The local turn did not pass its safety check. Nothing left this browser and nothing changed. Prepare a new exact preview and try again.',
  'invalid-response':
    'The document was not changed. The on-device planner’s result did not pass validation, so it was discarded. Prepare a new exact preview to try again.',
  'invalid-plan':
    'The on-device planner could not produce a valid plan, so nothing ran. Rephrase the goal and prepare a new exact preview.',
  'stale-response':
    'The document was not changed. The planner’s result no longer matches the preview it inspected, so it was discarded. Prepare a new exact preview.',
  'provider-turn-requested':
    'The on-device planner is choosing one bounded next action. Nothing leaves this browser.',
  'local-inspection-unavailable':
    'The on-device planner could not read the requested image measurement, so it stopped after one local check. Nothing changed and nothing left this browser. Check that the canvas is rendering and contains visible pixels, then prepare a new exact preview.',
  'visual-check-required':
    'Checking the result needs a fresh local picture of the document. Prepare a new exact preview and review it to continue.',
  'local-region-review-required':
    'This goal needs you to mark the regions yourself and choose how to treat them. Agent Run did not select or change any area of the image.',
  'stop-requested':
    'Stopping. Nothing new will start and any late result is discarded, though an action already running may finish first.',
});

/**
 * AX8 — the BYO-key sibling of `LOCAL_PLANNER_STATUS_COPY`, selected only when
 * the run's source is one of the ADR 0046 browser providers.
 *
 * `STATUS_COPY`'s transport-failure sentences were written for the loopback
 * Gemini companion, and on a BYO-key run every clause of them can be wrong:
 * the wrong company for an OpenAI run, a "temporarily unavailable" cause that
 * a mistyped key makes permanent, and "wait" advice that can never help. A
 * setup error was reading as an agent failure, verbatim, in shipped copy.
 *
 * These entries are honest about what the app can and cannot tell. 401, 403,
 * 404, 5xx, and an offline fetch all collapse onto `provider-unavailable`
 * (ADR 0046 §3 freezes that taxonomy), so the copy says "the most common
 * cause" and never claims the key IS wrong. Each entry is a function of the
 * recipient so one sentence can never name the other company.
 */
const BYO_KEY_STATUS_COPY: Readonly<
  Record<string, (recipient: string) => string>
> = Object.freeze({
  'provider-unavailable': (recipient: string) =>
    `The document was not changed and nothing more will be sent. The request to ${recipient} was refused or did not arrive. The most common cause is the stored key — check that it is the right key for ${recipient} and that it is still active, then Forget it, paste it again, and arm a new run.`,
  'provider-request-failed': (recipient: string) =>
    `The document was not changed. ${recipient} did not finish the request, and no further request will be made automatically. Check the stored key and your connection, then prepare a new exact preview to try again.`,
  timeout: (recipient: string) =>
    `The document was not changed. ${recipient} did not answer in time, and no further request will be made automatically. Check your connection, then prepare a new exact preview to try again.`,
  // AX12 — the normalizer codes AX8's audit found still naming Gemini inline
  // on a BYO-key run. Same seam, same rule: each sentence is a function of the
  // recipient, so it can never name the other company.
  'invalid-response': (recipient: string) =>
    `The document was not changed. ${recipient}’s response could not be validated, so it was discarded. Prepare a new exact preview to try again.`,
  'invalid-plan': (recipient: string) =>
    `${recipient} could not produce a valid plan, so nothing ran. Rephrase the goal and prepare a new exact preview.`,
  'stale-response': (recipient: string) =>
    `The document was not changed. ${recipient}’s response no longer matches the preview it was sent, so it was discarded. Prepare a new exact preview.`,
  'provider-turn-requested': (recipient: string) =>
    `Waiting for ${recipient} to propose one bounded next action…`,
  // IMP62 B2 — the two remaining data-recipient claims. Stop and the
  // needs-input terminal are shared by both browser providers, so neither may
  // fall through to the companion-era Google/Gemini sentence.
  'stop-requested': (recipient: string) =>
    `Stopping. Nothing new will start and any late results are thrown away, though an action already running may finish first. Anything already sent to ${recipient} cannot be taken back.`,
  'agent-needs-user-input': (recipient: string) =>
    `Nothing more was changed. ${recipient} needs a clearer outcome or limit — update the goal and prepare a new exact preview. Anything already sent to ${recipient} cannot be taken back.`,
  'agent-completed': (recipient: string) =>
    `${recipient} says it is done, judged against the last verified look at the document.`,
  'agent-budget-exhausted': (recipient: string) =>
    `${recipient} stopped because this run is out of budget.`,
  'agent-no-safe-action': (recipient: string) =>
    `${recipient} found no safe next action.`,
});

/**
 * AX12 — the BYO-key sibling of `STREAM_STAGE_COPY`, one entry per stage that
 * names the company mid-turn. `validating` has no entry because that stage
 * happens on this device and its sentence already says so. Keyed by the
 * compact short label — these are status chrome, the surface the short label
 * exists for — which also keeps a `gemini-browser` run byte-identical to the
 * shipped companion copy.
 */
const BYO_KEY_STREAM_STAGE_COPY: Readonly<
  Partial<Record<AgentTurnStreamStageV1, (shortLabel: string) => string>>
> = Object.freeze({
  preparing: (shortLabel: string) =>
    `Preparing one bounded turn for ${shortLabel}…`,
  'request-sent': (shortLabel: string) => `Request sent to ${shortLabel}…`,
  'provider-response': (shortLabel: string) =>
    `Receiving ${shortLabel}'s response…`,
});

/**
 * The stream-stage sentence for one run source. Everything that is not an
 * ADR 0046 browser-provider source falls through to the shipped
 * `STREAM_STAGE_COPY` byte-identically.
 */
export function streamStageMessage(
  stage: AgentTurnStreamStageV1,
  options: Readonly<{ runSource?: AgentRunSourceV1 }> = {},
): string {
  const { runSource } = options;
  if (runSource !== undefined && isAgentBrowserProviderSourceV1(runSource)) {
    const byoKeyCopy = BYO_KEY_STREAM_STAGE_COPY[stage];
    if (byoKeyCopy) return byoKeyCopy(agentRunProviderShortLabelV1(runSource));
  }
  return STREAM_STAGE_COPY[stage];
}

export function statusMessage(
  code: string,
  options: Readonly<{ runSource?: AgentRunSourceV1 }> = {},
): string {
  const localCopy = LOCAL_PLANNER_STATUS_COPY[code];
  if (options.runSource === 'local-planner' && localCopy) return localCopy;
  const { runSource } = options;
  if (runSource !== undefined && isAgentBrowserProviderSourceV1(runSource)) {
    const byoKeyCopy = BYO_KEY_STATUS_COPY[code];
    if (byoKeyCopy)
      return byoKeyCopy(agentRunProviderRecipientLabelV1(runSource));
  }
  if (STATUS_COPY[code]) return STATUS_COPY[code];
  if (localPlannerRefusalExplanation(code) !== null)
    return AGENT_LOCAL_PLANNER_REFUSAL_STATUS_COPY;
  if (
    code === 'agent-completed' ||
    code === 'agent-needs-user-input' ||
    code === 'agent-budget-exhausted' ||
    code === 'agent-no-safe-action'
  ) {
    const outcome = code.slice('agent-'.length);
    if (outcome === 'completed') return AGENT_COMPLETED_STATUS_COPY;
    if (outcome === 'needs-user-input')
      return 'Nothing more was changed. Gemini needs a clearer outcome or limit — update the goal and prepare a new exact preview. Anything already sent to Google cannot be taken back.';
    if (outcome === 'budget-exhausted')
      return 'Gemini stopped because this run is out of budget.';
    return 'Gemini found no safe next action.';
  }
  if (code.startsWith('capability-gap-')) {
    return (
      CAPABILITY_GAP_COPY[code.slice('capability-gap-'.length)] ??
      'Agent Run has no tool for that. Rephrase it as an edit it supports, or make the change yourself in the editor.'
    );
  }
  if (code.startsWith('stale-') || code === 'stale-local-document-object')
    return 'The document or the list of available commands changed, so this turn is out of date. Prepare a new exact preview.';
  return code.replace(/[_-]/g, ' ');
}

export function localMutationDetail(
  proposal: Extract<AgentProposalV1, { kind: 'tool-call' }>,
): string {
  if (proposal.tool === 'gimpshop.set_layer_properties')
    return AGENT_LAYER_PROPERTIES_MUTATION_DETAIL_COPY;
  if (proposal.tool === 'gimpshop.manage_effect') {
    const action =
      typeof proposal.args.action === 'string'
        ? proposal.args.action
        : 'managed';
    const op =
      typeof proposal.args.op === 'string'
        ? proposal.args.op.replace(/-/g, ' ')
        : 'effect';
    return `${action.slice(0, 1).toUpperCase()}${action.slice(1)} ${op}. Undo is available.`;
  }
  if (proposal.tool === 'gimpshop.manage_selection') {
    const operation =
      typeof proposal.args.operation === 'string'
        ? proposal.args.operation.replace(/-/g, ' ')
        : 'selection';
    return `Updated selection with ${operation}. Undo is available.`;
  }
  if (proposal.tool === 'gimpshop.manage_layer_stack') {
    const action =
      typeof proposal.args.action === 'string'
        ? proposal.args.action.replace(/-/g, ' ')
        : 'layer stack';
    return `Updated layer stack: ${action}. Undo is available.`;
  }
  if (proposal.tool === 'gimpshop.transform_raster_layer') {
    const operation =
      proposal.args.operation === 'flip-horizontal'
        ? 'horizontally'
        : 'vertically';
    return `Flipped the active raster layer ${operation}. Undo is available.`;
  }
  const steps = Array.isArray(proposal.args.steps) ? proposal.args.steps : [];
  const step = steps[0];
  const action =
    step &&
    typeof step === 'object' &&
    'action' in step &&
    typeof step.action === 'string'
      ? ACTION_LABELS.get(step.action)
      : null;
  return action
    ? `Applied ${action}. Undo is available.`
    : 'Applied one reversible change. Undo is available.';
}

export function agentRunCompletedDocumentChangesSentenceV1(
  count: number,
): string {
  return `${countNoun(count, 'document change')} completed.`;
}

export function receiptHeading(entry: TimelineEntry): string {
  if (entry.outcome === 'failed') return 'Needs Attention';
  if (entry.outcome === 'rejected') return 'Stopped Safely';
  if (entry.code === 'agent-plan-declaration-capped')
    return 'Plan Mode Unavailable';
  if (entry.outcome === 'skipped') return 'Skipped';
  if (entry.code === 'exact-preview-prepared') return 'Preview Ready';
  if (entry.code === 'local-mutation-applied') return 'Applied — Review Result';
  if (
    entry.code === 'visual-check-required' ||
    entry.code === 'final-preview-prepared-locally'
  )
    return 'Review Required';
  if (entry.code === 'local-read-complete') return 'Local Check Complete';
  if (entry.code === 'local-region-review-opened') return 'Local Review Opened';
  if (entry.code === 'local-region-review-settled') return 'Run Continued';
  if (entry.code === 'local-region-review-cancelled') return 'Review Left';
  return 'Run Update';
}

// ── 3. Provider recipients, transfer, and consent sentences ──

export function agentRunAutomaticSourceSentence(effectiveLabel: string): string {
  return effectiveLabel
    ? `Chosen automatically: ${effectiveLabel}.`
    : 'Chosen automatically.';
}

/**
 * ADR 0046 — the company that actually receives this run's bytes.
 *
 * Every consent sentence, acknowledgement checkbox, and "nothing was sent"
 * reassurance has to name the real recipient. Before the BYO-key sources
 * existed there was only one, so the name was written inline in each place;
 * with two, an inline name is a consent surface that can be wrong, which is
 * strictly worse than one that is vague. This is the single source those sites
 * read, so adding a vendor updates all of them at once.
 *
 * The local planner has no recipient at all and must never be passed here — its
 * copy states that nothing leaves the device, which is a different claim than
 * "sent to nobody in particular".
 */
export function agentRunProviderRecipientLabelV1(
  runSource: AgentRunSourceV1,
): string {
  return runSource === 'openai-browser' ? 'OpenAI' : 'Google Gemini';
}

type AgentRunConsentBudgetCopyV1 = Readonly<
  Pick<AgentRunBudgetV1, 'maxMutations' | 'maxTurns'>
>;

/** Provider-transfer and authority copy rendered by the Agent Run review surfaces. */
export const AGENT_RUN_LOCAL_PLANNER_TRANSFER_COPY =
  'The local planner runs entirely in this browser: this exact preview, your goal, and observations are used only on this device. No network request is made and nothing is sent to any provider.';
export const AGENT_RUN_HOSTED_TRANSFER_COPY =
  'Interactive S sends your displayed goal text, provider-safe observations, bounded progress receipts, and this exact preview to Google Gemini through the GIMPshop hosted service for this reviewed segment. The service holds the provider key; this browser never does. Do not send sensitive imagery.';
export function agentRunDirectProviderTransferSentenceV1(
  recipientLabel: string,
  directFromBrowser: boolean,
): string {
  return (
    `Interactive S sends ${recipientLabel} this exact preview, your displayed goal, provider-safe observations, and bounded progress receipts for this reviewed segment.` +
    (directFromBrowser
      ? ' The request goes directly from this browser, billed to your stored API key.'
      : '') +
    ' Do not send sensitive imagery.'
  );
}

export function agentRunLocalPlannerConsentSentenceV1(
  budget: AgentRunConsentBudgetCopyV1,
): string {
  return `I approve running the deterministic local planner against this reviewed exact preview for a segment of up to ${countNoun(budget.maxTurns, 'turn')} and ${countNoun(budget.maxMutations, 'edit')}. Nothing leaves the browser, and review is required after every edit.`;
}

export function agentRunHostedConsentSentenceV1(
  budget: AgentRunConsentBudgetCopyV1,
): string {
  return `I approve Interactive S sending this exact preview, the displayed goal text, provider-safe observations, and bounded run progress to Google Gemini through the hosted service for this segment of up to ${countNoun(budget.maxTurns, 'turn')} and ${countNoun(budget.maxMutations, 'edit')}. Review is required after every edit.`;
}

export function agentRunDirectProviderConsentSentenceV1(
  recipientLabel: string,
  budget: AgentRunConsentBudgetCopyV1,
): string {
  return `I approve Interactive S sending this exact preview, the displayed goal, provider-safe observations, and bounded run progress to ${recipientLabel} for this segment of up to ${countNoun(budget.maxTurns, 'turn')} and ${countNoun(budget.maxMutations, 'edit')}. Review is required after every edit.`;
}

export const AGENT_RUN_LOCAL_PLANNER_CONSENT_DETAIL_COPY =
  'This run makes no network request: the goal, preview, observations, and progress stay on this device. A fresh visual preview always requires fresh review. This does not grant edit, region, treatment, or UI authority.';
export function agentRunProviderConsentDetailSentenceV1(
  recipientLabel: string,
): string {
  return `Until a new exact preview is prepared, the goal is edited, you Stop, or this run ends, later turns may send the displayed goal, provider-safe observations, and sanitized progress receipts. If you type mid-run feedback on a proposal, your typed feedback text leaves the device to ${recipientLabel} within this consented segment and consumes one turn. A fresh visual preview always requires fresh consent. This does not grant edit, region, treatment, or UI authority.`;
}

export function agentRunProposalFeedbackDetailSentenceV1(
  recipientLabel = '',
): string {
  const recipient = recipientLabel.trim() || 'this run’s provider';
  return `Steers the next turn instead of starting over. Your typed feedback text leaves the device to ${recipient} within this consented segment. It consumes one turn and grants no edit authority.`;
}

export function agentRunLocalSegmentConsentSentenceV1(
  editAllowance: number,
): string {
  return `Keep using reviewed previews on this device for the next ${editAllowance.toString()} ${editAllowance === 1 ? 'edit' : 'edits'} in this segment. Nothing leaves the browser; each edit still needs your Keep or Undo.`;
}

export function agentRunProviderSegmentConsentSentenceV1(
  recipientLabel: string,
  editAllowance: number,
): string {
  return `Keep sending bounded previews to ${recipientLabel} for the next ${editAllowance.toString()} ${editAllowance === 1 ? 'edit' : 'edits'} in this segment, without asking again. Each edit still needs your Keep or Undo.`;
}

export const AGENT_RUN_SEGMENT_CONSENT_DETAIL_COPY =
  'Revoke at any time from the chip near the top of this panel. Reaching the count returns to asking on every preview, with no further gesture from you.';
export const AGENT_RUN_LOCAL_FINAL_REVIEW_COPY =
  'Local-only final review. These preview bytes were not sent to any provider. Review the result and use Undo if you do not want to keep this local edit.';
export const AGENT_RUN_LOCAL_PREVIEW_USE_COPY =
  'This exact preview stayed on this device. The on-device planner used it locally; nothing was sent to any provider.';
export function agentRunProviderDispatchSentenceV1(
  recipientLabel: string,
): string {
  return `Provider dispatch began for this bounded turn. These preview bytes were sent or may have been sent to ${recipientLabel}.`;
}

export const AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY =
  'Keep using reviewed previews on this device while this plan runs';
export const AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_COPY =
  'Keep sharing bounded previews while this plan runs';
export const AGENT_PLAN_LOCAL_PREVIEW_CONSENT_DETAIL_COPY =
  'A review after an edit may use the current image, the pre-edit image, a change heatmap, and any requested close-up crop locally; nothing leaves this browser, and together they count as one reviewed preview.';
export const AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_DETAIL_COPY =
  'A review after an edit may send the current image, the pre-edit image, a change heatmap, and any requested close-up crop; together they count as one shared preview.';

export const AGENT_PLAN_LOCAL_PREVIEW_CONSENT_CHIP_LABEL =
  'Using reviewed previews on this device while this plan runs';
export const AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_CHIP_LABEL =
  'Sharing previews while this plan runs';
export const AGENT_PLAN_LOCAL_PREVIEW_CONSENT_CHIP_COPY =
  'Using previews on this device · Stop';
export const AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_CHIP_COPY =
  'Sharing previews · Stop';
export const AGENT_PLAN_LOCAL_PREVIEW_CONSENT_STOP_LABEL =
  'Stop using reviewed previews';
export const AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_STOP_LABEL =
  'Stop sharing previews';

export function agentRunSegmentConsentChipLabelV1(
  localPlanner: boolean,
  remaining: number,
): string {
  const noun = remaining === 1 ? 'edit' : 'edits';
  return localPlanner
    ? `Using reviewed previews on this device · ${remaining.toString()} ${noun} left`
    : `Sharing previews · ${remaining.toString()} ${noun} left`;
}

export function agentRunSegmentConsentChipCopyV1(
  localPlanner: boolean,
  remaining: number,
): string {
  return localPlanner
    ? `Using previews on this device · ${remaining.toString()} left · Stop`
    : `Sharing previews · ${remaining.toString()} left · Stop`;
}

export const AGENT_SEGMENT_LOCAL_PREVIEW_CONSENT_STOP_LABEL =
  'Stop using reviewed previews for this segment';
export const AGENT_SEGMENT_PROVIDER_PREVIEW_CONSENT_STOP_LABEL =
  'Stop sharing previews for this segment';

export const AGENT_RUN_SEGMENT_SOURCE_CHANGED_COPY =
  'The run source is different from the previous segment’s, so continuing was stopped before anything was sent. Start the run again to use the source now selected, or switch back first.';
export const AGENT_LOCAL_REGION_REVIEW_NOT_SENT_COPY =
  'This goal requires Local Region Review; nothing was sent to Gemini';

export function agentPlanApprovalAuthoritySentenceV1(
  stepCount: number,
): string {
  return `The agent described ${countNoun(stepCount, 'ordered step')} before changing anything. Approving authorizes only these listed steps and replaces the ordinary segment allowance with this plan’s bounded allowance. It grants no new tools or targets, and every change still takes its own checkpoint and exact review — now or at the milestone.`;
}

export function agentPlanAllowanceSentenceV1(budget: {
  readonly mutationsRemaining: number;
  readonly turnsRemaining: number;
  readonly visualsRemaining: number;
}): string {
  return `This approval authorizes ${countNoun(budget.mutationsRemaining, 'listed edit')}. The segment has up to ${countNoun(budget.turnsRemaining, 'turn')} and ${countNoun(budget.visualsRemaining, 'visual check')} remaining.`;
}

export function agentPlanBudgetSentenceV1(budget: {
  readonly mutationSteps: number;
  readonly requiredTurns: number;
}): string {
  return `Plan budget: ${countNoun(budget.requiredTurns, 'turn')} for ${countNoun(budget.mutationSteps, 'editing step')}.`;
}

export const AGENT_PLAN_NO_DIRECTION_PREDICTION_COPY =
  'No reliable direction predicted; review the result after this edit.';
export const AGENT_PLAN_PREDICTION_NOTE_COPY =
  'Predictions guide review; they do not guarantee the result or approve an edit.';

export function agentPlanReviewTimingSentenceV1(
  mutationStepCount: number,
): string {
  const mutationSummary =
    mutationStepCount === 0
      ? 'None of these steps changes the document.'
      : mutationStepCount === 1
        ? 'One of these steps changes the document, and it is reversible.'
        : `${mutationStepCount.toString()} of these steps change the document, and each is reversible.`;
  return `${mutationSummary} If the agent departs from this order, plan approval is dropped. Later proposals follow the run’s current permissions and remaining limits.`;
}

export function agentPlanEditedScopeSentenceV1({
  droppedCount,
  editedStepCount,
  proposedStepCount,
}: {
  readonly droppedCount: number;
  readonly editedStepCount: number;
  readonly proposedStepCount: number;
}): string {
  return `This approval covers ${editedStepCount.toString()} of the agent’s ${countNoun(proposedStepCount, 'proposed step')}; ${countNoun(droppedCount, 'step')} ${droppedCount === 1 ? 'is' : 'are'} excluded. Later proposals follow the run’s permissions and remaining limits.`;
}

export const AGENT_PLAN_UNSERVED_SCOPE_COPY =
  'Approving runs only the listed steps. Nothing here is queued, guessed, or done for you.';

export const AGENT_PROPOSAL_EXACT_VALUES_AUTHORITY_COPY =
  'These exact bounded local values will be checked again before this reversible edit can run.';
export const AGENT_PLANNING_EXAMPLE_OPT_IN_LABEL_COPY =
  'Save a local planning example';
export const AGENT_PLANNING_EXAMPLE_OPT_IN_DETAIL_COPY =
  'Optional and off by default. Stores only closed local capability/action classifications and fixed result counts for future local planning; never your goal, provider text, document IDs, pixels, previews, or receipts.';
export const AGENT_REPAIR_PREAUTHORIZATION_OPT_IN_LABEL_COPY =
  'Undo automatically if this misses the prediction above';
export const AGENT_REPAIR_PREAUTHORIZATION_OPT_IN_DETAIL_COPY =
  'Optional and off by default. If this misses the prediction above, the edit is undone and the planner tries once more — the new attempt still comes back to you for review. Applies to this one proposal only and never carries over.';

export const AGENT_PROPOSAL_CONFIDENCE_AUTHORITY_COPY =
  'A guess from local evidence only; it approves nothing and blocks nothing.';
export const AGENT_RUN_DECISION_REGION_SUMMARY_COPY =
  'Every edit is reviewable and reversible from here.';
export const AGENT_DIFF_COMPARISON_DETAIL_COPY =
  'Local before/after comparison of this edit. Rendered on this device; nothing here is sent anywhere.';
export const AGENT_COMPLETED_STATUS_COPY =
  'Gemini says it is done, judged against the last verified look at the document.';
export const AGENT_LAYER_PROPERTIES_MUTATION_DETAIL_COPY =
  "Changed one layer's visibility, opacity, or blend mode. The layer was named by an opaque handle, never by its contents. Undo is available.";

export const AGENT_BROWSER_PROVIDER_KEY_AUTHORITY_COPY =
  'A key you paste here stays on this device, in the same client-only storage as your projects. It is never written into a project file, a recipe, a receipt, an export, or a backup, and it travels only to the provider you chose. Storing one lets you pick that source; each run still asks before it spends the key.';
export const AGENT_BROWSER_PROVIDER_KEY_FORGET_FAILED_COPY =
  'The provider key was not forgotten. The local key store could not complete that request, so the key may still be stored on this device. Try Forget again. If it still fails, revoke the key with the provider before using or sharing this browser.';

export function agentBrowserProviderArmSentenceV1(
  recipientLabel: string,
  maxTurns: number,
): string {
  return `Send this run to ${recipientLabel} using my stored key, for up to ${countNoun(maxTurns, 'turn')}. Each turn sends the displayed goal and bounded observations; every edit still needs my review here.`;
}

export function agentBrowserProviderSpendSentenceV1({
  maxProviderRequests,
  maxProviderRequestsPerTurn,
  maxTurns,
  recipientLabel,
}: {
  readonly maxProviderRequests: number;
  readonly maxProviderRequestsPerTurn: number;
  readonly maxTurns: number;
  readonly recipientLabel: string;
}): string {
  return `This run can send at most ${countNoun(maxProviderRequests, 'request')} to ${recipientLabel} — up to ${countNoun(maxTurns, 'turn')}, and up to ${countNoun(maxProviderRequestsPerTurn, 'request')} in a turn when a reply has to be corrected. Each request can carry the goal, a bounded observation, and the consented preview images. These are request counts, never a cost or a price: GIMPshop Web cannot see what your provider charges for them.`;
}

export const AGENT_AUTHORITY_PROFILE_LOCKED_COPY =
  'Authority profiles are temporarily unavailable while a bounded action or exact recovery holds the execution lease.';

export const AGENT_OPERATION_POLICY_UNREADABLE_DETAIL_COPY =
  'Unreadable · reviewing everything';

export function agentOperationPolicyDegradedSentenceV1(
  refusalCode: string,
): string {
  return `Your saved agent operation policy could not be read (${refusalCode}), so every operation is reviewed before it runs and nothing is blocked. Open Agent Operation Policy to repair or reset it.`;
}

export interface AgentRunTransferDetailsCopyV1 {
  readonly firstParagraph: string;
  readonly secondParagraph: string;
}

export const AGENT_RUN_HOSTED_ROUTE_COPY =
  'through the GIMPshop hosted service. The service holds the provider key; this browser never does.';

export const AGENT_PROJECT_L_MUTATION_AUTHORITY_COPY =
  'Project L opens durable Batch Treatment in Jobs. It never grants interactive Agent Run mutation authority.';
export const AGENT_EXPORT_REQUEST_AUTHORITY_COPY =
  'The agent requested one local export. Approving encoding does not request a download; browser destination and persistence stay under your control.';
export const AGENT_EXPORT_REQUEST_PREPARING_COPY =
  'Preparing exact local export preview…';
export function agentExportPreparedArtifactAuthoritySentenceV1(
  filename: string | undefined,
): string {
  return `Exact local artifact prepared for “${filename ?? ''}”. A browser download request is not proof of disk persistence.`;
}
export const AGENT_PROJECT_L_EXECUTION_ROUTE_COPY =
  'Project L is a durable Jobs route. Interactive Gemini and Reviewed Procedure execution are unavailable here. Open Jobs to plan or monitor Batch Treatment.';
export const AGENT_PLAN_STANDING_APPROVAL_REVOKED_COPY =
  'A prediction missed, so the standing approval was withdrawn; each remaining change is reviewed.';
export const AGENT_PROPOSAL_PREVIEW_NO_AUTHORITY_COPY =
  'Previews render locally in a disposable branch that is restored before anything else happens. They apply nothing and consume no run budget.';

// ── 4. CR1 canvas reply: the one chip host ──

/**
 * CR1 — the local-planner canvas reply. The sentence above stays byte-for-byte
 * what provider seats read, because on those seats a disposable branch really
 * does run. None of the copy below may say “above”, “thumbnail”, “branch”, or
 * “restored”: on a live canvas, and in the phone strip, all four are false.
 */
export const AGENT_CANVAS_REPLY_VISUAL_LABEL_COPY = 'Showing on canvas · Not applied';
export const AGENT_CANVAS_REPLY_TRIGGER_COPY = 'Canvas Preview: Showing, Not Applied';
export const AGENT_CANVAS_REPLY_RESHOW_COPY = 'Show on Canvas';
export const AGENT_CANVAS_REPLY_BUSY_COPY = 'Showing proposal on canvas…';
export const AGENT_CANVAS_REPLY_DETAIL_COPY =
  'This is a local, uncommitted view of the exact proposal. Approve is still required.';
export const AGENT_CANVAS_REPLY_FAILURE_COPY =
  'This proposal can’t be shown on the canvas. Nothing changed; review its exact values before approving.';
export const AGENT_CANVAS_REPLY_CLEARED_COPY =
  'Canvas preview closed. The committed document is showing.';
/** `title` and `target` come only from the closed local humanization. */
export function agentCanvasReplyShownSentenceV1(title: string, target: string): string {
  return `Showing ${title} on ${target} on the canvas. Nothing has been applied, and History is unchanged.`;
}
export function agentCanvasReplyAccessibleNameV1(title: string, target: string): string {
  return `Agent preview: ${title} on ${target}. Nothing applied.`;
}
export const AGENT_CANVAS_REPLY_FRAMES_LABEL_COPY = 'Canvas preview frames';
/** CR1's own frame group; later lanes append groups, never replace this one. */
export const AGENT_CANVAS_REPLY_FRAME_GROUP_LABEL_COPY = 'This proposal';
/**
 * The program's verb table, fixed once here so nine lanes cannot invent nine
 * words for the same act.
 *
 * The pre-commit proposal verb is **Approve**, everywhere — the desktop card,
 * the phone strip, and every later lane's primary control over an unapplied
 * proposal. It is the caller-supplied label on the chip host's primary action
 * and it is wired to the one unchanged approval resolver. `Keep` is the
 * POST-commit verdict the app already uses (Keep Result / Keep Edit) and is
 * reserved for CR4; `Cancel` and `Put Back` are reserved for CR5's cancelled
 * queue and CR9's restored Library version. No lane relabels an Approve
 * control.
 */
export const AGENT_CANVAS_REPLY_VERB_KEEP_COPY = 'Keep';
export const AGENT_CANVAS_REPLY_VERB_CANCEL_COPY = 'Cancel';
export const AGENT_CANVAS_REPLY_VERB_PUT_BACK_COPY = 'Put Back';
/** Used when the closed local humanization has no title/target for a proposal. */
export const AGENT_CANVAS_REPLY_FALLBACK_TITLE = 'this edit';
export const AGENT_CANVAS_REPLY_FALLBACK_TARGET = 'the current document';
export const AGENT_CANVAS_REPLY_FRAME_PROPOSAL_COPY = 'Current proposal — not applied';
export const AGENT_CANVAS_REPLY_FRAME_COMMITTED_COPY = 'Committed canvas';
/**
 * CR2b — the plan card's own frame group. CR1's group is labelled "This
 * proposal" and names a proposal that does not exist while a plan is pending,
 * so the plan card registers this group instead of borrowing that copy. It
 * carries the fixed `Committed canvas` option as its release frame, because
 * the host renders one listbox and the person must always be able to get the
 * committed document back from it.
 */
export const AGENT_CANVAS_REPLY_PLAN_FRAME_GROUP_LABEL_COPY = 'Plan';
export const AGENT_CANVAS_REPLY_PLAN_FRAME_STAGED_COPY =
  'Planned result — not applied';
/**
 * The plan card's commit verb, supplied to the peek strip's one primary
 * control. It is the same gesture and the same word as the card's own button
 * (`PlanReviewCard.tsx`), never a new verb: §3.6's table fixes one string per
 * action class, and a plan is approved with `Approve Plan` everywhere.
 */
export const AGENT_CANVAS_REPLY_PLAN_APPROVE_COPY = 'Approve Plan';
export const AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY = 'Back to Review';
export const AGENT_CANVAS_REPLY_APPROVE_COPY = 'Approve';
export const AGENT_CANVAS_REPLY_PEEK_REGION_LABEL_COPY = 'Agent Preview Controls';

// ── 5. CR3 canvas reply: the strength handle ──

/**
 * CR3 — the strength handle.
 *
 * Two rules run through all of it. **Zero is never called "Original."** At 0%
 * the numbers are the operation registry's neutral values and opacity is fully
 * opaque; that is a real, releasable proposal which may visibly differ from the
 * current document, and copy that implied "back to how it was" would be a lie
 * at the exact moment a person is deciding. And **nothing here claims an edit
 * has happened**: every drag, key, and readout sentence ends by saying the
 * opposite, because the whole surface sits one gesture away from applying.
 */
export const AGENT_PROPOSAL_STRENGTH_REGION_COPY = 'Proposal Strength';
export const AGENT_PROPOSAL_STRENGTH_INSTRUCTION_COPY =
  'Drag to choose strength. Release to apply the displayed edit.';
export const AGENT_PROPOSAL_STRENGTH_PLAN_INSTRUCTION_COPY =
  'Drag to choose strength. Release to update the plan. Approve Plan is still required.';
export const AGENT_PROPOSAL_STRENGTH_SLIDER_LABEL_COPY = 'Proposal strength';
export const AGENT_PROPOSAL_STRENGTH_SETTLING_COPY = 'Finishing the displayed strength…';
export const AGENT_PROPOSAL_STRENGTH_ZERO_ENDPOINT_COPY =
  '0% uses this setting’s neutral value. It may differ from the current edit.';
export const AGENT_PROPOSAL_STRENGTH_RESET_SUCCESS_COPY =
  'Usual strength reset to the proposed 100%. Nothing was applied.';
export const AGENT_PROPOSAL_STRENGTH_RESET_FAILURE_COPY =
  'The usual strength could not be reset on this device. Nothing was applied.';
export const AGENT_PROPOSAL_STRENGTH_UNAVAILABLE_COPY =
  'Live strength is unavailable for this document. Compare fixed options instead.';
export const AGENT_PROPOSAL_STRENGTH_STALE_FRAME_COPY =
  'The document changed, so the strength handle closed. Nothing was applied.';
/**
 * Shown while the release is not yet lawful on this seat. It states the missing
 * decision rather than hiding a control that would silently do nothing.
 *
 * CR3d: ADR 0069 (Accepted 2026-09-03) covered the unplanned keyless proposal
 * review, so the only seats left for this sentence are the ones the ADR is
 * deliberately keyless-only about — and those are refused by the identity fence
 * one step earlier, which makes this the second of two layered guards rather
 * than a surface an operator reaches today.
 */
export const AGENT_PROPOSAL_STRENGTH_AUTHORITY_PENDING_COPY =
  'You can preview strength here, but applying a different value still needs the gesture-authorship decision.';
/** The frame group this rail publishes into CR1's one chip-and-listbox host. */
export const AGENT_PROPOSAL_STRENGTH_FRAME_GROUP_LABEL_COPY = 'Strength';
export const AGENT_PROPOSAL_STRENGTH_FRAME_NEUTRAL_COPY = '0% — this setting’s neutral value';
export const AGENT_PROPOSAL_STRENGTH_FRAME_PROPOSED_COPY = '100% — the proposed value';

/** The strip's caller-supplied primary label. It carries the value it applies. */
export function agentProposalStrengthApplyLabelV1(percentText: string): string {
  return `Apply ${percentText}`;
}
export function agentProposalStrengthFrameCurrentLabelV1(percentText: string): string {
  return `${percentText} — showing now`;
}
/** `aria-valuetext`, and the settled readout the release is judged against. */
export function agentProposalStrengthValueTextV1(
  percentText: string,
  exactValues: string,
): string {
  return `${percentText} strength. ${exactValues}. Not applied.`;
}
export function agentProposalStrengthAnnouncementV1(
  percentText: string,
  exactValues: string,
): string {
  return `Previewing ${percentText} strength. ${exactValues}. Not applied.`;
}
export function agentProposalStrengthUsualChipV1(percentText: string): string {
  return `Starting at your usual ${percentText} — Reset`;
}

/**
 * CR3c — the plan card's released-values row.
 *
 * The ADR 0034 second amendment says two things at once about this row, and
 * both are load-bearing. The released values **supersede** the shipped preset
 * ones as the statement of what will run, so the row is relabelled rather than
 * appended to; and the preset values **remain visible as the labelled 100%
 * reference**, so the operator can see what they moved away from. Neither half
 * survives on its own: showing only the preset values would let a commit happen
 * against superseded numbers, and hiding them would erase the reference the
 * released percentage is a percentage OF.
 */
export const AGENT_PLAN_STEP_RELEASED_VALUES_COPY = ' — released values';
export const AGENT_PLAN_STEP_PRESET_REFERENCE_COPY = '100% reference';
export const AGENT_PLAN_STEPS_HEADING_COPY = 'Plan Steps';
export function agentPlanStepReleasedAtV1(percentText: string): string {
  return `released at ${percentText}`;
}

/**
 * The registry-derived rows the rail was displaying at the instant of release,
 * mapped into the plan card's own value-row shape.
 *
 * Presentation only. Nothing downstream reads a number from here: the act that
 * executes comes from the one-use token's sealed released proposal, and this
 * row exists so that no commit can happen while the card's superseded numbers
 * are the only values on screen.
 */
export function agentPlanStrengthReleasedRowsV1(
  values: readonly ProposalStrengthVariantExactValueV1[],
): readonly AgentPresetPlanDisplayValueV1[] {
  return Object.freeze(values.map((value) => Object.freeze({
    name: value.label,
    value: `${value.value.toString()}${typeof value.suffix === 'string' ? value.suffix : ''}`,
  })));
}

// ── 6. CR4 canvas reply: run history and rewind ──

/**
 * CR4 — the run-history frame group, its hold, and its confirmed rewind.
 *
 * Every sentence here describes a *reversal* of work the agent already applied,
 * which is the moment copy is most tempting to soften and most dangerous to get
 * wrong. Three rules hold the wording:
 *
 * - it never says “Undo”. Native Undo is a different act with a different
 *   scope, and borrowing its name would make an agent-scoped rewind read as the
 *   editor-wide one the person already knows;
 * - it never claims a preview it does not have. A missing thumbnail says so
 *   rather than showing a neighbouring frame;
 * - it states the boundary in the frame's own label. Past a hand edit there is
 *   no agent rewind, and that has to be legible before the press, not after it.
 */
export const AGENT_INSTANT_FRAMES_IDLE_LABEL_V1 = 'Instant is on';
export const AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1 = 'Before this window';
export const AGENT_INSTANT_FRAME_THUMBNAIL_UNAVAILABLE_V1 = 'Preview unavailable for this edit.';
export const AGENT_INSTANT_HAND_BOUNDARY_COPY_V1 =
  'Hand edit after this — agent rewind ends here. Native History is still available.';
export const AGENT_INSTANT_REWIND_ACTION_LABEL_V1 = 'Rewind to This Point…';
export const AGENT_INSTANT_REWIND_CONFIRM_LABEL_V1 = 'Rewind to This Point';

/** “1 agent edit · undoable · hold to compare”, and its plural and zero forms. */
export function agentInstantRunHistoryGroupLabelV1(appliedEditCount: number): string {
  if (!Number.isSafeInteger(appliedEditCount) || appliedEditCount <= 0) {
    return AGENT_INSTANT_FRAMES_IDLE_LABEL_V1;
  }
  const noun = appliedEditCount === 1 ? 'agent edit' : 'agent edits';
  return appliedEditCount.toString() + ' ' + noun + ' · undoable · hold to compare';
}

/** What one checkpoint is called, in a frame label and in the confirmation. */
export function agentInstantRunHistoryCheckpointNameV1(checkpointIndex: number): string {
  return checkpointIndex <= 0
    ? AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1
    : 'Agent edit ' + checkpointIndex.toString();
}

/** The second explicit confirmation's question. Never says “Undo”. */
export function agentInstantRewindConfirmationCopyV1(
  removedEditCount: number,
  checkpointLabel: string,
): string {
  const noun = removedEditCount === 1 ? 'agent edit' : 'agent edits';
  return 'Rewind ' + removedEditCount.toString() + ' ' + noun + ' to ' + checkpointLabel
    + '? This ends Instant. You can still use Redo in History.';
}

/**
 * CR4-mount — the two strings the one chip host needs when the run-history
 * group is the ONLY group it is showing (north-star § 11.21).
 *
 * Both exist because the host's own defaults describe a pending proposal, and
 * on this seat there is not one. `AGENT_CANVAS_REPLY_DETAIL_COPY` says the view
 * is uncommitted and that Approve is still required; here the edits are applied
 * and the only decisions left are Keep, compare, and a two-press rewind. Saying
 * the proposal sentence over committed pixels would be the copy defect this
 * program is least able to afford, so the caller supplies its own.
 *
 * Neither string says “Undo” (§ 3.12's first rule) and neither claims a frame
 * is unapplied.
 */
export const AGENT_INSTANT_CANVAS_REPLY_DETAIL_COPY =
  'These agent edits are applied and stay undoable. Choosing a frame only compares it; rewinding takes two labelled presses.';
/** The chip trigger's accessible name for that seat; the group label carries N. */
export function agentInstantCanvasReplyAccessibleNameV1(groupLabel: string): string {
  return `Agent run history: ${groupLabel}. Choosing a frame compares it; nothing is undone here.`;
}

// ── 7. Procedure recovery, repair, and grep-stable presentation copy ──

export const REVIEWED_PROCEDURE_RECOVERY_BLOCKED_COPY =
  'Further Gemini and Procedure acquisition is blocked. Revert the exact native History span, or inspect History if recovery becomes quarantined.';
export const REVIEWED_PROCEDURE_RECOVERY_QUARANTINED_COPY =
  'Reviewed Procedure recovery was quarantined because the exact History witness drifted or reverted only partially. Inspect History before any further automation.';
export const AGENT_REPAIR_OFFER_AUTHORITY_COPY =
  'This edit didn’t do what it said it would. You can undo it and let the planner try a different approach — an undone attempt doesn’t count against this run’s edit limit. Nothing is undone until you choose, and a new attempt still waits for your review.';
export function agentRepairCorrectionSentenceV1(
  direction: string,
  metricLabel: string,
): string {
  return `If you undo, the planner will be asked to ${direction} ${metricLabel}.`;
}
export const AGENT_REPAIR_NON_CONVERGENCE_STOP_COPY =
  'If the next attempt does not get closer, the run stops rather than trying again.';

/** Grep-stable Agent Run presentation copy that is asserted outside its renderer. */
export const AGENT_HOSTED_GEMINI_DISCONNECTED_COPY =
  'This run used Hosted Gemini · not connected now';
export const AGENT_LOCAL_REGION_STARTER_GOAL_COPY =
  'Blur the background after I approve the exact local mask.';
export const AGENT_OUTCOME_FAIL_LABEL_COPY =
  'Did not match expectation — undo recommended';
export const AGENT_PROPOSAL_PREVIEW_ALT_COPY =
  'Uncommitted local preview of this proposal';
export const AGENT_PROPOSAL_PREVIEW_APPROVAL_COPY =
  'Choose Approve in the proposal review to apply this edit.';
export const AGENT_REPAIR_TREND_COPY = Object.freeze({
  'first-attempt':
    'There is no earlier measurement to compare this attempt against.',
  closer: 'This attempt measured closer to its target than the one before it.',
  'no-closer':
    'This attempt measured no closer to its target than the one before it.',
  unmeasured:
    'The distance between this attempt and its target could not be measured.',
});
export const AGENT_RUN_RESTORE_POINT_SAVED_COPY =
  'Restore point saved — the version this document had before the run.';
export const AGENT_CENTAUR_CANCEL_COPY =
  'Cancel closes this manual step; it does not undo changes already made.';
export const AGENT_CENTAUR_UNUSABLE_REQUEST_COPY =
  'The agent did not provide a usable request. End this run instead of guessing what to change.';
export const AGENT_CENTAUR_CONTINUE_COPY =
  'Prepare a fresh exact preview, review it, and approve the next turn to continue.';
export const AGENT_MANUAL_REGION_CHOICE_COPY =
  'You choose the area or the source; the agent can explain the workflow but cannot pick it.';
export const AGENT_MANUAL_GESTURE_REQUIRED_COPY =
  'This needs your own gesture — a picker or a download — which the agent cannot make.';
export const AGENT_PROCEDURE_DOWNLOAD_REQUESTED_COPY =
  'Procedure download requested. Confirm it saved; nothing was imported or run.';
export const AGENT_PROCEDURE_JSON_COPIED_COPY =
  'Procedure JSON copied locally. Nothing was imported or run.';
export const AGENT_PROCEDURE_JSON_COPY_FAILED_COPY =
  'Could not copy the procedure JSON. You can download it instead.';
export function agentDeferredMilestoneWaitingSentenceV1(
  decisionCount: number,
): string {
  return decisionCount === 1
    ? 'The next run is waiting on this decision.'
    : `The next run is waiting on these ${decisionCount.toString()} decisions.`;
}

export const AGENT_LOCAL_PLANNER_DEVICE_BADGE_COPY =
  'Local planner · generated on this device';
export const AGENT_MILESTONE_UNDO_RECOMMENDED_COPY =
  'Undo is the recommended answer for this card.';
export const AGENT_GOAL_CHOICES_DISABLED_COPY =
  'Choices already in your goal are disabled.';
export const AGENT_PLAN_DROPPED_STEP_COPY =
  'Not part of this approval. Any later proposal follows the run’s permissions and remaining limits.';
export const AGENT_RUN_UNSERVED_HEADING_COPY =
  'Not included in this run — these stayed yours:';
export const AGENT_STEP_PREDICTION_ATTRIBUTION_COPY =
  'The prediction is the agent’s; the measurement against it is made on this device.';
export const AGENT_RUN_ATTEMPT_JOURNAL_COPY =
  'Every attempt, including each reverted one, is still recorded in this run’s step journal.';
export const AGENT_RUN_HEADER_SUMMARY_COPY =
  'Describe an outcome. The pace beside it says how much you review.';
export const AGENT_OUTCOME_ADVISORY_COPY =
  'This check is advisory. It never keeps or reverts an edit by itself.';
export const AGENT_ON_DEVICE_PREVIEW_UNAVAILABLE_COPY =
  'On-device preview is unavailable right now. Change the goal to try loading it again.';

/** Multiline authority copy found by QR1b's residual JSX scan. */
export const AGENT_RUN_REFINE_AUTHORITY_COPY =
  'Draft a follow-up that carries your previous goal word for word, with the kept edits’ exact values listed beside it — say what should change instead of retyping what already worked. This only seeds a new goal draft: a follow-up is a new run with a fresh budget, and you will review a new exact preview and consent again before anything changes.';
export const AGENT_CONTINUATION_FRESH_CONSENT_COPY =
  'This is a new run with a fresh budget. Its goal is editable, and you will review a new exact preview and consent again.';
export function agentApplyRunRecipeSummarySentenceV1(stepCount: number): string {
  return `This run’s ${stepCount.toString()} committed ${stepCount === 1 ? 'edit' : 'edits'} can be saved as one reusable batch recipe, in run order. The current image joins the chosen project so the batch is tested against the result you just reviewed.`;
}
export const AGENT_APPLY_RUN_NOT_QUEUED_COPY =
  'Saving and opening ends here: nothing is queued. The Automate Project workspace still requires its own project review, target selection, test photo, and queue action.';
export function agentApplyRunFrozenScopeSentenceV1(
  imageCount: number,
  projectName: string,
): string {
  return `This brief names ${imageCount.toString()} ${imageCount === 1 ? 'image' : 'images'} in “${projectName}”. This card only preselects the project; it does not queue the recipe or limit the batch to those images. Review targets in Automate Project before queueing anything.`;
}
export function agentApplyRunUnavailableScopeSentenceV1(
  projectName: string,
): string {
  return `The scoped project “${projectName}” is no longer available. Choose a project and review its targets again. Nothing is narrowed or queued.`;
}
export const AGENT_REGION_BRIEF_LOAD_BOUNDARY_COPY =
  'The agent can load a selection you saved and work inside it. Each row appends its slot’s exact sentence to the end of your goal; nothing you typed is changed. The stored name stays on this screen — only the slot number enters the goal.';
export const AGENT_REGION_BRIEF_MANUAL_STORAGE_COPY =
  'Opens the same Select ▸ Save Selection dialog as the menu. Saving and deleting stored selections stay manual steps; the agent only loads a slot you filled.';
export const AGENT_INTAKE_EXACT_SNAPSHOT_COPY =
  'The agent works from an exact snapshot of your document that you see before any proposed edit can run.';
export const AGENT_COMPANION_KEY_LOCAL_SUFFIX_COPY =
  ', then choose Recheck Connection. Your provider key stays in the local wrapper.';
export const AGENT_SHORTCUT_UNAVAILABLE_NO_QUEUE_COPY =
  'A shortcut whose control is unavailable right now does nothing at all; it never queues an action for later.';
export const AGENT_RUN_SHORTCUTS_BUTTON_COPY = 'Keyboard Shortcuts';
export const AGENT_RUN_SHORTCUTS_BUTTON_LABEL_COPY = 'Agent Run keyboard shortcuts';
export const AGENT_RUN_SHORTCUTS_DIALOG_TITLE_COPY = 'Agent Run Keyboard Shortcuts';
export const AGENT_PROVIDER_TIMEOUT_BOUNDARY_COPY =
  'This turn stops on this device if nothing arrives within its 45-second limit. That stops this browser waiting; it cannot stop work already started at the provider.';
export const AGENT_CLEAR_RUN_RECEIPTS_AUTHORITY_COPY =
  'Clear Run & Receipts keeps applied edits, which remain undoable. Use Undo to revert an edit.';
export const AGENT_MILESTONE_REVIEW_AUTHORITY_COPY =
  'These allowlisted non-destructive edits were applied with their checkpoints and journal receipts, and their exact review was deferred to this milestone. Keep or undo each edit before this run can finish. Undo works newest first.';
export const AGENT_MILESTONE_UNDO_ORDER_COPY =
  'Not the most recent step in History, so Undo will refuse this edit until the later deferred edits above it are undone first.';
export const AGENT_GOAL_CHOICE_APPEND_BOUNDARY_COPY =
  'Each choice appends its exact words to the end of your goal. Nothing you typed is changed.';
export const AGENT_CREATIVE_RECIPE_DRAFT_BOUNDARY_COPY =
  'Fixed creative recipes. Selecting one only drafts its goal; the exact plan still waits for review.';
export const AGENT_GOAL_LOCAL_STORAGE_COPY =
  'Goals are stored on this device only. Delete them in Run History at the bottom of this panel.';
export function agentRunReceiptHandoffSentenceV1(
  inspectionCount: number,
  journalCount: number,
): string {
  return `Local, bounded handoff: ${journalCount.toString()} journal entries and ${inspectionCount.toString()} numeric inspections. It is not saved to Jobs.`;
}
export function agentRunProcedureSourceSentenceV1({
  parameterCount,
  roleCount,
  stepCount,
}: {
  readonly parameterCount: number;
  readonly roleCount: number;
  readonly stepCount: number;
}): string {
  return `This run’s ${stepCount.toString()} accepted layer ${stepCount === 1 ? 'edit' : 'edits'} can become one source-only Procedure V3 document with ${roleCount.toString()} symbolic layer ${roleCount === 1 ? 'role' : 'roles'} and ${parameterCount.toString()} adjustable ${parameterCount === 1 ? 'value' : 'values'}. No layer identity, goal text, pixels, or run authority is included.`;
}
export const AGENT_PROCEDURE_LINEAGE_AUTHORITY_COPY =
  'Choose a meaningful lineage name using lowercase letters, numbers, and hyphens. Saving never binds a target or runs the procedure.';
export const AGENT_PROCEDURE_PARTIAL_REUSE_AUTHORITY_COPY =
  'Skill Library saving unlocks only for a fully finished, settled run. This proven partial procedure can still be copied or downloaded without loading or running it.';
export const AGENT_PROCEDURE_PORTABLE_SOURCE_AUTHORITY_COPY =
  'Portable JSON is source only. Importing it later still requires admission, role binding, an exact preview, and review of every mutation.';
export const AGENT_STEP_LOCAL_DERIVATION_COPY =
  'Derived locally from the capability catalog and the trust policy — not from the model';
export const AGENT_RUN_APPROVED_STEPS_ONLY_COPY =
  'Only the approved steps ran. Nothing here was queued, guessed, or done for you.';

export function agentRunTransferDetailsCopyV1({
  budget,
  maxProviderRequestsPerTurn,
  providerVariant,
}: {
  readonly budget: Readonly<AgentRunBudgetV1>;
  readonly maxProviderRequestsPerTurn: number;
  readonly providerVariant: 'companion' | 'hosted';
}): AgentRunTransferDetailsCopyV1 {
  const routeSentence =
    providerVariant === 'hosted'
      ? AGENT_RUN_HOSTED_ROUTE_COPY
      : 'through your local Gemini API key.';
  return Object.freeze({
    firstParagraph: `The displayed goal, the exact reviewed preview images you consent to, a provider-safe editor observation, and bounded run-progress receipts are sent to Google Gemini ${routeSentence} One consented visual observation can carry up to four labeled image parts — the current view, a before/after pair, an amplified difference heatmap, and any requested 1:1 close-up crop — each at most 1024 px on its long edge, plus a small manifest naming exactly which parts ride the request and the document dimensions they map to. The app requests stateless turns (store:false) and does not persist raw provider output locally. After approval, this bounded run segment may send the displayed goal, later provider-safe observations, and sanitized progress receipts for up to ${countNoun(budget.maxTurns, 'turn')}, until a new exact preview, a goal edit, Stop, or run end. When a reply fails one of the closed call-shape checks, one taught corrective request may follow in the same turn — at most ${countNoun(maxProviderRequestsPerTurn, 'Gemini request')} per turn — and that corrective request may retransmit the same consented image parts. Stop can discard a late result and prevent new local actions, but it cannot retract content already sent to Google. Google project/account settings and paid or unpaid terms still apply; on unpaid quota, content may be used to improve Google products.`,
    secondParagraph: `Each turn sends a name-, text-, path-, and local-ID-free observation: canvas dimensions; exact selection bounds; layer counts; and an opaque graph for every layer’s order, nesting, transforms, mask/clipping state, effect/style types, visibility, read-only lock state, opacity, and blend mode. A local inspection can add up to four bounded numeric-only read results (for example luminance, channel means, clipping, contrast, noise, edge sharpness, alpha coverage, zone statistics, white-balance ratios, saturation, selection coverage, and color-difference summaries); it never sends pixels, coordinates, local IDs, names, paths, or inspection source imagery. After a measured edit, the next request may also carry harness-computed feedback: the pre-edit numeric baseline reads, a measured-outcome verdict with bounded before/after numbers and signed shortfalls, and a fixed policy-hint code naming why a proposal was refused — closed codes and bounded numbers only, never free text. Up to 24 sanitized run-progress receipts may also be resent; they contain only tool type, outcome, side-effect class, document revision numbers, and fixed summary/error codes—not local IDs, names, pixels, provider prose, or raw errors. Recognized spatial goals are forced into local review before provider dispatch. Maximum: ${countNoun(budget.maxTurns, 'agent turn')}, ${countNoun(budget.maxTurns * maxProviderRequestsPerTurn, 'Gemini request')}, ${budget.maxMutations.toString()} local mutations, and ${budget.maxVisualObservations.toString()} visual observations. Corrective requests stay within a turn’s ${maxProviderRequestsPerTurn.toString()}-request cap; there is no automatic transport retry. Hidden reasoning and raw provider output are not shown or stored.`,
  });
}

/**
 * The same recipient, spelled for compact UI chrome rather than consent prose.
 *
 * A button reads `Ask Gemini For A Proposal`, while a consent sentence has to
 * say `Google Gemini` — the legal recipient, not the product nickname. Two
 * spellings on purpose: shortening the consent copy would weaken a disclosure,
 * and lengthening the chrome would rewrite strings that were never wrong.
 */
export function agentRunProviderShortLabelV1(
  runSource: AgentRunSourceV1,
): string {
  return runSource === 'openai-browser' ? 'OpenAI' : 'Gemini';
}

// ── 8. CR4 Half A: the Instant posture table ──

/**
 * CR4 Half A § 3.12 — the Instant posture's copy table (ADR 0070). Kept at the
 * END so this file, shared with cr4-host, rebases cleanly. Nothing here says a
 * Library version restores the live tab: reopening one opens a NEW document
 * tab, and native Undo is what works in this one (§ 12 risk 18).
 */
/*
 * OAS M6 (root's decision 18) — the apply-edits radio ("Ask before each edit /
 * Instant") and its Run Instantly button are gone. Instant is now what the ONE
 * pace's "Don't stop" position means on the proven keyless seat, Make It is the
 * gesture that begins admission, and moving the pace off "Don't stop" is the
 * exit. Every sentence that named "Ask before each edit" now names the pace
 * position it turns on, "Review each edit".
 */
/** The Make It seat's label while the capture and the atomic Library write are in flight. */
export const AGENT_INSTANT_ADMISSION_PENDING_COPY = 'Saving Restore Point…';
/** The complete fallback sentence, identical for every cause. */
export const AGENT_INSTANT_ADMISSION_REFUSED_COPY =
  'Instant is unavailable because a restore point could not be saved. Review each edit is on. No edit was applied.';
export const AGENT_INSTANT_VERSION_SLOTS_FULL_DETAIL_COPY =
  'This project already has five saved versions.';
export const AGENT_INSTANT_POLICY_BLOCKED_DETAIL_COPY =
  'A saved operation policy blocks or asks about one of the edits Instant would apply, so Instant is unavailable for this run.';
export const AGENT_INSTANT_POLICY_UNREADABLE_DETAIL_COPY =
  'Your saved operation policy could not be read, so Instant is unavailable for this run.';
export const AGENT_INSTANT_DOCUMENT_UNTRACKED_DETAIL_COPY =
  'To run without pauses, add this document to a Library project — a restore point needs somewhere to be saved.';
export const AGENT_INSTANT_DOCUMENT_NOT_SNAPSHOT_DETAIL_COPY =
  'This document’s Library entry is file-backed, not a stored snapshot, so no restore point can be saved for it.';
/**
 * The canvas-reply strip's third control (`AgentRunDecisionRegion.tsx`), the
 * one exit that lives beside the window's own frames. It names the pace
 * position it turns on — the same words as the intake's radio — so a person
 * never has to guess whether the two are the same state.
 */
export const AGENT_INSTANT_EXIT_ACTION_COPY = 'Review each edit';
export const AGENT_INSTANT_EXIT_IMMEDIATE_COPY =
  'Review each edit is on. Future edits will wait for your review.';
export const AGENT_INSTANT_EXIT_IN_FLIGHT_COPY =
  'Finishing the current edit. Future edits will wait for your review.';
/**
 * CR4-mount — the acknowledgement for a Keep pressed on the one chip host.
 *
 * It states what actually happened: the window closed, the edits stayed, and
 * the next window will buy its own restore point. It must not imply a Library
 * version was written by this press — none is — and it never says “Undo”.
 */
export const AGENT_INSTANT_WINDOW_KEPT_COPY =
  'Kept. These agent edits stay in History, and Instant saves a new restore point before the next window.';
/** Not a `CHECKPOINT_STATUS_COPY` code: that table is orchestrator-owned, and
 * this carries no authority. A failed aggregate tally write leaves the verdict settled. */
export const AGENT_INSTANT_TASTE_MEMORY_UNAVAILABLE_COPY =
  'This device could not update its edit-preference tally just now.';
/**
 * The two seat refusals answer to one sentence.
 *
 * `source-not-local` and `provider-transport-present` are different proofs of
 * the same fact — the seat is not the keyless one — and the operator's remedy
 * is identical, so the copy is identical on purpose. It is ONE constant read
 * twice rather than two hand-copies, which is the shape `policy-blocked` and
 * `persisted-ask-not-overridable` already take below: a sentence with two
 * declarations is a sentence that can be edited in one of them.
 */
export const AGENT_INSTANT_SOURCE_NOT_KEYLESS_DETAIL_COPY =
  'Instant is available only on the on-device planner, with no provider connected.';
/** Every closed admission refusal, exhaustive by `Record` over the union. */
export const AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY: Readonly<
  Record<AgentInstantAdmissionRefusalV1, string>
> = Object.freeze({
  'source-not-local': AGENT_INSTANT_SOURCE_NOT_KEYLESS_DETAIL_COPY,
  'provider-transport-present': AGENT_INSTANT_SOURCE_NOT_KEYLESS_DETAIL_COPY,
  'policy-blocked': AGENT_INSTANT_POLICY_BLOCKED_DETAIL_COPY,
  'policy-unreadable': AGENT_INSTANT_POLICY_UNREADABLE_DETAIL_COPY,
  'persisted-ask-not-overridable': AGENT_INSTANT_POLICY_BLOCKED_DETAIL_COPY,
  'document-not-in-library': AGENT_INSTANT_DOCUMENT_UNTRACKED_DETAIL_COPY,
  'document-source-not-snapshot': AGENT_INSTANT_DOCUMENT_NOT_SNAPSHOT_DETAIL_COPY,
  'version-slots-full': AGENT_INSTANT_VERSION_SLOTS_FULL_DETAIL_COPY,
  'snapshot-capacity-unavailable':
    'This document is too large for this device’s Library snapshot storage, so no restore point was saved.',
  'capture-failed': 'The pre-run capture failed, so no restore point was saved.',
  'library-write-refused':
    'The Library refused the version write, so no restore point was recorded.',
  'document-drifted':
    'The document changed while the restore point was being saved, so nothing was applied.',
  'comparison-checkpoint-refused':
    'The before-and-after comparison could not be captured, so Instant did not start.',
});
export function agentInstantWindowRemainingSentenceV1(remaining: number): string {
  const bounded = Number.isSafeInteger(remaining) && remaining > 0 ? remaining : 0;
  return bounded === 1
    ? '1 more edit in this window before your review.'
    : bounded.toString() + ' more edits in this window before your review.';
}

// ── 9. CR8 critic voices: the closed label and stance table ──

/**
 * CR8 § 3.1 — the eight critics' voices, as closed repository-authored copy.
 *
 * ADR 0074 permits exactly this much personality beside — never inside —
 * bounded model narration: one label and one fixed stance word per shipped
 * critic code. Everything numeric in a rendered voice comes from the
 * evaluator's own `describeAgentEditCriticFindingV1`, which is why this table
 * holds no number, no percentage, no ΔE unit, and no second threshold. The
 * lookup key is the code alone; the formatter validates the magnitude and asks
 * the dynamically loaded evaluator for the measured clause.
 *
 * The five labels are fixed interface words, not characters: no model authors
 * one, none is stored, none enters a provider request, a command argument, an
 * expectation, a receipt, a taste record, or any durable statement about the
 * person. A stance word is a posture toward the *measurement* and may never
 * become a verb the product also uses for an action — that is why
 * `zone-contrast-collapsed` says `Separate.` and not `Restore.`: the program's
 * verb table (§ 4 above) has no "Restore", and a stance that collided with one
 * would read as an offered action rather than a reading.
 *
 * No word here may say whether the photograph is any good. The lexicon test in
 * `copy.policy.test.ts` holds every string below to that.
 */
export type CriticVoiceLabelV1 =
  | 'Printer'
  | 'Colourist'
  | 'Kid'
  | 'Minimalist'
  | 'Archivist';

export type CriticVoiceStanceV1 =
  | 'Protect.'
  | 'Neutralise.'
  | 'Push.'
  | 'Ease.'
  | 'Separate.'
  | 'Contain.'
  | 'Smooth.';

export interface CriticVoiceCopyV1 {
  readonly label: CriticVoiceLabelV1;
  readonly stance: CriticVoiceStanceV1;
}

export const CRITIC_VOICE_COPY_V1: Readonly<Record<AgentEditCriticCodeV1, CriticVoiceCopyV1>> =
  Object.freeze({
    'highlight-clipping-introduced': Object.freeze({ label: 'Printer', stance: 'Protect.' }),
    'shadow-clipping-introduced': Object.freeze({ label: 'Printer', stance: 'Protect.' }),
    'white-balance-drifted': Object.freeze({ label: 'Colourist', stance: 'Neutralise.' }),
    'perceptual-change-negligible': Object.freeze({ label: 'Kid', stance: 'Push.' }),
    'perceptual-change-large': Object.freeze({ label: 'Minimalist', stance: 'Ease.' }),
    'zone-contrast-collapsed': Object.freeze({ label: 'Archivist', stance: 'Separate.' }),
    'chroma-gamut-clipped': Object.freeze({ label: 'Colourist', stance: 'Contain.' }),
    'tone-banding-suspected': Object.freeze({ label: 'Printer', stance: 'Smooth.' }),
  });

/**
 * The region CR8's actionable suggestions live in.
 *
 * It is deliberately OUTSIDE the chip host's one listbox (§ 3.2): a button
 * nested inside a `role="option"` is neither a real option nor a real button,
 * and CR1's listbox semantics are not CR8's to change.
 */
export const AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY = 'Frame suggestions';

/** `<Label> — <the evaluator's own measured clause> <stance>`. */
export function agentCriticVoiceSentenceV1(
  label: CriticVoiceLabelV1,
  measuredClause: string,
  stance: CriticVoiceStanceV1,
): string {
  return `${label} — ${measuredClause} ${stance}`;
}

/**
 * A committing suggestion says the commit in its own accessible name (AX33
 * § 3.5), and names the reading that produced it so the press is never a
 * mystery. `frameLabel` is the registering lane's own frame label.
 */
export function agentCriticFrameSuggestionNameV1(
  frameLabel: string,
  measuredClause: string,
): string {
  return `${AGENT_CANVAS_REPLY_APPROVE_COPY} ${frameLabel}: ${measuredClause}`;
}

/** Absent evidence is stated, never rendered as a clean reading. */
export function agentCriticChecksNotMeasuredCopyV1(count: number): string {
  const bounded = Number.isSafeInteger(count) && count > 0 ? count : 0;
  return bounded === 1 ? '1 check not measured' : `${bounded} checks not measured`;
}

/**
 * Shown when a reading has no already-registered frame that would reduce it.
 *
 * It is readable text and not a disabled control, because a critic with no
 * honest alternative has nothing to offer and a greyed button would imply it
 * does (§ 5.1).
 */
export const AGENT_CRITIC_NO_ALTERNATIVE_COPY =
  'No other frame here reduces this measurement without introducing new clipping.';

/** The measurement is advisory; the standing outcome verdict is untouched by it. */
export const AGENT_CRITIC_ADVISORY_COPY =
  'These readings are advisory. Approve is still what applies a frame.';

/**
 * The evaluator's chunk could not be fetched — offline before first use, or a
 * failed load. Editing, review, and every other control are unaffected, so the
 * copy states the absence and claims nothing about the pixels.
 */
export const AGENT_CRITIC_CHECKS_UNAVAILABLE_COPY =
  'Pixel checks are not measured for this frame.';

// ── 10. CR6c: the two phone seats the sheet used to cover ──

/**
 * CR6c (north-star § 11.32, § 11.39) — the copy for the two peek seats added
 * after Chromium measured that both surfaces existed and neither could be
 * reached at 375 px.
 *
 * Both sit on the SAME substrate as § 4's chip host and borrow its verb table:
 * `Keep` below is `AGENT_CANVAS_REPLY_VERB_KEEP_COPY`, the post-commit verdict,
 * and no new verb is minted for either seat. Nothing here says "undo",
 * "revert", or "restore" — retiring a mark takes an annotation off the
 * photograph and leaves the edit exactly where the person put it, and copy that
 * implied otherwise would be the one lie this seat cannot afford.
 */

/** The strip's identity/summary line. States what is applied, and what is not. */
export const AGENT_LOOK_MARKS_PEEK_SUMMARY_COPY =
  'This edit is applied. The pins mark what measurably changed.';
/**
 * The seat's third control. Deliberately a reading verb: it opens the shipped
 * human-only Pixel Provenance inspection for the pin in hand and changes
 * nothing. "Read" is not in the program's action-verb table on purpose.
 */
export const AGENT_LOOK_MARKS_READ_COPY = 'Read this change';
/**
 * Sentence case, no terminal period — it is a tooltip (AGENTS.md § Copy
 * conventions). The ~20 s cost of the shipped 64-stage provenance walk is
 * recorded in north-star § 11.32 and is not this seat's to fix, but the person
 * about to spend it deserves to be told the control is a reading.
 */
export const AGENT_LOOK_MARKS_READ_TOOLTIP_COPY =
  'Open the read-only pixel provenance for this change';
/** Announced once when the seat takes the strip. A statement, so it ends in a period. */
export const AGENT_LOOK_MARKS_PEEK_ANNOUNCEMENT_COPY =
  'The edit is applied. Change marks are on the photo, and the review is a strip.';

/** The ring seat's identity/summary line, over a canvas waiting for a gesture. */
export const AGENT_RING_ASSIST_PEEK_SUMMARY_COPY = 'Circle Region';
/**
 * The ring seat's one control: it withdraws the offer for this goal and hands
 * the full review sheet back. It accepts nothing — `Use Selected Region` on the
 * canvas's own candidate review stays the only acceptance (cr7 § 3.4).
 */
export const AGENT_RING_ASSIST_PEEK_DISMISS_COPY = 'Back to Review';
