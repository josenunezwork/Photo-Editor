import {
  AgentCompanionFailureError,
  isAgentCompanionFailureError,
} from "@/lib/automation/provider/agentCompanion";
import type { AgentOperatorFeedbackPolicyCodeV1 } from "@/lib/automation/agent/agentExecutionPolicy";
import type {
  AgentProposalV1,
  AgentTurnStreamStageV1,
} from "@/lib/automation/agent/agentRunProtocol";
import type {
  ProposalPreviewOutcomeV1,
  ProposalStrengthVariantPreviewOutcomeV1,
} from "@/app/proposalPreviewCoordinator";
import { AUTOMATION_PHOTO_ACTIONS } from "@/lib/automation/recipe/recipes";

import type { TimelineEntry } from "./types";

/** Closed local copy for the ADR 0009 stream stages; never model text. */
export const STREAM_STAGE_COPY: Readonly<Record<AgentTurnStreamStageV1, string>> =
  Object.freeze({
    preparing: "Preparing this bounded Gemini turn…",
    "request-sent": "Request sent to Gemini…",
    "provider-response": "Receiving the Gemini response…",
    validating: "Validating the bounded proposal locally…",
  });

/** Enum-driven local copy for the closed operator-feedback policy codes. */
export const OPERATOR_FEEDBACK_COPY: Readonly<
  Record<AgentOperatorFeedbackPolicyCodeV1, string>
> = Object.freeze({
  allowed_operator_feedback:
    "Feedback accepted. The next Gemini turn continues this run with your typed feedback.",
  feedback_consent_required:
    "Typed feedback is new outbound content. Approve the segment consent, which names typed feedback, before it can be sent.",
  feedback_invalid: "Feedback must be plain text of 1–500 characters.",
  feedback_turn_budget_exhausted:
    "No Gemini turns remain in this run for feedback.",
});

/**
 * Every non-success preview/variant outcome code the coordinator can return,
 * plus the one local "variant staged" notice. The closed union makes the copy
 * record exhaustive, so no lookup needs a fallback.
 */
export type ProposalPreviewCopyCodeV1 =
  | Exclude<ProposalPreviewOutcomeV1["code"], "previewed">
  | Exclude<
      ProposalStrengthVariantPreviewOutcomeV1["code"],
      "strength-variants-previewed"
    >
  | "variant-selected";

/**
 * Enum-driven local copy for the closed proposal-preview outcome codes. A
 * preview failure never changes run state; it only surfaces one of these.
 */
export const PROPOSAL_PREVIEW_COPY: Readonly<
  Record<ProposalPreviewCopyCodeV1, string>
> = Object.freeze({
  "family-not-previewable":
    "This proposal family cannot be previewed locally.",
  "unknown-family": "This proposal family cannot be previewed locally.",
  "invalid-proposal": "This proposal is no longer valid to preview.",
  "document-missing": "Open the document again before previewing.",
  "branch-unavailable":
    "The local disposable preview branch is unavailable in this editor state.",
  "witness-unavailable":
    "The local preview witness is unavailable in this editor state.",
  "proposal-not-applicable":
    "This proposal does not apply to the current document, so no preview was rendered.",
  "capture-unavailable":
    "The local preview could not be captured for the current document.",
  "restore-mismatch":
    "The document could not be proven restored after the preview branch. Review History before continuing.",
  cancelled: "The local preview was cancelled.",
  "no-scalable-delta":
    "This proposal has no scalable strength to compare, so no variants were derived.",
  "variant-preview-unavailable":
    "Strength previews are unavailable for this proposal right now.",
  "variant-selected":
    "Strength variant staged. Review and approve the exact values above; nothing was applied and no budget was consumed.",
});

export const ACTION_LABELS = new Map(
  AUTOMATION_PHOTO_ACTIONS.map((action) => [action.id, action.label]),
);
export const CAPABILITY_GAP_COPY: Readonly<Record<string, string>> = Object.freeze({
  "unsupported-command":
    "That request is not available in Agent Run. Rephrase it as a supported local edit or use the manual editor.",
  "missing-observation":
    "Prepare a new exact preview so Agent Run can inspect the current document before continuing.",
  "local-companion-unavailable":
    "Reconnect the local Gemini companion, then prepare a new exact preview.",
  adjustment_target_unavailable:
    "Select a compatible editable layer, then prepare a new exact preview.",
  transform_target_unavailable:
    "Select a compatible transform target, then prepare a new exact preview.",
  recipe_action_target_unavailable:
    "Select a compatible raster layer, then prepare a new exact preview.",
  whole_image_scope_unavailable:
    "This edit needs a whole-image scope. Review the document and prepare a new exact preview.",
  capability_gap:
    "That request is not available in this Agent Run. Rephrase it as a supported local edit or use the manual editor.",
});
export const STATUS_COPY: Readonly<Record<string, string>> = Object.freeze({
  "checking-companion": "Checking the local Gemini companion…",
  "preparing-exact-preview": "Preparing exact preview…",
  "companion-ready": "Local Gemini companion ready: Gemini 3.6 Flash.",
  "companion-unavailable":
    "Local Gemini companion is unavailable. Run ~/.config/ai-keys/run.zsh npm run automation:agent-companion, then check again.",
  "companion-incompatible":
    "The local companion is not exposing the required Gemini 3.6 Flash Agent Run profile.",
  busy: "The local Gemini companion is busy. Wait for its current turn to finish, then prepare a new exact preview.",
  cancelled:
    "The companion request was cancelled. No new local edit started; prepare a new exact preview only if you want to begin again.",
  "invalid-request":
    "This Agent Run request could not be sent safely. Prepare a new exact preview and try again.",
  "invalid-response":
    "The companion response could not be validated. No new local edit was made; prepare a new exact preview before trying again.",
  "invalid-plan":
    "The companion could not produce a valid bounded plan. Rephrase the goal and prepare a new exact preview.",
  "provider-request-failed":
    "Gemini did not complete this request. No new local edit was made; check the companion connection and prepare a new exact preview.",
  "provider-unavailable":
    "Gemini is temporarily unavailable. No new local edit was made; wait, then prepare a new exact preview.",
  "rate-limited":
    "Gemini is rate-limited. No new local edit was made; wait before preparing a new exact preview.",
  "stale-response":
    "The companion response no longer matches this exact preview. No new local edit was made; prepare a new exact preview.",
  timeout:
    "The companion request timed out. No new local edit was made; check the companion, then prepare a new exact preview.",
  "document-or-canvas-unavailable":
    "Open or create a document before preparing an Agent Run preview.",
  "exact-preview-prepared":
    "Exact preview prepared locally. Review the disclosure and approve the next turn.",
  "profile-changed-recapture-required":
    "Profile changed. The prior exact preview and consent were revoked; prepare a new exact preview before the selected profile can continue.",
  "exact-preview-unavailable":
    "The exact preview could not be prepared. The preview was not sent.",
  "provider-turn-requested":
    "Waiting for Gemini to propose one bounded next action…",
  "local-read-complete":
    "Local editor state checked. No document edit was made.",
  "local-mutation-applied":
    "One reversible local edit was applied with a valid local receipt. Undo is available; visual result verification is still separate.",
  "renderer-unavailable-after-commit":
    "The local edit is committed but unverified because the renderer became unavailable. Prepare a recovery preview, then review it or use Undo.",
  "visual-check-required":
    "A fresh exact preview and new consent are required before verification continues.",
  "local-region-review-required":
    "This goal requires human-marked regions and an explicit local treatment choice. Nothing spatial was selected or executed by Gemini.",
  "paused-after-bounded-action": "Paused after the current bounded action.",
  "pause-requested":
    "Pause requested. The current bounded action will finish first.",
  "stop-requested":
    "Stop requested. No new local action will start and late results are discarded, but content already sent to Google cannot be retracted. A local action already in progress may finish first.",
  "run-stopped":
    "Agent Run stopped. Any confirmed local edit remains available to Undo.",
  "run-cleared": "Run cleared.",
  "partial-mutation-needs-attention":
    "A local action changed the document but did not return a complete receipt. Stop and review the document; Undo may be available.",
  "commit-state-uncertain":
    "The local action may have changed the document without a complete receipt. Agent Run stopped for local review; use Undo if needed.",
  "rollback-integrity-failed":
    "The raster action could not verify its local rollback. Agent Run stopped for local recovery review; use Undo if needed.",
  "raster-transform-canvas-unavailable":
    "The local raster canvas is unavailable. No raster action started; restore the canvas and prepare a new exact preview.",
  "reentrant-mutation-needs-attention":
    "More than one document revision occurred during one local action. The Agent Run consumed its remaining edit budget and stopped for local review.",
  "pixel-action-unverified":
    "The pixel action could not be verified. Inspect the canvas and reload the document if the editor looks incomplete; do not retry this Agent Run.",
  "document-changed-during-action":
    "The active document changed during the action. The run stopped.",
  "local-action-failed":
    "The bounded local action failed. No provider error details were retained.",
  "agent-observation-failed":
    "The current editor observation could not be validated. Nothing was sent or edited.",
  "request-preflight-failed":
    "The bounded Agent Run request failed its local preflight. Nothing was sent or edited.",
  "provider-turn-failed":
    "The local companion turn failed before a validated proposal was available.",
  "proposal-execution-failed":
    "The validated proposal could not be completed locally.",
  "observation-fence-check-failed":
    "The current document and command-catalog fence could not be verified. The run stopped.",
  "execution-policy-check-failed":
    "The proposal could not pass the local execution policy check. The run stopped.",
  "repeated-rejected-proposal":
    "The same unsupported or unproven action was proposed again. Rephrase the goal or use the manual editor before starting a new run.",
  "layer-edit-session-failed":
    "The bounded layer edit failed in the local execution session.",
  "visual-budget-exhausted":
    "The visual-observation budget is exhausted. Start a new run to continue.",
  "mutation-budget-exhausted":
    "The local-edit budget is exhausted. Review the result or start a new run.",
  "turn-budget-exhausted":
    "The Agent Run turn budget is exhausted. No further action will start; review the current result or prepare a new exact preview for a new run.",
  "final-preview-prepared-locally":
    "A final exact result preview was prepared locally. It was not sent to Google; review it and use Undo if you do not want to keep the local edit.",
  "local-review-project-add-failed":
    "The current document could not be added to that project. No local region review was opened.",
  "local-review-handoff-failed":
    "The local region review handoff could not be prepared.",
  "local-region-review-opened":
    "Opened human-owned Local Region Review for the selected project document.",
  "result-undone":
    "Reverted the exact reviewed local edit. The prior run is closed; prepare a fresh exact preview to start again.",
  "operator-feedback-turn":
    "Your typed feedback continues this run as the next Gemini turn. It consumed one turn and granted no edit authority.",
  "trust-policy-changed-recapture-required":
    "Review policy changed. The prior exact preview and consent were revoked; prepare a new exact preview before continuing.",
  "milestone-review-deferred":
    "Review of this allowlisted non-destructive edit was deferred to the milestone. Its checkpoint and journal receipt were kept; prepare a fresh preview and consent to continue.",
  "milestone-assertion-auto-undo":
    "A deferred edit did not match its stated expectation, so it was reverted and stopped for your review. The run is closed.",
  // ADR 0026 repair outcomes. The reverted attempt keeps the run open and
  // returns its edit allowance, but it still pauses: a re-attempt is a new edit
  // and needs its own consented preview, exactly like any other.
  "repair-attempt-reverted":
    "That edit did not match its stated expectation, so it was undone and its edit allowance was returned. The run is still open; prepare a fresh preview and consent to let it try a different approach.",
  "repair-repaired":
    "An earlier attempt at this edit missed its stated expectation and was undone. A later attempt matched it, and that is the edit you are reviewing.",
  "repair-non-converging":
    "A repeated attempt did not get any closer to the stated expectation, so the run stopped instead of trying the same thing again. The document was left unchanged.",
  "repair-retry-budget-exhausted":
    "This step used all of its attempts without matching its stated expectation. The last attempt was undone and the run is closed.",
  "repair-refund-cap-reached":
    "This run has used its whole allowance of undone attempts, so it stopped rather than continuing. The last attempt was undone.",
  "repair-revert-failed":
    "A failed attempt could not be proven undone, so nothing further was attempted and the run is closed. Check the document before continuing.",
  "repair-not-retry-eligible":
    "This kind of step is not re-attempted automatically. The failed edit was undone and the run is closed for your review.",
  // IMP18 lane F — ADR 0014 tighten-only Agent Operation Policy status copy.
  "agent-operation-policy-review-required":
    "Your Agent Operation Policy asks you to review this kind of operation, so it is being reviewed now even though a session grant would have deferred it.",
  "agent-operation-policy-unreadable":
    "The stored Agent Operation Policy could not be read, so every operation is reviewed before it runs and nothing is blocked. The stored value was left untouched; repair it or choose Reset to Catalog Defaults.",
  "agent-operation-policy-blocked":
    "Your Agent Operation Policy blocks this kind of operation, so it was refused before any review card, preview, or Approve control existed. No local edit was made and no budget was used.",
  "repeated-policy-blocked-proposal":
    "The same policy-blocked kind of operation was proposed again, so the run stopped. Rephrase the goal, or set that operation to Allow or Ask in Agent Operation Policy.",
  // IMP18 lane C — ADR 0013 Plan Mode status copy. Every one of these is a
  // primary outcome of the feature, so none may fall through to the
  // kebab-flattening humanizer at the bottom of `statusMessage`.
  "agent-plan-approved":
    "You approved this plan. It granted nothing: the listed non-destructive steps are now reviewed at the milestone instead of one at a time, and every change still takes its own checkpoint and an exact review.",
  "agent-plan-declined":
    "You declined this plan. The run continues with every change reviewed one at a time, exactly as before.",
  "agent-plan-drift":
    "The agent departed from the approved plan, so the plan was dropped and every remaining change is reviewed one at a time. Nothing was undone and the run was not stopped.",
  "agent-plan-capability-gap":
    "The agent reported it cannot do what it planned, so the plan was dropped and every remaining change is reviewed one at a time. Nothing was undone.",
  "agent-plan-not-armed":
    "A plan arrived but Plan Mode is off, so it was refused before any review card existed. No local edit was made.",
  "agent-plan-already-proposed":
    "A plan was already proposed in this run, so this one was refused. A run reviews at most one plan.",
  "agent-plan-not-first-turn":
    "A plan may only describe a run before it changes anything, so this one arrived too late and was refused. No local edit was made.",
  "agent-plan-after-mutation":
    "This run has already changed the document, so a plan describing it can no longer be approved and was refused. Nothing was undone.",
  "agent-plan-over-budget":
    "This plan does not fit the remaining turns of this run, changes, or visual checks, so it was refused before any change was made. A plan mints no budget.",
  "agent-plan-step-forbidden":
    "This plan names a kind of operation that a plan may never re-time, so it was refused before any change was made.",
  "agent-plan-step-policy-blocked":
    "Your Agent Operation Policy blocks a kind of operation named in this plan, so the plan was refused before any review card existed.",
  "agent-plan-step-policy-review-required":
    "Your Agent Operation Policy asks you to review a kind of operation named in this plan, so the plan was refused and those changes stay reviewed one at a time.",
  "agent-plan-malformed":
    "The plan did not match the closed plan grammar, so it was refused rather than repaired. No local edit was made.",
  "agent-plan-too-short":
    "A plan must describe at least two ordered steps, so this one was refused.",
  "agent-plan-too-long":
    "A plan may describe at most four ordered steps, so this one was refused rather than trimmed.",
  "agent-unknown-tool":
    "The plan named an operation outside the plan surface, so it was refused. No local edit was made.",
  "agent-unknown-target":
    "The plan named a target outside the closed set of the whole document, the active layer, or nothing, so it was refused.",
  "agent-unknown-operation":
    "The plan omitted, forbade, or named an operation outside that tool’s closed vocabulary, so it was refused. No local edit was made.",
  "repeated-refused-plan-proposal":
    "The same plan was refused for the same reason again, so the run stopped. Adjust the goal, the review timing, or Plan Mode before running again.",
  // IMP15 lane E — provider-free local planner status copy.
  "local-planner-turn-requested":
    "The local planner is choosing one bounded next action on this device. Nothing leaves the browser.",
  "local-planner-refused":
    "The local planner declined this goal and stopped safely. Nothing left the browser and no edit was made.",
  "local-agent-completed":
    "The local planner reported completion against the latest verified observation. Nothing left the browser.",
  "local-agent-needs-user-input":
    "The local planner needs a clearer outcome or constraint. No edit was made and nothing left the browser; update the goal and prepare a new exact preview.",
  "local-agent-budget-exhausted":
    "The local planner stopped because the bounded run budget is exhausted. Nothing left the browser.",
  "local-agent-no-safe-action":
    "The local planner found no safe next action. Nothing left the browser.",
  // IMP15 lane A — whole-run rollback receipts.
  "run-rolled-back":
    "This entire run was rolled back with native Undo. Every undone change remains available to Redo in History, and the run is closed.",
  "run-rollback-unverified":
    "The whole-run rollback could not be verified. Review History and settle the document with Undo or Redo before continuing.",
  // IMP18 lane D — step-level rewind receipts.
  "run-rewound-to-checkpoint":
    "This run was rewound to one of its own checkpoints with native Undo. The earlier changes were kept, every undone change remains available to Redo in History, and the run is closed.",
  "run-rewind-unverified":
    "The rewind could not be verified. Review History and settle the document with Undo or Redo before continuing.",
});

export function fixedFailureCode(error: unknown): string {
  if (
    error instanceof AgentCompanionFailureError ||
    isAgentCompanionFailureError(error)
  )
    return error.code;
  return "local-action-failed";
}

export function statusMessage(code: string): string {
  if (STATUS_COPY[code]) return STATUS_COPY[code];
  if (
    code === "agent-completed" ||
    code === "agent-needs-user-input" ||
    code === "agent-budget-exhausted" ||
    code === "agent-no-safe-action"
  ) {
    const outcome = code.slice("agent-".length);
    if (outcome === "completed")
      return "Gemini reported completion against the latest verified observation.";
    if (outcome === "needs-user-input")
      return "Gemini needs a clearer outcome or constraint. No additional local edit was made; update the goal and prepare a new exact preview. Content already sent to Google cannot be retracted.";
    if (outcome === "budget-exhausted")
      return "Gemini stopped because the bounded run budget is exhausted.";
    return "Gemini found no safe next action.";
  }
  if (code.startsWith("capability-gap-")) {
    return (
      CAPABILITY_GAP_COPY[code.slice("capability-gap-".length)] ??
      "That request is outside this Agent Run tool surface. Rephrase it as a supported local edit or use the manual editor."
    );
  }
  if (code.startsWith("stale-") || code === "stale-local-document-object")
    return "The document or command catalog changed. Start a new exact-preview turn.";
  return code.replace(/[_-]/g, " ");
}

export function localMutationDetail(
  proposal: Extract<AgentProposalV1, { kind: "tool-call" }>,
): string {
  if (proposal.tool === "gimpshop.set_layer_properties")
    return "Updated visibility, opacity, or blend mode on one opaque layer handle. Undo is available.";
  if (proposal.tool === "gimpshop.manage_effect") {
    const action =
      typeof proposal.args.action === "string"
        ? proposal.args.action
        : "managed";
    const op =
      typeof proposal.args.op === "string"
        ? proposal.args.op.replace(/-/g, " ")
        : "effect";
    return `${action.slice(0, 1).toUpperCase()}${action.slice(1)} ${op}. Undo is available.`;
  }
  if (proposal.tool === "gimpshop.manage_selection") {
    const operation =
      typeof proposal.args.operation === "string"
        ? proposal.args.operation.replace(/-/g, " ")
        : "selection";
    return `Updated selection with ${operation}. Undo is available.`;
  }
  if (proposal.tool === "gimpshop.manage_layer_stack") {
    const action =
      typeof proposal.args.action === "string"
        ? proposal.args.action.replace(/-/g, " ")
        : "layer stack";
    return `Updated layer stack: ${action}. Undo is available.`;
  }
  if (proposal.tool === "gimpshop.transform_raster_layer") {
    const operation =
      proposal.args.operation === "flip-horizontal"
        ? "horizontally"
        : "vertically";
    return `Flipped the active raster layer ${operation}. Undo is available.`;
  }
  const steps = Array.isArray(proposal.args.steps) ? proposal.args.steps : [];
  const step = steps[0];
  const action =
    step &&
    typeof step === "object" &&
    "action" in step &&
    typeof step.action === "string"
      ? ACTION_LABELS.get(step.action)
      : null;
  return action
    ? `Applied ${action}. Undo is available.`
    : "Applied one reversible local edit. Undo is available.";
}

export function receiptHeading(entry: TimelineEntry): string {
  if (entry.outcome === "failed") return "Needs Attention";
  if (entry.outcome === "rejected") return "Stopped Safely";
  if (entry.outcome === "skipped") return "Skipped";
  if (entry.code === "exact-preview-prepared") return "Preview Ready";
  if (entry.code === "local-mutation-applied") return "Applied — Review Result";
  if (
    entry.code === "visual-check-required" ||
    entry.code === "final-preview-prepared-locally"
  )
    return "Review Required";
  if (entry.code === "local-read-complete") return "Local Check Complete";
  if (entry.code === "local-region-review-opened") return "Local Review Opened";
  return "Run Update";
}
