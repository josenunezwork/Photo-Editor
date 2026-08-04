import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Pause, Play, Square } from "lucide-react";

import {
  AgentCompanionFailureError,
  LOCAL_AGENT_COMPANION_MODEL,
  getAgentCompanionStatus,
  isAgentCompanionFailureError,
  requestAgentCompanionTurn,
  type AgentCompanionStreamEvent,
} from "@/lib/automation/provider/agentCompanion";
import {
  buildAgentDocumentGraphV1,
  type AgentDocumentGraphV1,
} from "@/lib/automation/agent/agentDocumentGraph";
import {
  agentGoalRequiresLocalRegionReview,
  classifyAgentExecutionCall,
  classifyAgentOperatorFeedbackTurnV1,
  type AgentObservedEffectStateV1,
  type AgentOperatorFeedbackPolicyCodeV1,
} from "@/lib/automation/agent/agentExecutionPolicy";
import {
  AGENT_OUTCOME_ASSERTION_COPY,
  evaluateAgentOutcomeExpectationV1,
  outcomeExpectationInspectionGroupsV1,
  parseAgentOutcomeExpectationV1,
  type AgentOutcomeEvaluationV1,
  type AgentOutcomeExpectationParseV1,
  type AgentOutcomeExpectationV1,
} from "@/lib/automation/agent/agentOutcomeAssertion";
import {
  evaluateAgentProposalReviewV1,
  type AgentTrustModeV1,
  type AgentTrustPolicyChangeV1,
} from "@/lib/automation/agent/agentTrustPolicy";
import type {
  AgentOperationAllowlistStateV1,
  AgentOperationClassV1,
} from "@/lib/automation/agent/agentOperationAllowlist";
import type { AgentImageInspectionV1 } from "@/lib/automation/agent/agentImageInspection";
import {
  stageAgentLocalRegionHandoffV1,
  stageAgentSelectRectLocalRegionReviewV2,
} from "@/lib/automation/agent/agentLocalRegionHandoff";
import { executeAgentLocalToolV1 } from "@/lib/automation/agent/agentLocalToolExecution";
import {
  verifyAgentMutationCheckpointTransition,
  type AgentMutationCheckpoint,
} from "@/lib/automation/agent/agentMutationCheckpoint";
import {
  agentObservationFenceStaleness,
  buildAgentObservationV1,
  type AgentObservationSnapshotInput,
} from "@/lib/automation/agent/agentObservation";
import {
  AGENT_RUN_PROTOCOL_VERSION,
  AGENT_RUN_PROFILE,
  AGENT_TOOL_NAMES,
  MAX_AGENT_JOURNAL_ENTRIES,
  agentJournalHasPostMutationVisualEvidenceV1,
  parseAgentObservationV1,
  parseAgentTurnRequestV1,
  proposalConsumesMutationV1,
  type AgentJournalEntryV1,
  type AgentOperatorFeedbackV1,
  type AgentReadResultV1,
  type AgentCheckpointDiffReceiptV1,
  type AgentProposalV1,
  type AgentTurnStreamStageV1,
} from "@/lib/automation/agent/agentRunProtocol";
import {
  AGENT_RUN_OPERATIONAL_BUDGET,
  waitForAgentRunDispatchSlot,
} from "@/lib/automation/agent/agentRunBudget";
import { sha256Blob } from "@/lib/automation/core/index";
import type { AgentAuthorityProfileId } from "@/lib/automation/agent/agentAuthorityProfile";
import {
  AGENT_RUN_RECEIPT_FILENAME,
  agentRunReceiptJsonV1,
  buildAgentRunReceiptV1,
} from "@/lib/automation/agent/agentRunReceipt";
import {
  clipboardErrorMessage,
  copyTextToClipboard,
} from "@/lib/clipboardText";
import { downloadBlob } from "@/lib/export/encode";
import { AUTOMATION_PHOTO_ACTIONS } from "@/lib/automation/recipe/recipes";
import type { AutomationEditorStatus } from "@/lib/automation/recipe/status";
import type { Document as EditorDocument } from "@/model/Document";
import { useEditorStore } from "@/state/editorStore";
import { useLibraryStore } from "@/state/libraryStore";
import { useCanvasActions } from "@/ui/canvas/CanvasActionsContext";
import { useAutomationRuntime } from "@/app/useAutomationRuntime";
import {
  reviewedProcedureV3RunCoordinator,
  useReviewedProcedureV3RunPresentation,
} from "@/app/reviewedProcedureV3RunCoordinator";
import { addCurrentDocument } from "@/ui/projects/addCurrentDocument";
import { captureAdaptiveAgentPreview } from "./agentPreviewCapture";
import {
  createAgentSelectRectAdvisoryBindingV2,
  resolveAgentSelectRectAdvisoryBindingV2,
  type AgentSelectRectAdvisoryBindingV2,
  type AgentSelectRectAdvisoryLiveContextV2,
} from "./agentSelectRectAdvisoryBinding";
import {
  AgentCapabilityBrowser,
  type AgentCapabilityBrowserSelectionV1,
} from "./AgentCapabilityBrowser";
import { AgentConversationThread } from "./AgentConversationThread";
import {
  AGENT_CONVERSATION_VERSION,
  type AgentConversationInputV1,
  type AgentConversationStepV1,
} from "@/lib/automation/agent/agentConversation";
import { AgentTrustDial } from "./AgentTrustDial";
import {
  AGENT_CAPABILITY_STARTERS_V1,
  type AgentCapabilityStarterSelectionV1,
} from "@/lib/automation/agent/agentCapabilityStarters";
import { AGENT_CAPABILITY_CATALOG_SUMMARY_V1 } from "@/lib/automation/agent/agentCapabilityCatalog";
import { AgentOutputWorkspace } from "./AgentOutputWorkspace";
import type { AgentOutputCoordinatorRuntime } from "@/app/agentOutputCoordinator";
import {
  AgentCandidateContactSheet,
  AgentProposalVariantContactSheet,
} from "./AgentCandidateContactSheet";
import {
  createProposalPreviewCoordinator,
  previewImageDataUrl,
  type ProposalPreviewCoordinator,
  type ProposalPreviewOutcomeV1,
  type ProposalPreviewableRequestV1,
  type ProposalStrengthVariantEntryV1,
  type ProposalStrengthVariantPreviewOutcomeV1,
} from "@/app/proposalPreviewCoordinator";
import {
  AgentDiffViewer,
  type AgentDiffViewerParameterDelta,
} from "./AgentDiffViewer";
import {
  createAgentRunTelemetry,
  type AgentRunTelemetryLiveViewV1,
  type AgentRunTelemetryRecorder,
} from "@/lib/automation/agent/agentRunTelemetry";
import { AgentRunHistoryPanel } from "./AgentRunHistoryPanel";
import {
  defaultAgentRunHistoryStore,
  type AgentRunHistoryStore,
} from "@/lib/automation/agent/agentRunHistoryStore";
import type { AgentCheckpointDiffImageResultV1 } from "@/lib/automation/agent/agentCheckpointDiffImage";
import {
  createActiveLayerOpacityCandidateSession,
  type ActiveLayerOpacityCandidateSession,
} from "@/app/parameterCandidateCoordinator";
import { useDocumentTabsStore } from "@/state/documentTabsStore";
import {
  automationJobsDatabase,
  buildInteractiveRunCheckpointV1,
  buildInteractiveRunJournalProjectionV1,
  type InteractiveRunJournalProjectionV1,
} from "@/lib/automation/project/jobs";
import {
  AutomationMemoryDatabase,
  INTERACTIVE_ACTION_BY_CAPABILITY,
  type OutcomeActionProjectionIdV1,
  type OutcomeEffect,
} from "@/lib/automation/project/memory";
import {
  subscribeInteractiveAgentRunRecovery,
  type InteractiveAgentRunRecoveryLocator,
} from "@/app/interactiveAgentRunRecoveryBridge";
import { digestCanonicalJson } from "@/lib/automation/core";
import { agentRunDocumentGeneration } from "@/app/agentRunDocumentWitness";
import { automationTransientBranchActive } from "@/ui/canvas/transientDocumentLifecycle";
import {
  PROPOSAL_TARGETING_KEYS,
  agentProposalParameterLabel,
  agentProposalScalarValue,
  humanizeAgentCode as humanize,
} from "./agentProposalHumanization";
import {
  ReviewedProcedureWorkspace,
  type ReviewedProcedureExecutionLease,
} from "./ReviewedProcedureWorkspace";

type AgentRunStage =
  | "idle"
  | "preparing-preview"
  | "awaiting-consent"
  | "requesting"
  | "executing"
  | "paused"
  | "finished"
  | "stopped";
type TimelineOutcome = "ok" | "rejected" | "failed" | "skipped";
type CompanionState = "checking" | "ready" | "unavailable" | "incompatible";
type PreviewTransferState =
  "awaiting-consent" | "sent-or-may-have-been-sent" | "local-only";
type AgentExecutionOwner = "gemini" | "procedure" | null;
type AgentWorkspaceMode = "gemini" | "procedure";

interface TimelineEntry {
  readonly code: string;
  readonly detail?: string;
  readonly outcome: TimelineOutcome;
  readonly turn: number;
}

interface PreparedPreview {
  /** Monotonic local authority; never included in a provider request. */
  readonly generation: number;
  readonly input: AgentObservationSnapshotInput;
  readonly dataUrl: string;
  /** Local-only identity fence; this object is never included in provider requests. */
  readonly document: EditorDocument;
}

type ProposalDecision = "approve" | "revise" | "stop" | "feedback";

type AgentToolCallProposalV1 = Extract<AgentProposalV1, { kind: "tool-call" }>;

interface PendingProposalReview {
  readonly conversation: AgentConversationInputV1;
  readonly details: ProposalReviewDetails | null;
  /** Parsed ADR 0009 outcome expectation for this proposal, when one arrived. */
  readonly expectation: AgentOutcomeExpectationParseV1 | null;
  /** The exact proposal object under review (possibly a chosen strength variant). */
  readonly proposal: AgentProposalV1;
  /** Local-only identity fence for preview branches; never sent anywhere. */
  readonly document: EditorDocument;
  /**
   * Present only for the closed non-destructive previewable families; its
   * absence removes every Preview affordance from the review card.
   */
  readonly previewRequest: ProposalPreviewableRequestV1 | null;
  readonly resolve: (decision: ProposalDecision) => void;
}

/**
 * Locally derived visual-diff evidence for one before/after result review:
 * the checkpoint heatmap raster (when the revision-fenced capture→diff cycle
 * succeeded) plus validated scalar parameter deltas for the caption.
 */
interface ResultDiffPresentation {
  readonly heatmapDataUrl: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly parameterDeltas: readonly AgentDiffViewerParameterDelta[];
}

const EMPTY_RESULT_DIFF: ResultDiffPresentation = Object.freeze({
  heatmapDataUrl: null,
  width: null,
  height: null,
  parameterDeltas: Object.freeze([]),
});

/**
 * One milestone-deferred, already-committed reversible mutation awaiting its
 * exact human review (ADR 0010). The card carries only local display evidence
 * plus the exact-object fences its Keep/Undo decision must re-verify.
 */
interface DeferredMilestoneResult {
  readonly key: string;
  readonly turn: number;
  readonly title: string;
  readonly beforeDataUrl: string | null;
  readonly afterDataUrl: string | null;
  /** Locally derived checkpoint heatmap + caption deltas for the diff viewer. */
  readonly diff: ResultDiffPresentation;
  readonly verdict: AgentOutcomeEvaluationV1 | null;
  readonly document: EditorDocument;
  readonly revisionAfter: number;
  readonly command: object;
}

interface ProposalReviewDetails {
  readonly title: string;
  readonly target: string;
  readonly operation: string;
  readonly values: readonly Readonly<{
    readonly label: string;
    readonly value: string;
  }>[];
}

/** Closed local copy for the ADR 0009 stream stages; never model text. */
const STREAM_STAGE_COPY: Readonly<Record<AgentTurnStreamStageV1, string>> =
  Object.freeze({
    preparing: "Preparing this bounded Gemini turn…",
    "request-sent": "Request sent to Gemini…",
    "provider-response": "Receiving the Gemini response…",
    validating: "Validating the bounded proposal locally…",
  });

/** Enum-driven local copy for the closed operator-feedback policy codes. */
const OPERATOR_FEEDBACK_COPY: Readonly<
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
type ProposalPreviewCopyCodeV1 =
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
const PROPOSAL_PREVIEW_COPY: Readonly<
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

/** m:ss rendering for the live budget meter; input is already clamped ms. */
function formatTelemetryElapsed(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * The budget meter's elapsed display, owning its own 1 Hz interval. Rendered
 * only while a run is live (the meter unmounts at terminal stages), so the
 * tick re-renders this one span instead of the whole workspace.
 */
function ElapsedMeter({
  readElapsedMs,
}: {
  readonly readElapsedMs: () => number;
}) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const interval = window.setInterval(
      () => setTick((tick) => (tick + 1) % 1_000_000),
      1000,
    );
    return () => window.clearInterval(interval);
  }, []);
  return <span>Elapsed {formatTelemetryElapsed(readElapsedMs())}</span>;
}

/**
 * Streamed "Agent says" intent deltas for the in-flight turn. The host
 * publishes integrity-checked deltas through a ref-backed subscription, so
 * the ~64 deltas per turn re-render this one element rather than the whole
 * workspace. Model-authored display text renders only inside this labeled
 * block, exactly as before.
 */
function AgentSaysLiveStream({
  subscribe,
}: {
  readonly subscribe: (
    listener: (text: string | null) => void,
  ) => () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => subscribe(setText), [subscribe]);
  if (!text) return null;
  return (
    <aside
      aria-label="Agent says"
      className="mt-2 min-w-0 border-l-2 border-border pl-3"
    >
      <p className="text-[10px] font-medium uppercase tracking-wide text-muted">
        Agent says
      </p>
      <p className="mt-1 break-words text-[11px] italic leading-4 text-muted">
        {text}
      </p>
    </aside>
  );
}

/** Compact closed-copy rendering of one parsed outcome assertion. */
function expectationAssertionLine(
  assertion: AgentOutcomeExpectationV1["assertions"][number],
): string {
  const metric = humanize(assertion.metric);
  const lo = assertion.rangeBp[0];
  const hi = assertion.rangeBp[1];
  if (assertion.comparator === "increase") return `${metric} increases ${lo}–${hi} bp`;
  if (assertion.comparator === "decrease") return `${metric} decreases ${lo}–${hi} bp`;
  if (assertion.comparator === "within") return `${metric} within ${lo}–${hi} bp`;
  return `${metric} unchanged within ${hi} bp`;
}

function expectationSummaryLine(
  expectation: AgentOutcomeExpectationV1,
): string {
  return expectation.assertions.map(expectationAssertionLine).join("; ");
}

/**
 * Advisory verdict badge for one evaluated outcome expectation. Enum copy
 * only; the badge never keeps, reverts, or authorizes anything by itself.
 */
function OutcomeVerdictBadge({
  evaluation,
}: {
  readonly evaluation: AgentOutcomeEvaluationV1;
}) {
  const verdict = evaluation.verdict;
  const label =
    verdict === "pass"
      ? "Matched expectation"
      : verdict === "fail"
        ? "Did not match expectation — undo recommended"
        : "Not verifiable";
  const tone =
    verdict === "pass"
      ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-200"
      : verdict === "fail"
        ? "border-yellow-400/35 bg-yellow-400/10 text-yellow-100"
        : "border-border bg-panel text-secondary";
  return (
    <p
      className={"mt-2 rounded border px-2 py-1 text-[11px] leading-4 " + tone}
      data-agent-outcome-verdict={verdict}
      role="status"
    >
      <span className="font-medium">{label}</span>
      <span className="mt-0.5 block text-[10px] leading-4 opacity-80">
        This check is advisory. It never keeps or reverts an edit by itself.
      </span>
    </p>
  );
}

/**
 * Provider proposals are parsed into bounded, own-data structures. Read their
 * arrays and records through descriptors anyway: proposal review must not rely
 * on an inherited method or invoke a value accessor while it is only rendering
 * an approval summary.
 */
function reviewedOwnDataValue(record: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor && descriptor.enumerable && "value" in descriptor
    ? descriptor.value
    : undefined;
}

function reviewedArrayLength(value: readonly unknown[]): number {
  const descriptor = Object.getOwnPropertyDescriptor(value, "length");
  return descriptor &&
    "value" in descriptor &&
    typeof descriptor.value === "number"
    ? Math.min(descriptor.value, 32)
    : 0;
}

function reviewedValue(value: unknown): string {
  if (value === null) return "none";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  if (Array.isArray(value)) {
    let rendered = "";
    const length = reviewedArrayLength(value);
    for (let index = 0; index < length; index += 1) {
      if (index > 0) rendered += ", ";
      rendered += reviewedValue(reviewedOwnDataValue(value, String(index)));
    }
    return `[${rendered}]`;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{ ${Object.keys(record)
      .sort()
      .map(
        (key) => `${key}: ${reviewedValue(reviewedOwnDataValue(record, key))}`,
      )
      .join(", ")} }`;
  }
  return "unavailable";
}

function reviewedArgumentValue(key: string, value: unknown): string {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return agentProposalScalarValue(key, value);
  if (
    key === "params" &&
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .map(
        (parameter) =>
          `${humanize(parameter)}: ${reviewedValue(reviewedOwnDataValue(value, parameter))}`,
      )
      .join("; ");
  }
  if (key === "steps" && Array.isArray(value)) {
    let rendered = "";
    const length = reviewedArrayLength(value);
    for (let index = 0; index < length; index += 1) {
      const step = reviewedOwnDataValue(value, String(index));
      const action =
        step &&
        typeof step === "object" &&
        typeof reviewedOwnDataValue(step, "action") === "string"
          ? humanize(reviewedOwnDataValue(step, "action") as string)
          : "validated action";
      if (index > 0) rendered += "; ";
      rendered += `Step ${index + 1}: ${action}`;
    }
    return rendered;
  }
  return reviewedValue(value);
}

function proposalReviewDetails(
  proposal: AgentProposalV1,
  document: EditorDocument | null,
): ProposalReviewDetails | null {
  if (proposal.kind !== "tool-call" || !proposalConsumesMutationV1(proposal))
    return null;
  const args = proposal.args;
  const layer = typeof args.layer === "string" ? args.layer : null;
  const layerOrdinal = layer && /^layer-([1-9][0-9]{0,2})$/.exec(layer);
  const targetLayer =
    layerOrdinal && document
      ? document.layers[Number(layerOrdinal[1]) - 1]
      : null;
  const target = targetLayer
    ? `${document?.activeLayerId === targetLayer.id ? "Active layer" : `Layer ${layerOrdinal?.[1]}`} “${targetLayer.name}”`
    : layer
      ? `Observed layer ${layerOrdinal?.[1] ?? ""}`.trim()
      : args.target === "layer"
        ? "Active layer"
        : proposal.tool === "gimpshop.manage_selection"
          ? "Document selection"
          : proposal.tool === "gimpshop.resize_canvas"
            ? "Document canvas"
            : proposal.tool === "gimpshop.add_text_layer"
              ? "Document layer stack"
              : "Current document";
  const operationRaw =
    typeof args.action === "string"
      ? args.action
      : typeof args.operation === "string"
        ? args.operation
        : typeof args.op === "string"
          ? args.op
          : proposal.tool === "gimpshop.apply_recipe"
            ? "apply validated recipe"
            : proposal.tool === "gimpshop.revert_last_agent_change"
              ? "revert last Agent Run edit"
              : humanize(proposal.tool);
  const titleByTool: Partial<
    Record<Extract<AgentProposalV1, { kind: "tool-call" }>["tool"], string>
  > = {
    "gimpshop.set_layer_properties": "Change Layer Properties",
    "gimpshop.add_adjustment": "Add Non-destructive Adjustment",
    "gimpshop.transform_layer": "Transform Active Layer",
    "gimpshop.transform_raster_layer": "Flip Active Raster Layer",
    "gimpshop.resize_canvas": "Resize Canvas",
    "gimpshop.apply_portable_look": "Apply Portable Look",
    "gimpshop.add_text_layer": "Add Text Layer",
    "gimpshop.manage_effect": "Manage Non-destructive Effect",
    "gimpshop.manage_selection": "Change Selection",
    "gimpshop.manage_layer_stack": "Change Layer Stack",
    "gimpshop.apply_recipe": "Apply Closed Recipe",
    "gimpshop.revert_last_agent_change": "Revert Last Agent Run Edit",
  };
  const values = Object.keys(args)
    .sort()
    .filter((key) => !PROPOSAL_TARGETING_KEYS.has(key))
    .map((key) =>
      Object.freeze({
        label: agentProposalParameterLabel(key),
        value: reviewedArgumentValue(key, args[key]),
      }),
    );
  return Object.freeze({
    title: titleByTool[proposal.tool] ?? "Apply Reviewed Local Edit",
    target,
    operation: humanize(operationRaw),
    values: Object.freeze(values),
  });
}

/**
 * Validated scalar values from an already-parsed proposal, as the diff
 * viewer's caption model. The viewer humanizes each entry with the exact
 * proposal-review-card rules; targeting keys never become caption lines and
 * non-scalar values are dropped rather than rendered.
 */
function proposalParameterDeltas(
  proposal: AgentProposalV1,
): readonly AgentDiffViewerParameterDelta[] {
  if (proposal.kind !== "tool-call") return Object.freeze([]);
  const args = proposal.args;
  const deltas: AgentDiffViewerParameterDelta[] = [];
  const pushScalar = (parameter: string, value: unknown) => {
    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    )
      deltas.push(Object.freeze({ parameter, afterValue: value }));
  };
  for (const key of Object.keys(args).sort()) {
    if (PROPOSAL_TARGETING_KEYS.has(key)) continue;
    const value = reviewedOwnDataValue(args, key);
    if (
      key === "params" &&
      value &&
      typeof value === "object" &&
      !Array.isArray(value)
    ) {
      for (const parameter of Object.keys(
        value as Record<string, unknown>,
      ).sort())
        pushScalar(parameter, reviewedOwnDataValue(value, parameter));
      continue;
    }
    pushScalar(key, value);
  }
  return Object.freeze(deltas.slice(0, 16));
}

/**
 * Maps a reviewed proposal onto the preview coordinator's closed previewable
 * request families with the same local bindings the checked executors use.
 * Every other family returns null, which removes the Preview affordance.
 */
function proposalPreviewableRequest(
  proposal: AgentProposalV1,
  document: EditorDocument,
): ProposalPreviewableRequestV1 | null {
  if (proposal.kind !== "tool-call") return null;
  const revision = document.revision;
  const layer =
    typeof proposal.args.layer === "string" ? proposal.args.layer : "";
  if (proposal.tool === "gimpshop.manage_effect")
    return Object.freeze({
      family: "manage-effect" as const,
      documentBinding: { documentId: document.id, revision },
      layerBinding: { documentId: document.id, handle: layer, revision },
      proposal: proposal.args,
    });
  if (proposal.tool === "gimpshop.add_adjustment")
    return Object.freeze({
      family: "add-adjustment" as const,
      documentBinding: { documentId: document.id, revision },
      layerBinding: layer
        ? { documentId: document.id, handle: layer, revision }
        : null,
      proposal: proposal.args,
    });
  if (proposal.tool === "gimpshop.set_layer_properties")
    return Object.freeze({
      family: "set-layer-properties" as const,
      layerBinding: { documentId: document.id, handle: layer, revision },
      proposal: proposal.args,
    });
  return null;
}

function proposalConversationStep(
  proposal: AgentProposalV1,
): AgentConversationStepV1 {
  if (proposal.kind === "local-region-review")
    return {
      kind: "local-region-review",
      predictedEffect: "open-local-region-review",
      reviewReason: "human-region-choice-required",
    };
  if (proposal.kind !== "tool-call")
    return {
      kind: "inspect",
      predictedEffect: "inspect-current-document",
      reviewReason: "no-document-change",
    };
  if (
    proposal.tool === "gimpshop.manage_effect" ||
    proposal.tool === "gimpshop.apply_recipe"
  )
    return {
      kind: "effect",
      predictedEffect: "add-or-change-effect",
      reviewReason: "one-reversible-local-edit",
    };
  if (proposal.tool === "gimpshop.transform_raster_layer")
    return {
      kind: "transform",
      predictedEffect: "transform-active-layer",
      reviewReason: "one-reversible-local-edit",
    };
  if (proposal.tool === "gimpshop.manage_selection")
    return {
      kind: "selection",
      predictedEffect: "change-selection",
      reviewReason: "one-reversible-local-edit",
    };
  if (proposal.tool === "gimpshop.manage_layer_stack")
    return {
      kind: "layer-stack",
      predictedEffect: "change-layer-order",
      reviewReason: "one-reversible-local-edit",
    };
  return proposalConsumesMutationV1(proposal)
    ? {
        kind: "adjust",
        predictedEffect: "change-active-layer",
        reviewReason: "one-reversible-local-edit",
      }
    : {
        kind: "inspect",
        predictedEffect: "inspect-current-document",
        reviewReason: "no-document-change",
      };
}

function proposalConversation(
  goal: string,
  proposal: AgentProposalV1,
  agentIntent: string | null,
): AgentConversationInputV1 {
  const conversation: AgentConversationInputV1 = {
    version: AGENT_CONVERSATION_VERSION,
    goal: goal.slice(0, 800),
    state: {
      phase: "proposal-review",
      hydrated: false,
      actions: {
        approve: true,
        revise: true,
        stop: true,
        keepResult: false,
        revert: false,
        undo: false,
        continueFreshSegment: false,
      },
    },
    proposal: [proposalConversationStep(proposal)],
    milestone: null,
    receipt: { status: "pending", mutationCount: 0, undoAvailable: false },
    capabilityGap: null,
    lintHints: [],
    agentIntent,
  };
  return Object.freeze(conversation);
}

/**
 * Binds a toggle to the current local effect state without giving the provider
 * local IDs, names, or an opportunity to choose the state it claims to alter.
 * The opaque graph is the sole source for handles; the document supplies only
 * the matching enabled bit. Any mismatch is an unavailable local witness.
 */
function observedEffectStatesForPolicy(
  document: EditorDocument,
  graph: AgentDocumentGraphV1 | null | undefined,
): readonly AgentObservedEffectStateV1[] | null {
  if (
    !graph ||
    graph.document.revision !== document.revision ||
    graph.layers.length !== document.layers.length
  )
    return null;
  const states: AgentObservedEffectStateV1[] = [];
  for (
    let layerIndex = 0;
    layerIndex < document.layers.length;
    layerIndex += 1
  ) {
    const layer = document.layers[layerIndex];
    const graphLayer = graph.layers[layerIndex];
    if (
      !layer ||
      !graphLayer ||
      graphLayer.handle !== `layer-${layerIndex + 1}` ||
      graphLayer.effectTypes.length !== layer.effects.length
    )
      return null;
    for (
      let effectIndex = 0;
      effectIndex < layer.effects.length;
      effectIndex += 1
    ) {
      const effect = layer.effects[effectIndex];
      if (
        !effect ||
        graphLayer.effectTypes[effectIndex] !== effect.type ||
        typeof effect.enabled !== "boolean"
      )
        return null;
      states.push(
        Object.freeze({
          documentId: document.id,
          revision: document.revision,
          layer: graphLayer.handle,
          effectIndex,
          op: effect.type as AgentObservedEffectStateV1["op"],
          enabled: effect.enabled,
        }),
      );
    }
  }
  return Object.freeze(states);
}

const ACTION_LABELS = new Map(
  AUTOMATION_PHOTO_ACTIONS.map((action) => [action.id, action.label]),
);
const CAPABILITY_GAP_COPY: Readonly<Record<string, string>> = Object.freeze({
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
const STATUS_COPY: Readonly<Record<string, string>> = Object.freeze({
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
    "Exact preview prepared locally. Review the disclosure and approve the next Gemini turn.",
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
});

function nowRunId(): string {
  const entropy =
    globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  return ("agent-run-" + entropy).replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 96);
}

function fixedFailureCode(error: unknown): string {
  if (
    error instanceof AgentCompanionFailureError ||
    isAgentCompanionFailureError(error)
  )
    return error.code;
  return "local-action-failed";
}

function statusMessage(code: string): string {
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

function localMutationDetail(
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

function statusFenceMatches(
  before: AutomationEditorStatus,
  after: AutomationEditorStatus,
): boolean {
  return (
    before.document?.id === after.document?.id &&
    before.document?.revision === after.document?.revision
  );
}

function appendJournal(
  journal: readonly AgentJournalEntryV1[],
  turn: number,
  actionId: string,
  kind: AgentJournalEntryV1["kind"],
  tool: string,
  outcome: AgentJournalEntryV1["outcome"],
  sideEffect: AgentJournalEntryV1["sideEffect"],
  revisionBefore: number,
  revisionAfter: number,
  summaryCode: AgentJournalEntryV1["summaryCode"],
  errorCode: AgentJournalEntryV1["errorCode"],
): readonly AgentJournalEntryV1[] {
  return [
    ...journal,
    {
      actionId,
      errorCode,
      kind,
      outcome,
      revisionAfter,
      revisionBefore,
      sideEffect,
      summaryCode,
      tool,
      turn,
    },
  ].slice(-MAX_AGENT_JOURNAL_ENTRIES);
}

/**
 * The recovery checkpoint owns only its current raw segment. Keep the
 * already-checkpointed prefix in this tab-only bounded journal so handoff
 * receipts remain complete without rehydrating durable projections.
 */
function combinedRawJournal(
  cumulative: readonly AgentJournalEntryV1[],
  current: readonly AgentJournalEntryV1[],
): readonly AgentJournalEntryV1[] {
  return [...cumulative, ...current].slice(-MAX_AGENT_JOURNAL_ENTRIES);
}

/**
 * Returns a confirmed mutation only when it is also the latest non-skipped
 * mutation attempt. A later failed/partial mutation makes exact visual review
 * untrustworthy even if an earlier mutation had a valid receipt.
 */
function latestConfirmedMutation(
  journal: readonly AgentJournalEntryV1[],
): AgentJournalEntryV1 | null {
  for (let index = journal.length - 1; index >= 0; index -= 1) {
    const entry = journal[index];
    if (entry.sideEffect !== "mutation" || entry.outcome === "skipped")
      continue;
    if (entry.outcome !== "ok") return null;
    if (entry.tool === "gimpshop.revert_last_agent_change") {
      const isImmutableUndo = entry.revisionAfter === entry.revisionBefore - 1;
      const isResourceRestore =
        entry.revisionAfter === entry.revisionBefore + 1;
      return isImmutableUndo || isResourceRestore ? entry : null;
    }
    return entry.revisionAfter === entry.revisionBefore + 1 ? entry : null;
  }
  return null;
}

function documentMatchesConfirmedMutation(
  document: EditorDocument,
  mutation: AgentJournalEntryV1,
  runDocumentId: string,
): boolean {
  return (
    document.id === runDocumentId &&
    document.revision === mutation.revisionAfter
  );
}

function receiptHeading(entry: TimelineEntry): string {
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

/**
 * One outcome-memory projection per mutation-capable tool. The capability id
 * is the closed ADR 0010 operation class; the interactive action projection
 * is derived from the memory layer's own capability→action map instead of
 * being restated per tool.
 */
function outcomeToolProjection(
  capabilityId: AgentOperationClassV1,
  effect: OutcomeEffect,
): Readonly<{
  capabilityId: AgentOperationClassV1;
  action: OutcomeActionProjectionIdV1;
  effect: OutcomeEffect;
}> {
  return Object.freeze({
    capabilityId,
    action: INTERACTIVE_ACTION_BY_CAPABILITY[capabilityId],
    effect,
  });
}

const OUTCOME_TOOL_MAP: Readonly<
  Record<string, ReturnType<typeof outcomeToolProjection>>
> = Object.freeze({
  "gimpshop.set_layer_properties": outcomeToolProjection(
    "layer-properties",
    "layer-properties",
  ),
  "gimpshop.manage_effect": outcomeToolProjection(
    "non-destructive-effects",
    "color",
  ),
  "gimpshop.add_adjustment": outcomeToolProjection(
    "non-destructive-effects",
    "color",
  ),
  "gimpshop.manage_selection": outcomeToolProjection(
    "selection-algebra",
    "composite",
  ),
  "gimpshop.manage_layer_stack": outcomeToolProjection(
    "layer-stack",
    "layer-properties",
  ),
  "gimpshop.transform_layer": outcomeToolProjection(
    "layer-transform",
    "composite",
  ),
  "gimpshop.resize_canvas": outcomeToolProjection("canvas-size", "composite"),
  "gimpshop.apply_portable_look": outcomeToolProjection(
    "portable-looks",
    "color",
  ),
  "gimpshop.add_text_layer": outcomeToolProjection("text-creation", "composite"),
});

/**
 * The read/append surface the workspace needs from the run-history ledger.
 * `AgentRunHistoryStore` satisfies it; tests inject a deterministic fake.
 * History is strictly best-effort: a store failure never affects a run.
 */
export type AgentRunWorkspaceHistoryStore = Pick<
  AgentRunHistoryStore,
  "append" | "list" | "deleteEntry" | "clearAll"
>;

/**
 * The visible controller for one active-document Agent Run. It stores no goal,
 * preview, or provider output outside component memory; each proposal is
 * re-fenced against the local document before it can use editor authority.
 */
export function AgentRunWorkspace({
  executionAvailable,
  historyStore,
  now = Date.now,
}: {
  executionAvailable: boolean;
  /** Test seam; defaults to the shared local IndexedDB-backed store. */
  historyStore?: AgentRunWorkspaceHistoryStore;
  /** Injectable clock for telemetry and history timestamps. */
  now?: () => number;
}) {
  const procedureRunPresentation = useReviewedProcedureV3RunPresentation();
  const procedureRecoveryBlocksAcquisition =
    procedureRunPresentation.phase !== "idle";
  const actions = useCanvasActions();
  const runtime = useAutomationRuntime();
  const currentDocument = useEditorStore((state) => state.document);
  const documentTabs = useDocumentTabsStore((state) => state.tabs);
  const activeTabId = useDocumentTabsStore((state) => state.activeTabId);
  const libraryProjects = useLibraryStore((state) => state.projects);
  const libraryHydrated = useLibraryStore((state) => state.hydrated);
  const hydrateLibrary = useLibraryStore((state) => state.hydrateLibrary);
  const [companionState, setCompanionState] =
    useState<CompanionState>("checking");
  const [goal, setGoal] = useState("");
  const [preview, setPreview] = useState<PreparedPreview | null>(null);
  const [previewTransferState, setPreviewTransferState] =
    useState<PreviewTransferState>("awaiting-consent");
  const [consented, setConsented] = useState(false);
  const [authorityProfile, setAuthorityProfile] =
    useState<AgentAuthorityProfileId>("interactive-s");
  const [pendingProposalReview, setPendingProposalReview] =
    useState<PendingProposalReview | null>(null);
  const [resultConversation, setResultConversation] =
    useState<AgentConversationInputV1 | null>(null);
  const [rememberKeptResult, setRememberKeptResult] = useState(false);
  const [starterRoute, setStarterRoute] = useState<
    AgentCapabilityStarterSelectionV1["route"] | null
  >(null);
  const [candidateSession, setCandidateSession] =
    useState<ActiveLayerOpacityCandidateSession | null>(null);
  const [candidateGenerating, setCandidateGenerating] = useState(false);
  const [checkpointStatus, setCheckpointStatus] = useState<string | null>(null);
  const [stage, setStage] = useState<AgentRunStage>("idle");
  const [statusCode, setStatusCode] = useState("checking-companion");
  const [timeline, setTimeline] = useState<readonly TimelineEntry[]>([]);
  const [turns, setTurns] = useState(0);
  const [mutations, setMutations] = useState(0);
  const [visuals, setVisuals] = useState(0);
  const [handoffProjectId, setHandoffProjectId] = useState("");
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [rendererRecoveryRequired, setRendererRecoveryRequired] =
    useState(false);
  const [receiptFeedback, setReceiptFeedback] = useState<string | null>(null);
  const [receiptCopyBusy, setReceiptCopyBusy] = useState(false);
  const [capabilityBrowserOpen, setCapabilityBrowserOpen] = useState(false);
  const [workspaceMode, setWorkspaceMode] =
    useState<AgentWorkspaceMode>("gemini");
  const [executionOwner, setExecutionOwner] =
    useState<AgentExecutionOwner>(null);
  const [procedureRecoveryBusy, setProcedureRecoveryBusy] = useState(false);
  /** Closed ADR 0009 stream stage for the in-flight turn; enum copy only. */
  const [streamStage, setStreamStage] = useState<AgentTurnStreamStageV1 | null>(
    null,
  );
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);
  /** Advisory outcome evaluation for the currently displayed result card. */
  const [resultVerdict, setResultVerdict] =
    useState<AgentOutcomeEvaluationV1 | null>(null);
  const [resultDiff, setResultDiff] = useState<ResultDiffPresentation | null>(
    null,
  );
  const [proposalPreviewImage, setProposalPreviewImage] = useState<Readonly<{
    dataUrl: string;
    width: number;
    height: number;
  }> | null>(null);
  const [proposalPreviewNotice, setProposalPreviewNotice] = useState<
    string | null
  >(null);
  const [proposalPreviewBusy, setProposalPreviewBusy] = useState(false);
  const [strengthVariants, setStrengthVariants] = useState<
    readonly ProposalStrengthVariantEntryV1[] | null
  >(null);
  const [deferredResults, setDeferredResults] = useState<
    readonly DeferredMilestoneResult[]
>([]);
  const controllerRef = useRef<AbortController | null>(null);
  /** Mirrors deferredResults for the serial async run loop. */
  const deferredResultsRef = useRef<readonly DeferredMilestoneResult[]>([]);
  /** ADR 0010 session allowlist state mirrored from the trust dial. */
  const allowlistStateRef = useRef<AgentOperationAllowlistStateV1 | null>(null);
  /** The trust dial position last confirmed through its host boundary. */
  const trustDialModeRef = useRef<AgentTrustModeV1>("review-every-change");
  /** A classified, consent-proven feedback turn staged by the review surface. */
  /** One-shot swap staged by an explicit strength-variant choice (this review only). */
  const approvedProposalOverrideRef = useRef<AgentToolCallProposalV1 | null>(
    null,
  );
  /** Lazily created per review session; disposed whenever the review resolves. */
  const proposalPreviewCoordinatorRef = useRef<ProposalPreviewCoordinator | null>(
    null,
  );
  const compareStrengthsButtonRef = useRef<HTMLButtonElement | null>(null);
  const variantSheetContainerRef = useRef<HTMLDivElement | null>(null);
  /** Per-run telemetry recorder (ADR-neutral: counters and latency only). */
  const telemetryRef = useRef<AgentRunTelemetryRecorder | null>(null);
  /** One history append per run key; failures never affect the run. */
  const historyPersistRef = useRef<{
    runKey: string | null;
    persisted: boolean;
  }>({ runKey: null, persisted: false });
  const pendingOperatorFeedbackRef = useRef<AgentOperatorFeedbackV1 | null>(
    null,
  );
  const executionOwnerRef = useRef<AgentExecutionOwner>(null);
  const providerExecutionGenerationRef = useRef(0);
  const procedureExecutionGenerationRef = useRef(0);
  const procedureAbortRef = useRef<(() => void) | null>(null);
  const pauseRequestedRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const previewPendingRef = useRef(false);
  const previewPreparationRef = useRef(false);
  const previewPreparationPurposeRef = useRef<
    "provider-review" | "post-commit-review" | "local-recovery" | null
  >(null);
  const previewGenerationRef = useRef(0);
  /** Consent is valid only for this exact prepared-preview generation. */
  const consentGenerationRef = useRef<number | null>(null);
  const consentProfileRef = useRef<AgentAuthorityProfileId | null>(null);
  const prepareButtonRef = useRef<HTMLButtonElement | null>(null);
  const geminiTabRef = useRef<HTMLButtonElement | null>(null);
  const procedureTabRef = useRef<HTMLButtonElement | null>(null);
  const capabilityBrowserButtonRef = useRef<HTMLButtonElement | null>(null);
  const goalInputRef = useRef<HTMLTextAreaElement | null>(null);
  const candidateGenerateButtonRef = useRef<HTMLButtonElement | null>(null);
  const capabilityHandoffFocusRef = useRef<
    "candidate" | "goal" | "procedure" | "external" | null
  >(null);
  const reviewConsentRef = useRef<HTMLInputElement | null>(null);
  const projectLProfileRef = useRef<HTMLButtonElement | null>(null);
  /**
   * A Jobs visit is an explicit UI handoff, not execution authority.  Keep a
   * fresh, component-local token so only the Project L visit we opened can
   * return focus here when that dialog closes.
   */
  const projectLJobsOpenerTokenRef = useRef<string | null>(null);
  const reviewRequiredHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const proposalDetailsHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const checkpointStatusRef = useRef<HTMLParagraphElement | null>(null);
  const rendererWarningRef = useRef<HTMLDivElement | null>(null);
  const localRegionRecoveryRef = useRef<HTMLDivElement | null>(null);
  const reviewFocusRequestedRef = useRef(false);
  const rendererRecoveryRequiredRef = useRef(false);
  const documentIdentityRef = useRef<EditorDocument | null>(currentDocument);
  /** Display-only listeners for the in-flight turn's streamed intent deltas. */
  const agentSaysLiveListenersRef = useRef(
    new Set<(text: string | null) => void>(),
  );
  const lastProviderDispatchStartedAtRef = useRef<number | null>(null);
  const runIdRef = useRef<string | null>(null);
  const runGoalRef = useRef<string | null>(null);
  /** Exact object identity for the document that owns the current live run. */
  const runDocumentRef = useRef<EditorDocument | null>(null);
  const journalRef = useRef<readonly AgentJournalEntryV1[]>([]);
  /** Tab-only raw receipt history; intentionally independent of Jobs data. */
  const cumulativeRawJournalRef = useRef<readonly AgentJournalEntryV1[]>([]);
  /** Latest-first, safe numerical reads only; never pixels or local identities. */
  const readResultsRef = useRef<readonly AgentReadResultV1[]>([]);
  /** Local numerical checkpoint receipts only; no pixel buffers enter React state. */
  const checkpointDiffResultsRef = useRef<
    readonly AgentCheckpointDiffReceiptV1[]
  >([]);
  const pendingCheckpointDiffRef = useRef(false);
  const checkpointBaselineDocumentRef = useRef<EditorDocument | null>(null);
  const selectRectReviewProposalRef =
    useRef<AgentSelectRectAdvisoryBindingV2 | null>(null);
  const selectRectReviewLiveRef = useRef<Pick<
    AgentSelectRectAdvisoryLiveContextV2,
    "actionId" | "actionDigest" | "observationDigest"
  > | null>(null);
  /** In-memory object-identity proof for the one immediately preceding Agent edit. */
  const mutationCheckpointRef = useRef<AgentMutationCheckpoint | null>(null);
  /**
   * Exact-object authority for a single local result capture. It exists only
   * after the latest non-skipped mutation receipt proves the current document
   * revision, and never grants a provider turn or another mutation.
   */
  const localReviewRecoveryRef = useRef<{
    readonly document: EditorDocument;
    readonly revision: number;
  } | null>(null);
  /** Local-only no-progress fence; provider payloads never receive this digest. */
  const rejectedProposalRef = useRef<{
    readonly count: number;
    readonly signature: string;
  } | null>(null);
  /**
   * React state is deliberately not the mutation authority: a same-tick
   * reentrant store subscriber can commit before React renders. This counter
   * is the synchronous, per-run budget fence used for dispatch decisions.
   */
  const mutationsRef = useRef(0);
  const mountedRef = useRef(true);
  const pendingProposalReviewRef = useRef<PendingProposalReview | null>(null);
  const interactiveCheckpointRef = useRef<{
    readonly jobId: string;
    readonly digest: string;
  } | null>(null);
  const runBindingsRef = useRef<{
    readonly goal: string;
    readonly source: string;
    readonly catalog: string;
    readonly engine: string;
  } | null>(null);
  const checkpointWritingRef = useRef(false);
  const checkpointEpochRef = useRef(0);
  /** Redacted recovery metadata only; never proposal, goal prose, or authority. */
  const hydratedCheckpointRef = useRef<unknown>(null);
  /** Persisted redacted receipts are retained only to extend their integrity chain. */
  const persistedCheckpointJournalRef = useRef<
    readonly InteractiveRunJournalProjectionV1[]
  >([]);
  const resultEligibilityRef = useRef<{
    readonly document: EditorDocument;
    readonly revision: number;
    readonly generation: number;
    readonly command: object;
    readonly tool: string;
    readonly visualEvidence: boolean;
    used: boolean;
  } | null>(null);
  const outcomeMemoryDatabaseRef = useRef<AutomationMemoryDatabase | null>(
    null,
  );
  const candidateGenerationRef = useRef(0);
  if (!outcomeMemoryDatabaseRef.current)
    outcomeMemoryDatabaseRef.current = new AutomationMemoryDatabase();

  useEffect(() => {
    if (pendingProposalReview?.details)
      proposalDetailsHeadingRef.current?.focus({ preventScroll: true });
  }, [pendingProposalReview]);

  const acquireProcedureExecutionLease =
    useCallback((): ReviewedProcedureExecutionLease | null => {
      if (
        !executionAvailable ||
        procedureRecoveryBlocksAcquisition ||
        controllerRef.current ||
        executionOwnerRef.current !== null
      ) {
        return null;
      }
      const coordinated = reviewedProcedureV3RunCoordinator.acquire(() =>
        procedureAbortRef.current?.(),
      );
      if (!coordinated) return null;
      const generation = coordinated.generation;
      procedureExecutionGenerationRef.current = generation;
      executionOwnerRef.current = "procedure";
      setExecutionOwner("procedure");
      let released = false;
      return Object.freeze({
        generation,
        isActive: () =>
          !released &&
          coordinated.isActive() &&
          executionOwnerRef.current === "procedure" &&
          procedureExecutionGenerationRef.current === generation,
        release: () => {
          if (released) return;
          released = true;
          if (
            executionOwnerRef.current === "procedure" &&
            procedureExecutionGenerationRef.current === generation
          ) {
            executionOwnerRef.current = null;
            if (mountedRef.current) setExecutionOwner(null);
          }
          coordinated.release();
        },
        onExactPublication: () => coordinated.onExactPublication(),
        detach: () => coordinated.detach(),
        settle: (outcome: "idle" | "recovery-required" | "quarantined") =>
          coordinated.settle(outcome),
      });
    }, [executionAvailable, procedureRecoveryBlocksAcquisition]);

  const addTimeline = useCallback(
    (code: string, outcome: TimelineOutcome, turn = 0, detail?: string) => {
      setTimeline((entries) =>
        [
          ...entries,
          { code, ...(detail ? { detail } : {}), outcome, turn },
        ].slice(-12),
      );
      setStatusCode(code);
    },
    [],
  );

  const publishAgentSaysLive = useCallback((text: string | null) => {
    for (const listener of agentSaysLiveListenersRef.current) listener(text);
  }, []);

  const subscribeAgentSaysLive = useCallback(
    (listener: (text: string | null) => void) => {
      agentSaysLiveListenersRef.current.add(listener);
      return () => {
        agentSaysLiveListenersRef.current.delete(listener);
      };
    },
    [],
  );

  /** The single owner of the deferred-milestone list's ref/state pair. */
  const commitDeferredResults = useCallback(
    (next: readonly DeferredMilestoneResult[]) => {
      deferredResultsRef.current = next;
      setDeferredResults(next);
    },
    [],
  );

  const recordOneMutation = useCallback(() => {
    const next = Math.min(
      AGENT_RUN_OPERATIONAL_BUDGET.maxMutations,
      mutationsRef.current + 1,
    );
    mutationsRef.current = next;
    setMutations(next);
    return next;
  }, []);

  const consumeRemainingMutationAuthority = useCallback(() => {
    mutationsRef.current = AGENT_RUN_OPERATIONAL_BUDGET.maxMutations;
    setMutations(AGENT_RUN_OPERATIONAL_BUDGET.maxMutations);
  }, []);

  const previewAuthorityMatches = useCallback(
    (candidate: PreparedPreview | null, requiresConsent: boolean): boolean => {
      if (
        !candidate ||
        previewPreparationRef.current ||
        candidate.generation !== previewGenerationRef.current ||
        useEditorStore.getState().document !== candidate.document ||
        candidate.document.id !== candidate.input.documentId ||
        candidate.document.revision !== candidate.input.documentRevision
      ) {
        return false;
      }
      if (
        requiresConsent &&
        (!previewPendingRef.current ||
          consentGenerationRef.current !== candidate.generation ||
          consentProfileRef.current !== "interactive-s")
      )
        return false;
      try {
        const status = window.gimpshopAutomation?.getStatus();
        return (
          status?.document?.id === candidate.input.documentId &&
          status.document.revision === candidate.input.documentRevision
        );
      } catch {
        return false;
      }
    },
    [],
  );

  const checkCompanion = useCallback(async () => {
    setCompanionState("checking");
    setStatusCode("checking-companion");
    try {
      const status = await getAgentCompanionStatus();
      if (!mountedRef.current) return;
      if (!status.ready) {
        if (status.reason === "incompatible") {
          setCompanionState("incompatible");
          setStatusCode("companion-incompatible");
        } else {
          setCompanionState("unavailable");
          setStatusCode("companion-unavailable");
        }
      } else {
        setCompanionState("ready");
        setStatusCode("companion-ready");
      }
    } catch {
      if (mountedRef.current) {
        setCompanionState("unavailable");
        setStatusCode("companion-unavailable");
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void checkCompanion();
    return () => {
      mountedRef.current = false;
    };
  }, [checkCompanion]);

  useEffect(() => {
    if (!libraryHydrated) void hydrateLibrary();
  }, [hydrateLibrary, libraryHydrated]);

  useEffect(() => {
    if (
      handoffProjectId &&
      libraryProjects.some((project) => project.id === handoffProjectId)
    )
      return;
    setHandoffProjectId(libraryProjects[0]?.id ?? "");
  }, [handoffProjectId, libraryProjects]);

  const invalidatePreviewAuthority = useCallback(
    (options?: {
      preserveLocalRecovery?: boolean;
      preserveGeneration?: boolean;
    }) => {
      selectRectReviewProposalRef.current = null;
      selectRectReviewLiveRef.current = null;
      const generation = options?.preserveGeneration
        ? previewGenerationRef.current
        : previewGenerationRef.current + 1;
      if (!options?.preserveGeneration)
        previewGenerationRef.current = generation;
      previewPendingRef.current = false;
      consentGenerationRef.current = null;
      consentProfileRef.current = null;
      setPreview(null);
      setPreviewTransferState("awaiting-consent");
      setConsented(false);
      if (!options?.preserveLocalRecovery)
        localReviewRecoveryRef.current = null;
      return generation;
    },
    [],
  );

  /**
   * Detaches every provider/checkpoint authority at a hard run boundary — a
   * checked human Undo or a milestone-assertion auto-undo — so the reverted
   * state can never be resent. Divergences between the sites are explicit:
   *
   * - `runDocument` keeps the live store document bound for continuing display
   *   state (the in-loop auto-undo site), or `null` to close the run entirely.
   * - The in-loop auto-undo site deliberately leaves renderer-recovery and
   *   pause/stop flags untouched (`resetInteractionFlags: false`): the run
   *   loop is still unwinding and settles them itself.
   */
  const detachRunAuthority = useCallback(
    (options: {
      readonly runDocument: EditorDocument | null;
      readonly resetInteractionFlags: boolean;
    }) => {
      providerExecutionGenerationRef.current += 1;
      runIdRef.current = null;
      runGoalRef.current = null;
      runDocumentRef.current = options.runDocument;
      runBindingsRef.current = null;
      hydratedCheckpointRef.current = null;
      interactiveCheckpointRef.current = null;
      persistedCheckpointJournalRef.current = [];
      checkpointEpochRef.current += 1;
      checkpointDiffResultsRef.current = Object.freeze([]);
      pendingCheckpointDiffRef.current = false;
      checkpointBaselineDocumentRef.current = null;
      mutationCheckpointRef.current = null;
      localReviewRecoveryRef.current = null;
      rejectedProposalRef.current = null;
      resultEligibilityRef.current = null;
      if (options.resetInteractionFlags) {
        rendererRecoveryRequiredRef.current = false;
        pauseRequestedRef.current = false;
        stopRequestedRef.current = false;
      }
      invalidatePreviewAuthority();
      if (options.resetInteractionFlags) setRendererRecoveryRequired(false);
    },
    [invalidatePreviewAuthority],
  );

  /** Resolves exactly once; a late click cannot revive a discarded proposal. */
  /**
   * Disposes the per-review preview coordinator (the coordinator itself
   * proves restore before its cancelled outcomes resolve) and clears every
   * transient preview artifact. Safe to call repeatedly; never touches run,
   * consent, or budget state.
   */
  const teardownProposalPreview = useCallback(() => {
    proposalPreviewCoordinatorRef.current?.dispose();
    proposalPreviewCoordinatorRef.current = null;
    if (!mountedRef.current) return;
    setProposalPreviewImage(null);
    setProposalPreviewNotice(null);
    setProposalPreviewBusy(false);
    setStrengthVariants(null);
  }, []);

  const resolvePendingProposalReview = useCallback(
    (decision: ProposalDecision) => {
      const pending = pendingProposalReviewRef.current;
      if (!pending) return;
      pendingProposalReviewRef.current = null;
      // A staged strength-variant swap belongs to this review alone.
      if (decision !== "approve") approvedProposalOverrideRef.current = null;
      teardownProposalPreview();
      setPendingProposalReview(null);
      setFeedbackNotice(null);
      pending.resolve(decision);
    },
    [teardownProposalPreview],
  );

  const awaitProposalReview = useCallback(
    (
      conversation: AgentConversationInputV1,
      details: ProposalReviewDetails | null,
      expectation: AgentOutcomeExpectationParseV1 | null,
      proposal: AgentProposalV1,
      reviewDocument: EditorDocument,
      signal: AbortSignal,
    ): Promise<ProposalDecision> =>
      new Promise((resolve) => {
        let settled = false;
        const finish = (decision: ProposalDecision) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", abort);
          resolve(decision);
        };
        const abort = () => finish("stop");
        // Install this before rendering the actionable review UI. Abort/Stop wins
        // even if a click and a late provider completion occur in the same tick.
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) return abort();
        const pending: PendingProposalReview = Object.freeze({
          conversation,
          details,
          expectation,
          proposal,
          document: reviewDocument,
          previewRequest: proposalPreviewableRequest(proposal, reviewDocument),
          resolve: finish,
        });
        pendingProposalReviewRef.current = pending;
        setPendingProposalReview(pending);
      }),
    [],
  );

  const clearRunForDocumentChange = useCallback(() => {
    // A same-id/revision replacement is still a different authority object.
    // Detach every live-run witness before the new document can prepare or
    // dispatch a provider turn; the redacted Jobs record remains durable.
    providerExecutionGenerationRef.current += 1;
    stopRequestedRef.current = true;
    resolvePendingProposalReview("stop");
    controllerRef.current?.abort();
    runIdRef.current = null;
    runGoalRef.current = null;
    runDocumentRef.current = null;
    runBindingsRef.current = null;
    interactiveCheckpointRef.current = null;
    persistedCheckpointJournalRef.current = [];
    checkpointEpochRef.current += 1;
    journalRef.current = [];
    cumulativeRawJournalRef.current = [];
    readResultsRef.current = Object.freeze([]);
    checkpointDiffResultsRef.current = Object.freeze([]);
    pendingCheckpointDiffRef.current = false;
    mutationCheckpointRef.current = null;
    resultEligibilityRef.current = null;
    rejectedProposalRef.current = null;
    rendererRecoveryRequiredRef.current = false;
    setRendererRecoveryRequired(false);
    mutationsRef.current = 0;
    invalidatePreviewAuthority();
    setResultConversation(null);
    setResultVerdict(null);
    setResultDiff(null);
    // A document switch expires the run's allowlist scope and its deferred
    // review debt together; the trust dial resets itself via its scope props.
    commitDeferredResults([]);
    pendingOperatorFeedbackRef.current = null;
    setRememberKeptResult(false);
    setTurns(0);
    setMutations(0);
    setVisuals(0);
    setStage("stopped");
    setStatusCode("document-changed-during-action");
    setTimeline([
      { code: "document-changed-during-action", outcome: "failed", turn: 0 },
    ]);
    setCheckpointStatus(
      "The active document changed. The previous Agent Run was cleared; prepare a fresh exact preview for this document.",
    );
  }, [commitDeferredResults, invalidatePreviewAuthority, resolvePendingProposalReview]);

  // Document identity is an authority boundary. A same-id/revision object
  // replacement must remove old pixels and consent before another turn could
  // observe them; a preview captured for the new exact object is retained.
  useEffect(() => {
    // The store raises its isolation flag around exactly the disposable
    // reverted-document window, so a transient branch publication (proposal
    // previews, strength variants, and the sibling candidate sheet) never
    // reads as an operator document switch; the settle path re-checks
    // identity fail-closed once the branch restores.
    if (automationTransientBranchActive(useEditorStore.getState())) return;
    const changed = documentIdentityRef.current !== currentDocument;
    documentIdentityRef.current = currentDocument;
    if (!changed) return;
    if (
      runDocumentRef.current !== null &&
      runDocumentRef.current !== currentDocument
    ) {
      clearRunForDocumentChange();
      return;
    }
    if (
      preview?.document === currentDocument &&
      preview.generation === previewGenerationRef.current
    )
      return;
    invalidatePreviewAuthority();
  }, [
    clearRunForDocumentChange,
    currentDocument,
    invalidatePreviewAuthority,
    preview,
  ]);

  useEffect(() => {
    if (
      !reviewFocusRequestedRef.current ||
      preview?.document !== currentDocument
    )
      return;
    const target =
      reviewRequiredHeadingRef.current ??
      (previewPendingRef.current ? reviewConsentRef.current : null);
    if (!target) return;
    reviewFocusRequestedRef.current = false;
    target.focus();
  }, [currentDocument, preview, previewTransferState, stage, statusCode]);

  useEffect(() => {
    if (rendererRecoveryRequired) rendererWarningRef.current?.focus();
  }, [rendererRecoveryRequired]);

  useEffect(() => {
    const newest = timeline[timeline.length - 1];
    if (
      newest?.code === "local-review-project-add-failed" ||
      newest?.code === "local-review-handoff-failed"
    ) {
      localRegionRecoveryRef.current?.focus();
    }
  }, [timeline]);
  useEffect(() => {
    const restoreProjectLFocus = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail = event.detail;
      if (
        !detail ||
        typeof detail !== "object" ||
        (detail as { opener?: unknown }).opener !== "project-l" ||
        (detail as { token?: unknown }).token !==
          projectLJobsOpenerTokenRef.current
      )
        return;
      // One closure signal consumes the token. A late duplicate must not steal
      // focus from the user's next action.
      projectLJobsOpenerTokenRef.current = null;
      window.requestAnimationFrame(() =>
        projectLProfileRef.current?.focus({ preventScroll: true }),
      );
    };
    window.addEventListener(
      "gimpshop:automation-jobs-closed",
      restoreProjectLFocus,
    );
    return () =>
      window.removeEventListener(
        "gimpshop:automation-jobs-closed",
        restoreProjectLFocus,
      );
  }, []);

  useEffect(
    () => () => {
      mountedRef.current = false;
      previewGenerationRef.current += 1;
      consentGenerationRef.current = null;
      consentProfileRef.current = null;
      localReviewRecoveryRef.current = null;
      selectRectReviewProposalRef.current = null;
      selectRectReviewLiveRef.current = null;
      controllerRef.current?.abort();
      providerExecutionGenerationRef.current += 1;
      candidateGenerationRef.current += 1;
      procedureExecutionGenerationRef.current += 1;
      executionOwnerRef.current = null;
      approvedProposalOverrideRef.current = null;
      // Unmount teardown: the coordinator cancels its live branch
      // cooperatively and proves restore before resolving.
      proposalPreviewCoordinatorRef.current?.dispose();
      proposalPreviewCoordinatorRef.current = null;
    },
    [],
  );

  const prepareExactPreview = useCallback(
    async (
      options: {
        resetVisualBudget?: boolean;
        purpose?: "provider-review" | "post-commit-review" | "local-recovery";
      } = {},
    ): Promise<PreparedPreview | null> => {
      if (previewPreparationRef.current) return null;
      const purpose = options.purpose ?? "provider-review";
      // Revoke an older checked preview synchronously, before the first await.
      // A late capture can only publish if this exact generation remains live.
      const generation = invalidatePreviewAuthority({
        preserveLocalRecovery: purpose !== "provider-review",
      });
      previewPreparationRef.current = true;
      previewPreparationPurposeRef.current = purpose;
      const api = window.gimpshopAutomation;
      const expectedDocument = useEditorStore.getState().document;
      let before: AutomationEditorStatus | undefined;
      try {
        before = api?.getStatus();
      } catch {
        setStage("stopped");
        addTimeline("exact-preview-unavailable", "failed");
        previewPreparationRef.current = false;
        return null;
      }
      const visualCount = options.resetVisualBudget ? 0 : visuals;
      if (visualCount >= AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations) {
        setStage("finished");
        addTimeline("visual-budget-exhausted", "rejected");
        previewPreparationRef.current = false;
        return null;
      }
      if (
        !api ||
        !actions ||
        !before?.document ||
        !expectedDocument ||
        expectedDocument.id !== before.document.id ||
        expectedDocument.revision !== before.document.revision
      ) {
        addTimeline("document-or-canvas-unavailable", "rejected");
        previewPreparationRef.current = false;
        return null;
      }
      const beforeDocument = before.document;
      setStage("preparing-preview");
      setStatusCode("preparing-exact-preview");
      try {
        const previewIsCurrent = () => {
          const after = api.getStatus();
          return (
            mountedRef.current &&
            previewGenerationRef.current === generation &&
            statusFenceMatches(before, after) &&
            useEditorStore.getState().document === expectedDocument
          );
        };
        const adaptiveCapture = await captureAdaptiveAgentPreview({
          capture: async () =>
            actions.snapshotComposite({
              documentId: beforeDocument.id,
              expectedDocument,
              expectedRevision: beforeDocument.revision,
              includeDataUrl: true,
              maxBytes: 1024 * 1024,
              maxEdge: 768,
              minEdge: 128,
            }),
          isCurrent: previewIsCurrent,
        });
        if (
          adaptiveCapture.kind !== "success" ||
          !adaptiveCapture.capture.dataUrl
        ) {
          throw new Error("snapshot-unavailable");
        }
        const snapshot = adaptiveCapture.capture;
        if (!previewIsCurrent()) {
          throw new Error("stale-preview");
        }
        const input: AgentObservationSnapshotInput = {
          byteLength: snapshot.blob.size,
          dataUrl: snapshot.dataUrl,
          documentId: beforeDocument.id,
          documentRevision: beforeDocument.revision,
          height: snapshot.height,
          sha256: await sha256Blob(snapshot.blob),
          width: snapshot.width,
        };
        if (!previewIsCurrent()) throw new Error("stale-preview");
        const prepared = {
          dataUrl: snapshot.dataUrl,
          document: expectedDocument,
          generation,
          input,
        };
        if (!mountedRef.current || previewGenerationRef.current !== generation)
          throw new Error("stale-preview");
        const localOnly =
          purpose === "local-recovery" || stopRequestedRef.current;
        setPreview(prepared);
        setPreviewTransferState(localOnly ? "local-only" : "awaiting-consent");
        previewPendingRef.current = !localOnly;
        setConsented(false);
        setVisuals((count) => (options.resetVisualBudget ? 1 : count + 1));
        if (localOnly) {
          setStage("stopped");
          addTimeline("final-preview-prepared-locally", "ok");
        } else {
          setStage("awaiting-consent");
          addTimeline("exact-preview-prepared", "ok");
        }
        return prepared;
      } catch {
        setStage("stopped");
        if (purpose !== "provider-review") {
          rendererRecoveryRequiredRef.current = true;
          setRendererRecoveryRequired(true);
        }
        addTimeline("exact-preview-unavailable", "failed");
        return null;
      } finally {
        previewPreparationRef.current = false;
        previewPreparationPurposeRef.current = null;
      }
    },
    [actions, addTimeline, invalidatePreviewAuthority, visuals],
  );

  const executeProposal = useCallback(
    async (
      proposal: AgentProposalV1,
      actionId: string,
      actionDigest: string,
      turn: number,
      runGoal: string,
      observedStatus: AutomationEditorStatus,
      observedDocument: EditorDocument,
      observation: Awaited<ReturnType<typeof buildAgentObservationV1>>,
      signal: AbortSignal,
    ): Promise<"continue" | "pause" | "finish" | "stop"> => {
      const api = window.gimpshopAutomation;
      if (!api) return "stop";
      const stoppedBeforeExecution = () =>
        signal.aborted || stopRequestedRef.current;
      /** Passed into direct executors so a queued Web Lock cannot outlive Stop. */
      const assertRunStillActive = () =>
        !signal.aborted &&
        !stopRequestedRef.current &&
        executionOwnerRef.current === "gemini" &&
        controllerRef.current?.signal === signal &&
        runIdRef.current !== null &&
        runGoalRef.current === runGoal;
      if (stoppedBeforeExecution()) return "stop";
      const revisionBefore = observedStatus.document?.revision ?? 0;

      let currentStatus: AutomationEditorStatus;
      let staleReason: Awaited<
        ReturnType<typeof agentObservationFenceStaleness>
      >;
      try {
        currentStatus = api.getStatus();
        staleReason = await agentObservationFenceStaleness(
          observation,
          currentStatus,
          [],
        );
      } catch {
        addTimeline("observation-fence-check-failed", "failed", turn);
        setStage("stopped");
        return "stop";
      }
      // Stop can arrive while the async fence digest is in flight. No local
      // action may begin after it wins, even when the fence itself is valid.
      if (stoppedBeforeExecution()) return "stop";
      if (staleReason) {
        addTimeline("stale-" + staleReason, "rejected", turn);
        setStage("stopped");
        return "stop";
      }
      if (useEditorStore.getState().document !== observedDocument) {
        addTimeline("stale-local-document-object", "rejected", turn);
        setStage("stopped");
        return "stop";
      }

      const requireVisualReview = async (
        tool: string,
      ): Promise<"pause" | "finish"> => {
        const localFinalReview = turn >= AGENT_RUN_OPERATIONAL_BUDGET.maxTurns;
        addTimeline("visual-check-required", "ok", turn);
        reviewFocusRequestedRef.current = true;
        const prepared = await prepareExactPreview();
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          "validation",
          tool,
          prepared ? "ok" : "failed",
          prepared ? "visual-observation" : "none",
          revisionBefore,
          revisionBefore,
          prepared ? "review-required" : "no-safe-action",
          prepared ? null : "execution-failed",
        );
        if (localFinalReview) {
          if (prepared) {
            previewPendingRef.current = false;
            setPreviewTransferState("local-only");
            setConsented(false);
            addTimeline("final-preview-prepared-locally", "ok", turn);
          }
          setStage("finished");
          return "finish";
        }
        return "pause";
      };

      if (agentGoalRequiresLocalRegionReview(runGoal)) {
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          "validation",
          "none",
          "ok",
          "local-region-review",
          revisionBefore,
          revisionBefore,
          "review-required",
          null,
        );
        addTimeline("local-region-review-required", "ok", turn);
        setStage("paused");
        return "pause";
      }
      if (proposal.kind === "visual-check") return requireVisualReview("none");
      if (proposal.kind === "local-region-review") {
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          "validation",
          "none",
          "ok",
          "local-region-review",
          revisionBefore,
          revisionBefore,
          "review-required",
          null,
        );
        addTimeline("local-region-review-required", "ok", turn);
        setStage("paused");
        return "pause";
      }
      if (proposal.kind === "finish") {
        if (
          !agentJournalHasPostMutationVisualEvidenceV1(
            combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
          )
        )
          return requireVisualReview("none");
        addTimeline("agent-" + proposal.outcomeCode, "ok", turn);
        setStage("finished");
        return "finish";
      }
      if (proposal.kind === "capability-gap") {
        if (
          !agentJournalHasPostMutationVisualEvidenceV1(
            combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
          )
        )
          return requireVisualReview("none");
        addTimeline("capability-gap-" + proposal.reasonCode, "rejected", turn);
        setStage("finished");
        return "finish";
      }

      // A receipt-confirmed edit is not evidence that its visual result is
      // suitable for another edit. A provider can still repeat a proposal, so
      // enforce the inspect → act → verify checkpoint at the local authority
      // boundary before the next mutation reaches an executor.
      if (
        proposalConsumesMutationV1(proposal) &&
        !agentJournalHasPostMutationVisualEvidenceV1(
          combinedRawJournal(
            cumulativeRawJournalRef.current,
            journalRef.current,
          ),
        )
      ) {
        return requireVisualReview(proposal.tool);
      }

      // Protocol parsers deliberately use null-prototype arrays for untrusted
      // provider DTOs. The shared generic call adapter treats arrays as normal
      // JSON arrays, so detach this one closed read DTO into ordinary containers
      // before policy classification. The strict parser below remains authority.
      const rawInspectionMetrics =
        proposal.tool === "gimpshop.inspect_image" ||
        proposal.tool === "gimpshop.inspect_rect"
          ? proposal.args.metrics
          : undefined;
      const inspectionArguments =
        proposal.tool === "gimpshop.inspect_image" ||
        proposal.tool === "gimpshop.inspect_rect"
          ? {
              metrics: Array.isArray(rawInspectionMetrics)
                ? Array.from(
                    { length: rawInspectionMetrics.length },
                    (_, index) => rawInspectionMetrics[index],
                  )
                : rawInspectionMetrics,
              scope: proposal.args.scope,
              ...(proposal.tool === "gimpshop.inspect_rect"
                ? { rect: proposal.args.rect }
                : {}),
            }
          : null;
      const call =
        proposal.tool === "gimpshop.apply_recipe" ||
        proposal.tool === "gimpshop.validate_recipe"
          ? { arguments: { recipe: proposal.args }, name: proposal.tool }
          : {
              arguments: inspectionArguments ?? proposal.args,
              name: proposal.tool,
            };
      let policy: ReturnType<typeof classifyAgentExecutionCall>;
      try {
        // This is derived again at the final local execution fence, not from
        // provider arguments or a prior graph. A missing/mismatched witness is
        // intentionally passed as unavailable so effect toggles fail closed.
        const observedEffectStates = observedEffectStatesForPolicy(
          observedDocument,
          observation.documentGraph,
        );
        policy = classifyAgentExecutionCall(call, {
          activeLayerHandle: observation.documentGraph?.activeHandle ?? null,
          basedOnStatus: observedStatus,
          goal: runGoal,
          observedEffectStates: observedEffectStates ?? undefined,
          status: currentStatus,
        });
      } catch {
        addTimeline("execution-policy-check-failed", "failed", turn);
        setStage("stopped");
        return "stop";
      }
      if (policy.disposition === "local-region-review-required") {
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          "validation",
          proposal.tool,
          "ok",
          "local-region-review",
          revisionBefore,
          revisionBefore,
          "review-required",
          null,
        );
        addTimeline("local-region-review-required", "ok", turn);
        setStage("paused");
        return "pause";
      }
      if (policy.disposition === "visual-check-required") {
        return requireVisualReview(proposal.tool);
      }
      if (
        policy.disposition !== "read-only-auto-executable" &&
        policy.disposition !== "reversible-recipe-auto-executable"
      ) {
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          "validation",
          proposal.tool,
          "rejected",
          "none",
          revisionBefore,
          revisionBefore,
          "no-safe-action",
          "validation-failed",
        );
        const rejectionSignature =
          actionDigest + ":" + proposal.tool + ":" + policy.code;
        const previousRejection = rejectedProposalRef.current;
        rejectedProposalRef.current =
          previousRejection?.signature === rejectionSignature
            ? {
                count: previousRejection.count + 1,
                signature: rejectionSignature,
              }
            : { count: 1, signature: rejectionSignature };
        if (rejectedProposalRef.current.count >= 2) {
          addTimeline("repeated-rejected-proposal", "rejected", turn);
          setStage("finished");
          return "finish";
        }
        addTimeline(policy.code, "rejected", turn, policy.message);
        return "continue";
      }

      if (stoppedBeforeExecution()) return "stop";
      setStage("executing");
      let mutationCounted = false;
      const stopForUncertainCommit = async (
        tool: string,
        code:
          | "commit-state-uncertain"
          | "rollback-integrity-failed" = "commit-state-uncertain",
        revisionAfter = revisionBefore,
      ): Promise<"stop"> => {
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          "execution",
          tool,
          "failed",
          "mutation",
          revisionBefore,
          revisionAfter,
          "review-required",
          "execution-failed",
        );
        if (!mutationCounted) {
          recordOneMutation();
          mutationCounted = true;
        }
        addTimeline(code, "failed", turn);
        const prepared = await prepareExactPreview();
        if (prepared) {
          previewPendingRef.current = false;
          setPreviewTransferState("local-only");
          setConsented(false);
          addTimeline("final-preview-prepared-locally", "ok", turn);
        }
        setStage("stopped");
        return "stop";
      };
      const prepareLocalOnlyRecovery = async (
        reviewActionId: string,
        revisionAfter: number,
      ): Promise<void> => {
        const prepared = await prepareExactPreview();
        if (!prepared) return;
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          reviewActionId,
          "validation",
          "none",
          "ok",
          "visual-observation",
          revisionAfter,
          revisionAfter,
          "review-required",
          null,
        );
        previewPendingRef.current = false;
        setPreviewTransferState("local-only");
        setConsented(false);
        addTimeline("final-preview-prepared-locally", "ok", turn);
      };
      const takePriorCheckpoint = (): AgentMutationCheckpoint | null => {
        const checkpoint = mutationCheckpointRef.current;
        mutationCheckpointRef.current = null;
        return checkpoint;
      };
      const acceptedSuccessorRef: { current: EditorDocument | null } = {
        current: null,
      };
      const acceptCheckedDocumentSuccessor = (successor: EditorDocument) => {
        if (
          acceptedSuccessorRef.current !== null ||
          // Stop may win synchronously from a store subscriber immediately
          // after publication. The checked executor must still be allowed to
          // identify that already-committed successor so the run can record
          // and review the side effect; Stop only forbids later work.
          executionOwnerRef.current !== "gemini" ||
          controllerRef.current?.signal !== signal ||
          runIdRef.current === null ||
          runGoalRef.current !== runGoal ||
          runDocumentRef.current !== observedDocument ||
          successor === observedDocument ||
          successor.id !== observedDocument.id ||
          useEditorStore.getState().document !== successor
        )
          return;
        acceptedSuccessorRef.current = successor;
        runDocumentRef.current = successor;
      };
      const result = await executeAgentLocalToolV1({
        actionDigest,
        actions,
        args: proposal.args,
        assertActive: assertRunStillActive,
        getStatus: api.getStatus,
        observation,
        observedDocument,
        observedStatus,
        onCheckedDocumentSuccessor: acceptCheckedDocumentSuccessor,
        runtime,
        signal,
        takePriorCheckpoint,
        tool: proposal.tool,
      });
      if (
        (signal.aborted || stopRequestedRef.current) &&
        result.kind !== "committed" &&
        result.kind !== "uncertain" &&
        result.kind !== "attention-required"
      )
        return "stop";
      const documentAfterExecution = useEditorStore.getState().document;
      const acceptedSuccessor = acceptedSuccessorRef.current;
      if (
        result.kind === "committed" &&
        (acceptedSuccessor === null ||
          documentAfterExecution !== acceptedSuccessor ||
          result.revisionAfter !== acceptedSuccessor.revision)
      ) {
        clearRunForDocumentChange();
        return "stop";
      }
      if (
        (result.kind === "uncertain" || result.kind === "attention-required") &&
        documentAfterExecution !== observedDocument &&
        documentAfterExecution !== acceptedSuccessor
      ) {
        clearRunForDocumentChange();
        return "stop";
      }
      if (result.kind === "uncertain") {
        return stopForUncertainCommit(
          proposal.tool,
          result.code,
          result.revisionAfter,
        );
      }
      if (result.kind === "attention-required") {
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          "execution",
          proposal.tool,
          "failed",
          "mutation",
          result.revisionBefore,
          result.revisionAfter,
          "review-required",
          "execution-failed",
        );
        if (result.code === "partial-revision-change") {
          if (!mutationCounted) {
            recordOneMutation();
            mutationCounted = true;
          }
          addTimeline("partial-mutation-needs-attention", "failed", turn);
          await prepareLocalOnlyRecovery(
            "abnormal-review-" + turn.toString(),
            result.revisionAfter,
          );
        } else {
          consumeRemainingMutationAuthority();
          readResultsRef.current = Object.freeze([]);
          checkpointDiffResultsRef.current = Object.freeze([]);
          pendingCheckpointDiffRef.current = false;
          addTimeline("reentrant-mutation-needs-attention", "failed", turn);
          await prepareLocalOnlyRecovery(
            "reentrant-review-" + turn.toString(),
            result.revisionAfter,
          );
        }
        setStage("stopped");
        return "stop";
      }
      if (result.kind === "stale" || result.kind === "cancelled") {
        if (result.code === "stale-document")
          addTimeline("document-changed-during-action", "failed", turn);
        setStage("stopped");
        return "stop";
      }
      if (result.kind === "committed") {
        if (!result.priorCheckpointConsumed)
          mutationCheckpointRef.current = result.checkpoint;
        readResultsRef.current = Object.freeze([]);
        checkpointDiffResultsRef.current = Object.freeze([]);
        pendingCheckpointDiffRef.current = false;
        recordOneMutation();
        mutationCounted = true;
        pendingCheckpointDiffRef.current = true;
        rejectedProposalRef.current = null;
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          "execution",
          proposal.tool,
          "ok",
          "mutation",
          result.revisionBefore,
          result.revisionAfter,
          "executed",
          null,
        );
        previewPendingRef.current = false;
        setPreview(null);
        setPreviewTransferState("sent-or-may-have-been-sent");
        setConsented(false);
        addTimeline(
          "local-mutation-applied",
          "ok",
          turn,
          localMutationDetail(proposal),
        );
        if (!result.rendererAvailable) {
          const committedDocument = useEditorStore.getState().document;
          const confirmedMutation = latestConfirmedMutation(
            combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
          );
          if (
            committedDocument &&
            confirmedMutation &&
            documentMatchesConfirmedMutation(
              committedDocument,
              confirmedMutation,
              observedDocument.id,
            )
          ) {
            // Renderer recovery may be resumed only against the exact object
            // that the local receipt just proved, never a same-id clone.
            localReviewRecoveryRef.current = Object.freeze({
              document: committedDocument,
              revision: confirmedMutation.revisionAfter,
            });
          }
          rendererRecoveryRequiredRef.current = true;
          setRendererRecoveryRequired(true);
          addTimeline("renderer-unavailable-after-commit", "failed", turn);
          setStage("paused");
          return "pause";
        }
      } else if (result.kind === "read") {
        if (result.inspection) {
          const read: AgentReadResultV1 = Object.freeze({
            actionId,
            documentRevision: result.revision,
            observationDigest: observation.observationDigest,
            result: result.inspection,
          });
          readResultsRef.current = Object.freeze(
            [read, ...readResultsRef.current].slice(0, 4),
          );
        }
        rejectedProposalRef.current = null;
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          "execution",
          proposal.tool,
          "ok",
          "none",
          revisionBefore,
          result.revision,
          proposal.tool === "gimpshop.validate_recipe"
            ? "validated"
            : "executed",
          null,
        );
        addTimeline("local-read-complete", "ok", turn);
      } else if (result.kind === "rejected" || result.kind === "failed") {
        const stopForRejectedTool =
          proposal.tool === "gimpshop.apply_recipe" ||
          proposal.tool === "gimpshop.set_layer_properties" ||
          proposal.tool === "gimpshop.manage_effect" ||
          proposal.tool === "gimpshop.manage_selection" ||
          proposal.tool === "gimpshop.manage_layer_stack" ||
          proposal.tool === "gimpshop.transform_raster_layer";
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          "execution",
          proposal.tool,
          "failed",
          "none",
          revisionBefore,
          result.revision,
          "no-safe-action",
          "execution-failed",
        );
        if (proposal.tool === "gimpshop.apply_recipe")
          addTimeline("pixel-action-unverified", "failed", turn);
        else
          addTimeline(
            result.kind === "rejected"
              ? "local-action-failed"
              : "proposal-execution-failed",
            "failed",
            turn,
          );
        if (stopForRejectedTool || stopRequestedRef.current) {
          setStage("stopped");
          return "stop";
        }
        return "continue";
      }
      if (stopRequestedRef.current) return "stop";
      if (pauseRequestedRef.current) {
        addTimeline("paused-after-bounded-action", "ok", turn);
        setStage("paused");
        return "pause";
      }
      return "continue";
    },
    [
      actions,
      addTimeline,
      clearRunForDocumentChange,
      consumeRemainingMutationAuthority,
      prepareExactPreview,
      recordOneMutation,
      runtime,
    ],
  );

  const run = useCallback(async () => {
    const api = window.gimpshopAutomation;
    const reviewedPreview = preview;
    const needsConsent = previewPendingRef.current;
    if (
      !api ||
      companionState !== "ready" ||
      !executionAvailable ||
      !goal.trim() ||
      !reviewedPreview ||
      controllerRef.current ||
      executionOwnerRef.current !== null ||
      !previewAuthorityMatches(reviewedPreview, needsConsent)
    )
      return;
    const continuingRun = runIdRef.current !== null;
    if (continuingRun && runDocumentRef.current !== reviewedPreview.document) {
      invalidatePreviewAuthority();
      setStatusCode("document-changed-during-action");
      return;
    }
    const runGoal = continuingRun ? runGoalRef.current : goal.trim();
    if (!runGoal) return;
    const resumingHydrated =
      !continuingRun &&
      hydratedCheckpointRef.current !== null &&
      runBindingsRef.current !== null &&
      interactiveCheckpointRef.current !== null;
    if (resumingHydrated) {
      const goalDigest = await digestCanonicalJson(
        { goal: runGoal },
        {
          maxDepth: 2,
          maxNodes: 8,
          maxStringCodeUnits: 2048,
          maxUtf8Bytes: 4096,
        },
        { domain: "gimpshop/interactive-run-goal/v1" },
      );
      const catalogDigest = await digestCanonicalJson(
        { protocol: AGENT_RUN_PROTOCOL_VERSION, tools: AGENT_TOOL_NAMES },
        {
          maxDepth: 3,
          maxNodes: 64,
          maxStringCodeUnits: 4096,
          maxUtf8Bytes: 4096,
        },
        { domain: "gimpshop/interactive-run-catalog/v1" },
      );
      const engineDigest = await digestCanonicalJson(
        { engine: "gimpshop-webgl", protocol: AGENT_RUN_PROTOCOL_VERSION },
        {
          maxDepth: 2,
          maxNodes: 8,
          maxStringCodeUnits: 128,
          maxUtf8Bytes: 1024,
        },
        { domain: "gimpshop/interactive-run-engine/v1" },
      );
      const bindings = runBindingsRef.current;
      if (
        !bindings ||
        goalDigest !== bindings.goal ||
        reviewedPreview.input.sha256 !== bindings.source ||
        catalogDigest !== bindings.catalog ||
        engineDigest !== bindings.engine
      ) {
        setCheckpointStatus(
          "This recovery checkpoint does not match the newly reviewed goal, exact source, catalog, and engine. It remains unchanged in Jobs.",
        );
        return;
      }
      // The redacted counters/checkpoint link were hydrated earlier. A new
      // run ID is local coordination only; no proposal or authority is reused.
      runIdRef.current = nowRunId();
      runGoalRef.current = runGoal;
      hydratedCheckpointRef.current = null;
    }
    if (!continuingRun) {
      runDocumentRef.current = reviewedPreview.document;
      if (!resumingHydrated) {
        runIdRef.current = nowRunId();
        runGoalRef.current = runGoal;
      }
      // These bindings are fixed for a run.  They are local integrity
      // metadata, not a replayable goal or provider payload.
      if (!resumingHydrated)
        runBindingsRef.current = {
          goal: await digestCanonicalJson(
            { goal: runGoal },
            {
              maxDepth: 2,
              maxNodes: 8,
              maxStringCodeUnits: 2048,
              maxUtf8Bytes: 4096,
            },
            { domain: "gimpshop/interactive-run-goal/v1" },
          ),
          source: reviewedPreview.input.sha256,
          catalog: await digestCanonicalJson(
            { protocol: AGENT_RUN_PROTOCOL_VERSION, tools: AGENT_TOOL_NAMES },
            {
              maxDepth: 3,
              maxNodes: 64,
              maxStringCodeUnits: 4096,
              maxUtf8Bytes: 4096,
            },
            { domain: "gimpshop/interactive-run-catalog/v1" },
          ),
          engine: await digestCanonicalJson(
            { engine: "gimpshop-webgl", protocol: AGENT_RUN_PROTOCOL_VERSION },
            {
              maxDepth: 2,
              maxNodes: 8,
              maxStringCodeUnits: 128,
              maxUtf8Bytes: 1024,
            },
            { domain: "gimpshop/interactive-run-engine/v1" },
          ),
        };
      if (!resumingHydrated) {
        interactiveCheckpointRef.current = null;
        checkpointEpochRef.current += 1;
        journalRef.current = [];
        cumulativeRawJournalRef.current = [];
        persistedCheckpointJournalRef.current = [];
      }
      readResultsRef.current = Object.freeze([]);
      checkpointDiffResultsRef.current = Object.freeze([]);
      pendingCheckpointDiffRef.current = false;
      mutationCheckpointRef.current = null;
      rejectedProposalRef.current = null;
      rendererRecoveryRequiredRef.current = false;
      setRendererRecoveryRequired(false);
      if (!resumingHydrated) {
        mutationsRef.current = 0;
        setTurns(0);
        setMutations(0);
      }
      // A freshly minted run identity gets fresh telemetry (counters and
      // provider latency only — never text) and a fresh history-append key.
      telemetryRef.current = createAgentRunTelemetry({ now });
      historyPersistRef.current = {
        runKey: runIdRef.current,
        persisted: false,
      };
    }
    telemetryRef.current ??= createAgentRunTelemetry({ now });
    if (
      runDocumentRef.current !== reviewedPreview.document ||
      useEditorStore.getState().document !== reviewedPreview.document ||
      !previewAuthorityMatches(reviewedPreview, needsConsent)
    ) {
      runIdRef.current = null;
      runGoalRef.current = null;
      runDocumentRef.current = null;
      runBindingsRef.current = null;
      interactiveCheckpointRef.current = null;
      persistedCheckpointJournalRef.current = [];
      checkpointEpochRef.current += 1;
      invalidatePreviewAuthority();
      setStatusCode("document-changed-during-action");
      setStage("stopped");
      return;
    }
    pauseRequestedRef.current = false;
    stopRequestedRef.current = false;

    // The motivating remove/redact/blur class is a local human-review lane.
    // Route it before provider dispatch so no terminal response or alternative
    // provider proposal can bypass the region and treatment authority boundary.
    if (agentGoalRequiresLocalRegionReview(runGoal)) {
      previewPendingRef.current = false;
      setPreviewTransferState("local-only");
      setConsented(false);
      addTimeline("local-region-review-required", "ok");
      setStage("paused");
      return;
    }

    providerExecutionGenerationRef.current += 1;
    executionOwnerRef.current = "gemini";
    setExecutionOwner("gemini");
    const releaseProviderExecution = () => {
      // Stop advances the provider generation synchronously to revoke late
      // continuations, but this owning controller still must release its lease
      // in finally. A new Gemini owner cannot be acquired before that release.
      if (executionOwnerRef.current === "gemini") {
        executionOwnerRef.current = null;
        if (mountedRef.current) setExecutionOwner(null);
      }
    };
    const controller = new AbortController();
    controllerRef.current = controller;
    let turn = continuingRun || resumingHydrated ? turns : 0;
    let runPhase = "agent-observation";
    let lastConfirmedMutationDocument: EditorDocument | null = null;
    /**
     * A consent-proven ADR 0009 operator-feedback value staged for exactly one
     * outgoing turn. It consumes an ordinary turn and never mutation or visual
     * budget; local execution policy keeps proving edits against the goal.
     */
    let operatorFeedbackForNextTurn: AgentOperatorFeedbackV1 | null = null;

    const rememberLatestConfirmedMutationDocument = (
      candidate: EditorDocument | null,
    ) => {
      const mutation = latestConfirmedMutation(
        combinedRawJournal(cumulativeRawJournalRef.current, journalRef.current),
      );
      const current = useEditorStore.getState().document;
      lastConfirmedMutationDocument =
        mutation &&
        candidate &&
        current === candidate &&
        documentMatchesConfirmedMutation(
          candidate,
          mutation,
          reviewedPreview.input.documentId,
        )
          ? candidate
          : null;
    };

    // A resumed segment may already contain one confirmed, unreviewed mutation.
    // The newly reviewed preview supplies the exact-object fence for that case.
    rememberLatestConfirmedMutationDocument(reviewedPreview.document);

    const prepareLocalFinalReviewAfterConfirmedMutation = async (
      options: { readonly forceFreshAfterPriorEvidence?: boolean } = {},
    ): Promise<boolean> => {
      if (
        !options.forceFreshAfterPriorEvidence &&
        agentJournalHasPostMutationVisualEvidenceV1(
          combinedRawJournal(
            cumulativeRawJournalRef.current,
            journalRef.current,
          ),
        )
      ) {
        return false;
      }
      const mutation = latestConfirmedMutation(
        combinedRawJournal(cumulativeRawJournalRef.current, journalRef.current),
      );
      const current = useEditorStore.getState().document;
      let currentStatus: AutomationEditorStatus;
      try {
        currentStatus = api.getStatus();
      } catch {
        return false;
      }
      if (
        !mutation ||
        !lastConfirmedMutationDocument ||
        current !== lastConfirmedMutationDocument ||
        !documentMatchesConfirmedMutation(
          current,
          mutation,
          reviewedPreview.input.documentId,
        ) ||
        currentStatus.document?.id !== current.id ||
        currentStatus.document.revision !== mutation.revisionAfter
      ) {
        return false;
      }
      // This exact object/revision proof is deliberately installed immediately
      // before the automatic local capture. Stop may retain only this one
      // already-started capture; it cannot revive transport or mutation power.
      localReviewRecoveryRef.current = Object.freeze({
        document: lastConfirmedMutationDocument,
        revision: mutation.revisionAfter,
      });

      const prepared = await prepareExactPreview({
        purpose: "post-commit-review",
      });
      if (
        !prepared ||
        prepared.document !== lastConfirmedMutationDocument ||
        useEditorStore.getState().document !== lastConfirmedMutationDocument
      ) {
        if (prepared) {
          setPreview(null);
          setPreviewTransferState("awaiting-consent");
          previewPendingRef.current = false;
          setConsented(false);
        }
        rendererRecoveryRequiredRef.current = true;
        setRendererRecoveryRequired(true);
        return false;
      }
      let afterStatus: AutomationEditorStatus;
      try {
        afterStatus = api.getStatus();
      } catch {
        setPreview(null);
        setPreviewTransferState("awaiting-consent");
        previewPendingRef.current = false;
        setConsented(false);
        rendererRecoveryRequiredRef.current = true;
        setRendererRecoveryRequired(true);
        return false;
      }
      if (
        afterStatus.document?.id !== prepared.document.id ||
        afterStatus.document.revision !== mutation.revisionAfter
      ) {
        setPreview(null);
        setPreviewTransferState("awaiting-consent");
        previewPendingRef.current = false;
        setConsented(false);
        rendererRecoveryRequiredRef.current = true;
        setRendererRecoveryRequired(true);
        return false;
      }
      journalRef.current = appendJournal(
        journalRef.current,
        turn,
        "abnormal-review-" + turn.toString(),
        "validation",
        "none",
        "ok",
        "visual-observation",
        mutation.revisionAfter,
        mutation.revisionAfter,
        "review-required",
        null,
      );
      previewPendingRef.current = false;
      setPreviewTransferState("local-only");
      setConsented(false);
      localReviewRecoveryRef.current = null;
      // The capture itself announces this local-only review. Keep the journal
      // evidence exact even if Stop was pressed while encoding.
      return true;
    };

    try {
      while (
        !controller.signal.aborted &&
        !pauseRequestedRef.current &&
        !stopRequestedRef.current &&
        turn < AGENT_RUN_OPERATIONAL_BUDGET.maxTurns
      ) {
        const observedDocument = useEditorStore.getState().document;
        const status = api.getStatus();
        if (
          !observedDocument ||
          observedDocument.id !== status.document?.id ||
          observedDocument.revision !== status.document.revision
        ) {
          throw new Error("agent-local-status-fence-mismatch");
        }
        const documentGraph = await buildAgentDocumentGraphV1(observedDocument);
        if (status.document && !documentGraph)
          throw new Error("agent-document-graph-unavailable");
        const includePreview = previewPendingRef.current;
        if (
          !previewAuthorityMatches(reviewedPreview, includePreview) ||
          (includePreview && reviewedPreview.document !== observedDocument)
        ) {
          throw new Error("agent-preview-document-object-mismatch");
        }
        const observation = await buildAgentObservationV1(
          status,
          [],
          includePreview ? reviewedPreview.input : undefined,
          documentGraph ?? undefined,
        );
        if (!parseAgentObservationV1(observation, includePreview)) {
          throw new Error("agent-observation-self-invalid");
        }
        turn += 1;
        setTurns(turn);
        setStage("requesting");
        // This is progress, not a confirmed local/provider receipt.
        setStatusCode("provider-turn-requested");
        const checkpointTransitionProven =
          verifyAgentMutationCheckpointTransition(
            mutationCheckpointRef.current,
            checkpointBaselineDocumentRef.current ?? observedDocument,
            observedDocument,
            useEditorStore.getState().history,
          );
        if (
          pendingCheckpointDiffRef.current &&
          checkpointTransitionProven &&
          actions?.checkpointDiff &&
          observation.preview?.sha256 &&
          useEditorStore.getState().document === observedDocument
        ) {
          const diff = await actions.checkpointDiff({
            documentId: observedDocument.id,
            expectedDocument: observedDocument,
            expectedRevision: observedDocument.revision,
            previewDigest: observation.preview.sha256,
            samplerVersion: "canvas-sample-v1",
            scope: "document",
            mode: "diff",
          });
          if (!diff) {
            pendingCheckpointDiffRef.current = false;
            checkpointDiffResultsRef.current = Object.freeze([]);
            checkpointBaselineDocumentRef.current = null;
          } else {
            checkpointDiffResultsRef.current = Object.freeze(
              [
                Object.freeze({
                  actionId: `checkpoint-${turn}`,
                  observationDigest: observation.observationDigest,
                  result: diff,
                }),
                ...checkpointDiffResultsRef.current,
              ].slice(0, 4),
            );
            pendingCheckpointDiffRef.current = false;
            checkpointBaselineDocumentRef.current = null;
          }
        } else if (pendingCheckpointDiffRef.current) {
          pendingCheckpointDiffRef.current = false;
          checkpointDiffResultsRef.current = Object.freeze([]);
          checkpointBaselineDocumentRef.current = null;
        }
        const outgoingOperatorFeedback = operatorFeedbackForNextTurn;
        operatorFeedbackForNextTurn = null;
        const outgoingRequest = {
          allowRemoteContent: true,
          budget: AGENT_RUN_OPERATIONAL_BUDGET,
          goal: runGoal,
          journal: combinedRawJournal(
            cumulativeRawJournalRef.current,
            journalRef.current,
          ),
          observation,
          readResults: readResultsRef.current,
          checkpointDiffResults: checkpointDiffResultsRef.current,
          runId: runIdRef.current,
          turn,
          version: AGENT_RUN_PROTOCOL_VERSION,
          ...(outgoingOperatorFeedback
            ? { operatorFeedback: outgoingOperatorFeedback }
            : {}),
        };
        runPhase = "request-preflight";
        const parsedOutgoingRequest = parseAgentTurnRequestV1(
          outgoingRequest,
          includePreview,
        );
        if (!parsedOutgoingRequest)
          throw new Error("agent-turn-request-self-invalid");
        if (
          actions?.checkpointDiff &&
          observedDocument &&
          observation.preview?.sha256 &&
          useEditorStore.getState().document === observedDocument
        ) {
          await actions.checkpointDiff({
            documentId: observedDocument.id,
            expectedDocument: observedDocument,
            expectedRevision: observedDocument.revision,
            previewDigest: observation.preview.sha256,
            samplerVersion: "canvas-sample-v1",
            scope: "document",
            mode: "capture",
          });
          checkpointBaselineDocumentRef.current = observedDocument;
        }
        await waitForAgentRunDispatchSlot(
          lastProviderDispatchStartedAtRef.current,
          controller.signal,
        );
        if (controller.signal.aborted || stopRequestedRef.current) return;
        // Pacing is asynchronous: a goal edit, Clear, Stop, or recapture may
        // have synchronously revoked this generation while we were waiting.
        if (!previewAuthorityMatches(reviewedPreview, includePreview)) {
          throw new Error("agent-preview-authority-lost");
        }
        // Consent is consumed only at the transport boundary. Any failure
        // above has a proven-unsent preview still marked pending, so a later
        // run cannot continue without including the reviewed preview.
        if (includePreview) {
          previewPendingRef.current = false;
          consentGenerationRef.current = null;
          setPreviewTransferState("sent-or-may-have-been-sent");
          setConsented(false);
        }
        // Keep a second fence directly beside the side effect. This covers a
        // stale document/generation even for later no-preview turns.
        if (!previewAuthorityMatches(reviewedPreview, false)) {
          throw new Error("agent-preview-authority-lost");
        }
        runPhase = "provider-turn";
        lastProviderDispatchStartedAtRef.current = Date.now();
        // Telemetry observes only that a provider request is in flight and how
        // long it took; it never sees request or response content.
        telemetryRef.current?.providerRequestStarted();
        let response: Awaited<ReturnType<typeof requestAgentCompanionTurn>>;
        try {
          response = await requestAgentCompanionTurn(parsedOutgoingRequest, {
            signal: controller.signal,
            // ADR 0009 stream subscription. Stages map to closed local copy;
            // intent deltas are model-authored display text that renders only
            // in the labeled "Agent says" block. A malformed stream throws
            // through the existing fail-closed recovery states below.
            onStreamEvent: (event: AgentCompanionStreamEvent) => {
              if (
                controller.signal.aborted ||
                !mountedRef.current ||
                controllerRef.current !== controller
              )
                return;
              if (event.kind === "status") setStreamStage(event.stage);
              else publishAgentSaysLive(event.intentSoFar);
            },
          });
          telemetryRef.current?.providerRequestSettled();
        } catch (error) {
          // A failed or aborted dispatch records no latency sample.
          telemetryRef.current?.providerRequestAbandoned();
          throw error;
        } finally {
          // The turn settled (or failed closed). The finalized narration, if
          // any, now travels on the digest-bound envelope; never leave a
          // partial streamed preview on screen.
          if (mountedRef.current) {
            setStreamStage(null);
            publishAgentSaysLive(null);
          }
        }
        if (controller.signal.aborted || stopRequestedRef.current) return;
        const agentIntent =
          typeof response.intent === "string" ? response.intent : null;
        const responseExpectation =
          typeof response.expectation === "string"
            ? parseAgentOutcomeExpectationV1(response.expectation)
            : null;
        if (response.reviewProposalV2) {
          selectRectReviewLiveRef.current = Object.freeze({
            actionId: response.actionId,
            actionDigest: response.actionDigest,
            observationDigest: observation.observationDigest,
          });
          selectRectReviewProposalRef.current =
            createAgentSelectRectAdvisoryBindingV2({
              proposal: response.reviewProposalV2,
              document: observedDocument,
              documentId: observedDocument.id,
              revision: observedDocument.revision,
              width: observedDocument.width,
              height: observedDocument.height,
              observationDigest: observation.observationDigest,
              previewDigest: reviewedPreview.input.sha256,
              previewGeneration: reviewedPreview.generation,
              runId: response.runId,
              goal: runGoal,
              actionId: response.actionId,
              actionDigest: response.actionDigest,
            });
        } else {
          selectRectReviewProposalRef.current = null;
          selectRectReviewLiveRef.current = null;
        }
        runPhase = "proposal-execution";
        if (
          proposalConsumesMutationV1(response.proposal) &&
          (mutationsRef.current >= AGENT_RUN_OPERATIONAL_BUDGET.maxMutations ||
            turn >= AGENT_RUN_OPERATIONAL_BUDGET.maxTurns ||
            visuals >= AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations)
        ) {
          journalRef.current = appendJournal(
            journalRef.current,
            turn,
            response.actionId,
            "validation",
            response.proposal.kind === "tool-call"
              ? response.proposal.tool
              : "none",
            "rejected",
            "none",
            status.document?.revision ?? 0,
            status.document?.revision ?? 0,
            "no-safe-action",
            "budget-exhausted",
          );
          addTimeline(
            visuals >= AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations
              ? "visual-budget-exhausted"
              : turn >= AGENT_RUN_OPERATIONAL_BUDGET.maxTurns
                ? "turn-budget-exhausted"
                : "mutation-budget-exhausted",
            "rejected",
            turn,
          );
          if (turn >= AGENT_RUN_OPERATIONAL_BUDGET.maxTurns) {
            if (
              !agentJournalHasPostMutationVisualEvidenceV1(
                combinedRawJournal(
                  cumulativeRawJournalRef.current,
                  journalRef.current,
                ),
              )
            ) {
              const prepared = await prepareExactPreview();
              if (prepared) {
                const revision = api.getStatus().document?.revision ?? 0;
                journalRef.current = appendJournal(
                  journalRef.current,
                  turn,
                  "final-review-" + turn.toString(),
                  "validation",
                  "none",
                  "ok",
                  "visual-observation",
                  revision,
                  revision,
                  "review-required",
                  null,
                );
                previewPendingRef.current = false;
                setPreviewTransferState("local-only");
                setConsented(false);
                addTimeline("final-preview-prepared-locally", "ok", turn);
              }
            }
            setStage("finished");
            return;
          }
          continue;
        }
        // ADR 0010 review timing. Deferral is possible ONLY for a mutation
        // proposal whose closed operation class holds a live, in-scope session
        // allowlist grant while the dial sits at review-at-milestones; every
        // destructive, selection, spatial, export, unknown, or out-of-scope
        // class evaluates review-now (the pure policy function fails closed).
        const proposalOperationClass =
          response.proposal.kind === "tool-call"
            ? (OUTCOME_TOOL_MAP[response.proposal.tool]?.capabilityId ?? null)
            : null;
        const deferredToMilestone =
          proposalConsumesMutationV1(response.proposal) &&
          evaluateAgentProposalReviewV1(
            proposalOperationClass,
            allowlistStateRef.current,
            trustDialModeRef.current,
            {
              documentId: observedDocument.id,
              runId: runIdRef.current ?? "",
              nowMs: Date.now(),
            },
          ) === "defer-to-milestone";
        // Transport has settled.  The proposal stays only in component
        // memory; pause here so a redacted, metadata-only recovery checkpoint
        // may be written before any local execution begins.
        let decision: ProposalDecision = "approve";
        if (!deferredToMilestone) {
          setStage("paused");
          decision = await awaitProposalReview(
            proposalConversation(runGoal, response.proposal, agentIntent),
            proposalReviewDetails(response.proposal, reviewedPreview.document),
            responseExpectation,
            response.proposal,
            observedDocument,
            controller.signal,
          );
        }
        // A staged strength-variant swap is consumed exactly once, by the
        // review it was created for; any non-approve outcome discards it.
        const overrideProposal = approvedProposalOverrideRef.current;
        approvedProposalOverrideRef.current = null;
        if (decision === "feedback") {
          const feedback = pendingOperatorFeedbackRef.current;
          pendingOperatorFeedbackRef.current = null;
          if (
            !feedback ||
            controller.signal.aborted ||
            stopRequestedRef.current
          )
            return;
          // The rejected proposal is discarded; the consented steering text
          // continues the run as the next ordinary provider turn.
          operatorFeedbackForNextTurn = feedback;
          addTimeline("operator-feedback-turn", "ok", turn);
          continue;
        }
        if (
          decision !== "approve" ||
          controller.signal.aborted ||
          stopRequestedRef.current
        ) {
          if (decision === "revise") {
            // Revise rejects this complete reviewed segment.  Do this before
            // any asynchronous continuation: an old consent, goal, proposal,
            // or run identity must never be reusable for a second dispatch.
            providerExecutionGenerationRef.current += 1;
            invalidatePreviewAuthority();
            runIdRef.current = null;
            runGoalRef.current = null;
            runDocumentRef.current = null;
            runBindingsRef.current = null;
            interactiveCheckpointRef.current = null;
            persistedCheckpointJournalRef.current = [];
            checkpointEpochRef.current += 1;
            journalRef.current = [];
            cumulativeRawJournalRef.current = [];
            readResultsRef.current = Object.freeze([]);
            checkpointDiffResultsRef.current = Object.freeze([]);
            pendingCheckpointDiffRef.current = false;
            mutationCheckpointRef.current = null;
            rejectedProposalRef.current = null;
            resultEligibilityRef.current = null;
            mutationsRef.current = 0;
            pauseRequestedRef.current = false;
            setResultConversation(null);
            setRememberKeptResult(false);
            setTurns(0);
            setMutations(0);
            setVisuals(0);
            addTimeline("proposal-revised", "ok", turn);
            setStage("idle");
          }
          return;
        }
        // The approved proposal may be a human-chosen strength variant. The
        // swap grants nothing: it was derived locally from the validated
        // proposal, re-validated by the same closed family parser, and still
        // passes through every execution-policy and executor check below.
        const approvedProposal: AgentProposalV1 =
          decision === "approve" && overrideProposal
            ? overrideProposal
            : response.proposal;
        const proposalWasSwapped = approvedProposal !== response.proposal;
        // ADR 0009 assertion baseline: a local, numeric-only whole-image read
        // captured immediately before the approved mutation. It is never sent
        // anywhere and consumes no provider, mutation, or visual budget. A
        // swapped variant drops the expectation: the model predicted the
        // original strength, not the human's choice.
        const expectationForEvaluation =
          !proposalWasSwapped &&
          responseExpectation?.ok === true &&
          proposalConsumesMutationV1(approvedProposal)
            ? responseExpectation.expectation
            : null;
        const expectationGroups = expectationForEvaluation
          ? outcomeExpectationInspectionGroupsV1(expectationForEvaluation)
          : [];
        let expectationBaseline: AgentImageInspectionV1 | null = null;
        if (
          expectationForEvaluation &&
          expectationGroups.length > 0 &&
          actions?.inspectImage &&
          !controller.signal.aborted &&
          !stopRequestedRef.current
        ) {
          try {
            expectationBaseline = await actions.inspectImage({
              documentId: observedDocument.id,
              expectedDocument: observedDocument,
              expectedRevision: observedDocument.revision,
              metrics: expectationGroups,
              scope: "document",
            });
          } catch {
            expectationBaseline = null;
          }
        }
        // Visual checkpoint baseline (lane B): a bounded local raster capture
        // taken immediately before the approved mutation so the result review
        // can render a change heatmap. Best-effort and display-only — it can
        // never gate, authorize, or fail the mutation itself.
        let visualDiffCaptured = false;
        if (
          proposalConsumesMutationV1(approvedProposal) &&
          actions?.checkpointDiffImage &&
          !controller.signal.aborted &&
          !stopRequestedRef.current &&
          useEditorStore.getState().document === observedDocument
        ) {
          try {
            await actions.checkpointDiffImage({
              documentId: observedDocument.id,
              expectedDocument: observedDocument,
              expectedRevision: observedDocument.revision,
              previewDigest: reviewedPreview.input.sha256,
              samplerVersion: "canvas-sample-v1",
              scope: "document",
              mode: "capture",
            });
            visualDiffCaptured = true;
          } catch {
            visualDiffCaptured = false;
          }
        }
        const next = await executeProposal(
          approvedProposal,
          response.actionId,
          response.actionDigest,
          turn,
          runGoal,
          status,
          observedDocument,
          observation,
          controller.signal,
        );
        rememberLatestConfirmedMutationDocument(
          useEditorStore.getState().document,
        );
        if (next === "stop") {
          await prepareLocalFinalReviewAfterConfirmedMutation();
          setStage("stopped");
          return;
        }
        // Count any proven local revision change rather than relying on an
        // asynchronous React state update or on the provider's tool label.
        const mutationApplied =
          api.getStatus().document?.revision !== status.document?.revision;
        if (mutationApplied) {
          // Any edit invalidates old numerical reads and may have displaced the
          // one reversible Agent checkpoint (the executor replaced it above).
          readResultsRef.current = Object.freeze([]);
          // Do not re-enter the loop with the pre-mutation preview. Every
          // committed mutation becomes its own exact local visual checkpoint
          // and needs a new, explicit provider-transfer consent before any
          // subsequent provider turn can exist.
          if (rendererRecoveryRequiredRef.current) {
            setStage("paused");
            return;
          }
          addTimeline("visual-check-required", "ok", turn);
          reviewFocusRequestedRef.current = true;
          const mutation = latestConfirmedMutation(
            combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
          );
          const committedDocument = useEditorStore.getState().document;
          if (
            mutation &&
            committedDocument &&
            documentMatchesConfirmedMutation(
              committedDocument,
              mutation,
              reviewedPreview.input.documentId,
            )
          ) {
            localReviewRecoveryRef.current = Object.freeze({
              document: committedDocument,
              revision: mutation.revisionAfter,
            });
          }
          const prepared = await prepareExactPreview({
            purpose: "post-commit-review",
          });
          const revision = api.getStatus().document?.revision ?? 0;
          journalRef.current = appendJournal(
            journalRef.current,
            turn,
            "visual-review-" + turn.toString(),
            "validation",
            approvedProposal.kind === "tool-call"
              ? approvedProposal.tool
              : "none",
            prepared ? "ok" : "failed",
            prepared ? "visual-observation" : "none",
            revision,
            revision,
            prepared ? "review-required" : "no-safe-action",
            prepared ? null : "execution-failed",
          );
          if (prepared && !stopRequestedRef.current) {
            localReviewRecoveryRef.current = null;
            const latestCommand =
              useEditorStore.getState().history.undoStack[
                useEditorStore.getState().history.undoStack.length - 1
              ];
            // Visual checkpoint diff (lane B): close the capture→diff cycle
            // against the committed revision. Any fence failure reads as
            // "no heatmap" — the result review still renders without one.
            let visualDiff: AgentCheckpointDiffImageResultV1 | null = null;
            if (
              visualDiffCaptured &&
              actions?.checkpointDiffImage &&
              committedDocument &&
              committedDocument === useEditorStore.getState().document
            ) {
              try {
                visualDiff = await actions.checkpointDiffImage({
                  documentId: committedDocument.id,
                  expectedDocument: committedDocument,
                  expectedRevision: committedDocument.revision,
                  previewDigest: prepared.input.sha256,
                  samplerVersion: "canvas-sample-v1",
                  scope: "document",
                  mode: "diff",
                });
              } catch {
                visualDiff = null;
              }
            }
            const resultDiffPresentation: ResultDiffPresentation =
              Object.freeze({
                heatmapDataUrl: visualDiff?.heatmapPngDataUrl ?? null,
                width: visualDiff?.width ?? null,
                height: visualDiff?.height ?? null,
                parameterDeltas: proposalParameterDeltas(approvedProposal),
              });
            // ADR 0009 outcome check: evaluated only from local receipts that
            // already exist (numeric before/after inspections plus any local
            // checkpoint-diff receipt). A missing receipt reads as absent and
            // the evaluator classifies the verdict unverifiable — fail closed.
            let outcomeEvaluation: AgentOutcomeEvaluationV1 | null = null;
            if (expectationForEvaluation && committedDocument) {
              let afterInspection: AgentImageInspectionV1 | null = null;
              if (
                expectationGroups.length > 0 &&
                actions?.inspectImage &&
                committedDocument === useEditorStore.getState().document
              ) {
                try {
                  afterInspection = await actions.inspectImage({
                    documentId: committedDocument.id,
                    expectedDocument: committedDocument,
                    expectedRevision: committedDocument.revision,
                    metrics: expectationGroups,
                    scope: "document",
                  });
                } catch {
                  afterInspection = null;
                }
              }
              outcomeEvaluation = evaluateAgentOutcomeExpectationV1(
                expectationBaseline,
                afterInspection,
                checkpointDiffResultsRef.current[0]?.result ?? null,
                expectationForEvaluation,
              );
            }
            if (deferredToMilestone && outcomeEvaluation?.verdict === "fail") {
              // ADR 0010 + assertions: in milestone-deferred mode a failed
              // expectation forces the existing checked Undo path and surfaces
              // the review card — fail-closed toward human attention.
              const live = useEditorStore.getState();
              let undone = false;
              if (
                latestCommand &&
                mutation &&
                committedDocument !== null &&
                live.document === committedDocument &&
                committedDocument.revision === mutation.revisionAfter &&
                live.history.undoStack[live.history.undoStack.length - 1] ===
                  latestCommand
              ) {
                live.undo();
                const after = useEditorStore.getState();
                undone =
                  after.document !== null &&
                  after.document.revision === mutation.revisionAfter - 1 &&
                  after.history.redoStack[
                    after.history.redoStack.length - 1
                  ] === latestCommand;
              }
              if (undone) {
                // A checked Undo is a hard run boundary: detach every
                // provider/checkpoint authority exactly like the human Undo
                // path, but keep the exact review card visible. Interaction
                // flags stay untouched here — the loop is returning and its
                // stop/pause flags are re-initialized by the next run.
                detachRunAuthority({
                  runDocument: useEditorStore.getState().document,
                  resetInteractionFlags: false,
                });
                const failedReview: AgentConversationInputV1 = {
                  version: AGENT_CONVERSATION_VERSION,
                  goal: runGoal.slice(0, 800),
                  state: {
                    phase: "review-result",
                    hydrated: false,
                    actions: {
                      approve: false,
                      revise: false,
                      stop: false,
                      keepResult: false,
                      revert: false,
                      undo: false,
                      continueFreshSegment: false,
                    },
                  },
                  proposal: [],
                  milestone: {
                    kind: "result-review",
                    before: {
                      dataUrl: reviewedPreview.dataUrl,
                      alt: "Before local edit",
                    },
                    after: {
                      dataUrl: prepared.dataUrl,
                      alt: "After local edit",
                    },
                  },
                  receipt: {
                    status: "undone",
                    mutationCount: mutationsRef.current,
                    undoAvailable: false,
                  },
                  capabilityGap: null,
                  lintHints: [],
                  agentIntent,
                };
                setResultVerdict(outcomeEvaluation);
                setResultDiff(resultDiffPresentation);
                setRememberKeptResult(false);
                setResultConversation(Object.freeze(failedReview));
                addTimeline("milestone-assertion-auto-undo", "failed", turn);
                setStage("stopped");
                return;
              }
              // The auto-undo could not be proven against the exact history
              // state. Fall through to the immediate review card (with the
              // amber verdict badge) so a human decides.
            } else if (
              deferredToMilestone &&
              latestCommand &&
              mutation &&
              committedDocument !== null &&
              committedDocument === useEditorStore.getState().document &&
              committedDocument.revision === mutation.revisionAfter
            ) {
              // ADR 0010 milestone batching: the exact Keep/Undo review of
              // this allowlisted non-destructive edit moves to the milestone.
              // Its checkpoint, witness, and journal receipts already exist,
              // and the next turn still requires a fresh consented preview.
              commitDeferredResults(
                Object.freeze([
                  ...deferredResultsRef.current,
                  Object.freeze({
                    key:
                      "deferred-" + turn.toString() + "-" + response.actionId,
                    turn,
                    title:
                      proposalReviewDetails(approvedProposal, committedDocument)
                        ?.title ?? "Reviewed Local Edit",
                    beforeDataUrl: reviewedPreview.dataUrl,
                    afterDataUrl: prepared.dataUrl,
                    diff: resultDiffPresentation,
                    verdict: outcomeEvaluation,
                    document: committedDocument,
                    revisionAfter: mutation.revisionAfter,
                    command: latestCommand as object,
                  }),
                ]),
              );
              resultEligibilityRef.current = null;
              setResultVerdict(null);
              setResultDiff(null);
              setRememberKeptResult(false);
              setResultConversation(null);
              addTimeline("milestone-review-deferred", "ok", turn);
              setStage("paused");
              return;
            }
            if (
              latestCommand &&
              mutation &&
              committedDocument !== null &&
              committedDocument === useEditorStore.getState().document &&
              committedDocument.revision === mutation.revisionAfter
            ) {
              resultEligibilityRef.current = {
                document: committedDocument,
                revision: committedDocument.revision,
                generation: agentRunDocumentGeneration(committedDocument),
                command: latestCommand,
                tool: mutation.tool,
                visualEvidence: agentJournalHasPostMutationVisualEvidenceV1(
                  combinedRawJournal(
                    cumulativeRawJournalRef.current,
                    journalRef.current,
                  ),
                ),
                used: false,
              };
            } else resultEligibilityRef.current = null;
            const resultReview: AgentConversationInputV1 = {
              version: AGENT_CONVERSATION_VERSION,
              goal: runGoal.slice(0, 800),
              state: {
                phase: "review-result",
                hydrated: false,
                actions: {
                  approve: false,
                  revise: false,
                  stop: true,
                  keepResult: true,
                  revert: false,
                  undo: true,
                  continueFreshSegment: false,
                },
              },
              proposal: [],
              milestone: {
                kind: "result-review",
                before: {
                  dataUrl: reviewedPreview.dataUrl,
                  alt: "Before local edit",
                },
                after: { dataUrl: prepared.dataUrl, alt: "After local edit" },
              },
              receipt: {
                status: "applied",
                mutationCount: mutationsRef.current,
                undoAvailable: true,
              },
              capabilityGap: null,
              lintHints: [],
              agentIntent,
            };
            setResultVerdict(outcomeEvaluation);
            setResultDiff(resultDiffPresentation);
            setRememberKeptResult(false);
            setResultConversation(Object.freeze(resultReview));
            setStage("paused");
          } else if (stopRequestedRef.current) setStage("stopped");
          return;
        }
        if (next === "pause" || next === "finish") return;
      }
      if (pauseRequestedRef.current) {
        addTimeline("paused-after-bounded-action", "ok", turn);
        setStage("paused");
      } else if (turn >= AGENT_RUN_OPERATIONAL_BUDGET.maxTurns) {
        if (
          !agentJournalHasPostMutationVisualEvidenceV1(
            combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
          )
        ) {
          const prepared = await prepareExactPreview();
          if (prepared) {
            const revision = api.getStatus().document?.revision ?? 0;
            journalRef.current = appendJournal(
              journalRef.current,
              turn,
              "final-review-" + turn.toString(),
              "validation",
              "none",
              "ok",
              "visual-observation",
              revision,
              revision,
              "review-required",
              null,
            );
            previewPendingRef.current = false;
            setPreviewTransferState("local-only");
            setConsented(false);
            addTimeline("final-preview-prepared-locally", "ok", turn);
          }
        } else addTimeline("turn-budget-exhausted", "ok", turn);
        setStage("finished");
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const code = fixedFailureCode(error);
        if (code === "companion-unavailable") setCompanionState("unavailable");
        await prepareLocalFinalReviewAfterConfirmedMutation({
          forceFreshAfterPriorEvidence: true,
        });
        addTimeline(
          code === "local-action-failed" ? runPhase + "-failed" : code,
          "failed",
          turn,
        );
        setStage("stopped");
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        if (stopRequestedRef.current) {
          addTimeline("run-stopped", "ok", turn);
          setStage("stopped");
        }
      }
      releaseProviderExecution();
    }
    // State values intentionally re-enter only through explicit buttons; the loop itself is serial.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    addTimeline,
    commitDeferredResults,
    companionState,
    consented,
    detachRunAuthority,
    executionAvailable,
    executeProposal,
    awaitProposalReview,
    invalidatePreviewAuthority,
    goal,
    now,
    prepareExactPreview,
    preview,
    previewAuthorityMatches,
    publishAgentSaysLive,
    turns,
    visuals,
  ]);

  const pause = () => {
    pauseRequestedRef.current = true;
    addTimeline("pause-requested", "ok", turns);
  };
  const stopOrClear = () => {
    if (controllerRef.current) {
      stopRequestedRef.current = true;
      resolvePendingProposalReview("stop");
      readResultsRef.current = Object.freeze([]);
      checkpointDiffResultsRef.current = Object.freeze([]);
      pendingCheckpointDiffRef.current = false;
      // Retain only an already-encoding exact post-commit capture whose
      // object/revision proof still matches. Every other preview generation is
      // revoked synchronously with provider and mutation authority.
      const current = useEditorStore.getState().document;
      const retainedPostCommitCapture =
        previewPreparationRef.current &&
        previewPreparationPurposeRef.current === "post-commit-review" &&
        localReviewRecoveryRef.current?.document === current &&
        localReviewRecoveryRef.current.revision === current?.revision;
      providerExecutionGenerationRef.current += 1;
      invalidatePreviewAuthority({
        preserveLocalRecovery: retainedPostCommitCapture,
        preserveGeneration: retainedPostCommitCapture,
      });
      controllerRef.current.abort();
      setStage("stopped");
      addTimeline("stop-requested", "ok", turns);
      return;
    }
    resolvePendingProposalReview("stop");
    runIdRef.current = null;
    runGoalRef.current = null;
    runDocumentRef.current = null;
    runBindingsRef.current = null;
    interactiveCheckpointRef.current = null;
    persistedCheckpointJournalRef.current = [];
    checkpointEpochRef.current += 1;
    journalRef.current = [];
    cumulativeRawJournalRef.current = [];
    readResultsRef.current = Object.freeze([]);
    checkpointDiffResultsRef.current = Object.freeze([]);
    pendingCheckpointDiffRef.current = false;
    mutationCheckpointRef.current = null;
    resultEligibilityRef.current = null;
    rejectedProposalRef.current = null;
    rendererRecoveryRequiredRef.current = false;
    setRendererRecoveryRequired(false);
    mutationsRef.current = 0;
    pauseRequestedRef.current = false;
    stopRequestedRef.current = false;
    invalidatePreviewAuthority();
    setResultConversation(null);
    setResultVerdict(null);
    setResultDiff(null);
    // An explicit human Clear abandons the milestone review debt; the edits
    // themselves stay in History and remain undoable there.
    commitDeferredResults([]);
    pendingOperatorFeedbackRef.current = null;
    setRememberKeptResult(false);
    setTurns(0);
    setMutations(0);
    setVisuals(0);
    setStage("stopped");
    setTimeline([{ code: "run-cleared", outcome: "ok", turn: 0 }]);
    setStatusCode("run-cleared");
  };
  const prepareFromButton = () => {
    // Manual preview preparation preserves the caller's focus on this button;
    // only an automatic post-mutation review redirects focus to consent.
    reviewFocusRequestedRef.current = false;
    const recoveryPreview =
      rendererRecoveryRequiredRef.current &&
      localReviewRecoveryRef.current?.document === currentDocument;
    const stoppedRecovery = recoveryPreview && stopRequestedRef.current;
    const startNewRun =
      (stage === "idle" || stage === "finished" || stage === "stopped") &&
      !recoveryPreview;
    if (startNewRun) {
      runIdRef.current = null;
      runGoalRef.current = null;
      runDocumentRef.current = null;
      runBindingsRef.current = null;
      interactiveCheckpointRef.current = null;
      persistedCheckpointJournalRef.current = [];
      checkpointEpochRef.current += 1;
      journalRef.current = [];
      cumulativeRawJournalRef.current = [];
      readResultsRef.current = Object.freeze([]);
      checkpointDiffResultsRef.current = Object.freeze([]);
      pendingCheckpointDiffRef.current = false;
      mutationCheckpointRef.current = null;
      resultEligibilityRef.current = null;
      rejectedProposalRef.current = null;
      rendererRecoveryRequiredRef.current = false;
      setRendererRecoveryRequired(false);
      mutationsRef.current = 0;
      pauseRequestedRef.current = false;
      stopRequestedRef.current = false;
      invalidatePreviewAuthority();
      setTurns(0);
      setMutations(0);
      setVisuals(0);
      setTimeline([]);
      setResultConversation(null);
      setRememberKeptResult(false);
    }
    const recoveryWitness = localReviewRecoveryRef.current;
    if (
      recoveryPreview &&
      (!recoveryWitness ||
        recoveryWitness.document !== currentDocument ||
        recoveryWitness.revision !== currentDocument?.revision)
    )
      return;
    void prepareExactPreview({
      resetVisualBudget: startNewRun,
      purpose: recoveryPreview
        ? stoppedRecovery
          ? "local-recovery"
          : "post-commit-review"
        : "provider-review",
    })
      .then((prepared) => {
        if (
          recoveryPreview &&
          prepared &&
          recoveryWitness &&
          prepared.document === recoveryWitness.document &&
          useEditorStore.getState().document === recoveryWitness.document &&
          prepared.input.documentRevision === recoveryWitness.revision
        ) {
          const revision = prepared.input.documentRevision;
          journalRef.current = appendJournal(
            journalRef.current,
            turns,
            "recovery-review-" + turns.toString(),
            "validation",
            "none",
            "ok",
            "visual-observation",
            revision,
            revision,
            "review-required",
            null,
          );
          localReviewRecoveryRef.current = null;
          rendererRecoveryRequiredRef.current = false;
          setRendererRecoveryRequired(false);
          if (stoppedRecovery) {
            previewPendingRef.current = false;
            setPreviewTransferState("local-only");
            setConsented(false);
            setStage("stopped");
          } else {
            // The exact post-commit preview is a new provider-review segment:
            // it is unchecked and cannot dispatch until the user consents.
            setConsented(false);
            setStage("paused");
          }
        }
      })
      .finally(() => {
        if (mountedRef.current) prepareButtonRef.current?.focus();
      });
  };

  const stageCurrentSnapshotForLocalRegionReview = (
    projectId: string,
    documentRefId: string,
    reviewedGoal: string,
  ) => {
    const advisory = resolveAgentSelectRectAdvisoryBindingV2(
      selectRectReviewProposalRef.current,
      {
        document: currentDocument,
        runId: runIdRef.current,
        runGoal: runGoalRef.current,
        visibleGoal: goal,
        actionId: selectRectReviewLiveRef.current?.actionId ?? null,
        actionDigest: selectRectReviewLiveRef.current?.actionDigest ?? null,
        observationDigest:
          selectRectReviewLiveRef.current?.observationDigest ?? null,
        previewDigest: preview?.input.sha256 ?? null,
        previewGeneration: preview?.generation ?? null,
      },
    );
    // This is display-only advice. A successful or failed handoff consumes it
    // so the next local review starts without stale provider coordinates.
    selectRectReviewProposalRef.current = null;
    selectRectReviewLiveRef.current = null;
    if (
      !(advisory && currentDocument
        ? stageAgentSelectRectLocalRegionReviewV2({
            proposal: advisory.proposal,
            bounds: {
              width: currentDocument.width,
              height: currentDocument.height,
            },
            documentRefId,
            projectId,
            reviewedGoal,
          })
        : stageAgentLocalRegionHandoffV1({
            documentRefId,
            projectId,
            reviewedGoal,
          }))
    ) {
      addTimeline("local-review-handoff-failed", "failed");
      return;
    }
    useLibraryStore.getState().openProjectAutomation(projectId);
    addTimeline("local-region-review-opened", "ok");
  };

  const addCurrentToProjectAndOpen = async (projectId: string | null) => {
    if (!currentDocument || !actions || handoffBusy) return;
    // Bind the local handoff to the exact goal visible at this click. An old
    // terminal run must never supply stale intent after the user edits it.
    const reviewedGoal = goal.trim();
    setHandoffBusy(true);
    try {
      const library = useLibraryStore.getState();
      const project = projectId
        ? (library.projects.find((candidate) => candidate.id === projectId) ??
          null)
        : await library.createProject(
            (currentDocument.name.trim() || "Untitled") + " Local Review",
          );
      if (!project) throw new Error("project-unavailable");
      const documentRef = await addCurrentDocument({
        actions,
        addDocumentToProject: useLibraryStore.getState().addDocumentToProject,
        document: currentDocument,
        projectId: project.id,
      });
      stageCurrentSnapshotForLocalRegionReview(
        project.id,
        documentRef.id,
        reviewedGoal,
      );
    } catch {
      addTimeline("local-review-project-add-failed", "failed");
    } finally {
      setHandoffBusy(false);
    }
  };

  const terminalStage =
    stage === "idle" || stage === "finished" || stage === "stopped";
  const receiptStage = terminalStage
    ? stage
    : stage === "paused"
      ? "paused"
      : "active";
  const companionReady = companionState === "ready";
  const goalLocked =
    runIdRef.current !== null &&
    stage !== "idle" &&
    stage !== "finished" &&
    stage !== "stopped";
  const activeCapabilityLayer =
    currentDocument?.layers.find(
      (layer) => layer.id === currentDocument.activeLayerId,
    ) ?? null;
  const capabilityBrowserContext = {
    hasDocument: Boolean(currentDocument),
    hasEditableLayer:
      activeCapabilityLayer !== null && !activeCapabilityLayer.locked,
    hasEditableRasterLayer:
      activeCapabilityLayer?.type === "raster" && !activeCapabilityLayer.locked,
    hasTextCreationAnchor:
      activeCapabilityLayer?.type === "raster" && !activeCapabilityLayer.locked,
    hasSingleRasterWholeImage:
      currentDocument?.layers.length === 1 &&
      activeCapabilityLayer?.type === "raster" &&
      !activeCapabilityLayer.locked,
    hasActiveSelection: Boolean(currentDocument?.selection?.bounds),
    canCaptureExactRasterSnapshots:
      actions?.renderPrecision === "float16" ||
      actions?.renderPrecision === "uint8",
    canDraftGoal: !goalLocked,
    isAgentRunReady:
      companionReady &&
      executionAvailable &&
      !procedureRecoveryBlocksAcquisition &&
      Boolean(currentDocument) &&
      Boolean(actions),
  };
  const spatialGoal = agentGoalRequiresLocalRegionReview(goal);
  const selectedHandoffProject =
    libraryProjects.find((project) => project.id === handoffProjectId) ?? null;
  const selectedProjectUsesCloudBackup = Boolean(
    selectedHandoffProject?.sync?.enabled,
  );
  const localReviewReason = !currentDocument
    ? "Open or create a document before starting Local Region Review."
    : !actions
      ? "Local canvas actions are not ready yet. Wait for the editor, then try Local Region Review again."
      : libraryProjects.length === 0 && !libraryHydrated
        ? "Your local projects are still loading. Wait before creating Local Region Review."
        : libraryProjects.length > 0 && !handoffProjectId
          ? "Choose a local project before capturing the current snapshot."
          : null;
  // Never render a preview from a replaced document object, even during the
  // render/effect gap where the revocation effect is about to clear its state.
  const renderedPreview =
    preview?.document === currentDocument ? preview : null;
  const renderedResultConversation =
    runDocumentRef.current === currentDocument ? resultConversation : null;
  const renderedSelectRectAdvisory = resolveAgentSelectRectAdvisoryBindingV2(
    selectRectReviewProposalRef.current,
    {
      document: currentDocument,
      runId: runIdRef.current,
      runGoal: runGoalRef.current,
      visibleGoal: goal,
      actionId: selectRectReviewLiveRef.current?.actionId ?? null,
      actionDigest: selectRectReviewLiveRef.current?.actionDigest ?? null,
      observationDigest:
        selectRectReviewLiveRef.current?.observationDigest ?? null,
      previewDigest: renderedPreview?.input.sha256 ?? null,
      previewGeneration: renderedPreview?.generation ?? null,
    },
  );
  // The journal and read-result refs are reassigned immutably, and every
  // reassignment is accompanied by a state update, so the identities read
  // here are valid memo inputs: the receipt is rebuilt only when its inputs
  // change instead of on every render (streaming re-renders ~64×/turn).
  const rawJournalPrefix = cumulativeRawJournalRef.current;
  const rawJournalSegment = journalRef.current;
  const readResults = readResultsRef.current;
  const fullRawJournal = useMemo(
    () => combinedRawJournal(rawJournalPrefix, rawJournalSegment),
    [rawJournalPrefix, rawJournalSegment],
  );
  const runReceipt = useMemo(
    () =>
      buildAgentRunReceiptV1({
        model: LOCAL_AGENT_COMPANION_MODEL,
        profile: AGENT_RUN_PROFILE,
        budget: AGENT_RUN_OPERATIONAL_BUDGET,
        counts: { turns, mutations, visualObservations: visuals },
        terminal: { stage: receiptStage, status: statusCode },
        journal: fullRawJournal,
        readResults,
      }),
    [
      fullRawJournal,
      mutations,
      readResults,
      receiptStage,
      statusCode,
      turns,
      visuals,
    ],
  );
  const hasRunReceipt = Boolean(
    runReceipt &&
    (runReceipt.journal.length > 0 || runReceipt.inspections.length > 0),
  );
  // Live telemetry view for the budget meter and the journal latency line.
  // observeJournal has replacement semantics, so refreshing it inside this
  // memo is idempotent; the recorder lives in a ref and never re-renders by
  // itself, and the projection recomputes only when its inputs change. (The
  // recorder is created at run start; `stage` covers that transition.)
  const telemetryLive: AgentRunTelemetryLiveViewV1 | null = useMemo(() => {
    const telemetryRecorder = telemetryRef.current;
    if (!telemetryRecorder) return null;
    telemetryRecorder.observeJournal(fullRawJournal);
    return telemetryRecorder.liveView();
  }, [fullRawJournal, stage, statusCode, turns]);
  /** Fresh elapsed read for the meter's self-ticking child. */
  const readTelemetryElapsedMs = useCallback(
    () => telemetryRef.current?.liveView().elapsedMs ?? 0,
    [],
  );
  const budgetMeterVisible =
    telemetryLive !== null && runIdRef.current !== null && !terminalStage;
  const hasGoal = goal.trim().length > 0;
  /**
   * ADR 0010 milestone gate: every deferred mutation still needs its exact
   * Keep/Undo review before this run can finish into a new one.
   */
  const milestoneReviewBlocking = deferredResults.length > 0 && terminalStage;
  const canPrepare =
    !spatialGoal &&
    !milestoneReviewBlocking &&
    companionReady &&
    executionAvailable &&
    !procedureRecoveryBlocksAcquisition &&
    hasGoal &&
    Boolean(currentDocument) &&
    Boolean(actions) &&
    executionOwner !== "procedure" &&
    !controllerRef.current &&
    !previewPreparationRef.current &&
    (terminalStage ||
      visuals < AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations);
  const canRun =
    !rendererRecoveryRequired &&
    companionReady &&
    executionAvailable &&
    !procedureRecoveryBlocksAcquisition &&
    previewAuthorityMatches(renderedPreview, previewPendingRef.current) &&
    goal.trim().length > 0 &&
    stage !== "idle" &&
    stage !== "finished" &&
    stage !== "stopped" &&
    stage !== "requesting" &&
    stage !== "executing" &&
    statusCode !== "local-region-review-required" &&
    executionOwner === null &&
    !controllerRef.current;
  const updateGoal = (nextGoal: string) => {
    invalidatePreviewAuthority();
    readResultsRef.current = Object.freeze([]);
    checkpointDiffResultsRef.current = Object.freeze([]);
    pendingCheckpointDiffRef.current = false;
    mutationCheckpointRef.current = null;
    if (!goalLocked) {
      runIdRef.current = null;
      runGoalRef.current = null;
      runDocumentRef.current = null;
      runBindingsRef.current = null;
      interactiveCheckpointRef.current = null;
      persistedCheckpointJournalRef.current = [];
      checkpointEpochRef.current += 1;
      journalRef.current = [];
      cumulativeRawJournalRef.current = [];
      rejectedProposalRef.current = null;
      resultEligibilityRef.current = null;
      rendererRecoveryRequiredRef.current = false;
      setRendererRecoveryRequired(false);
      mutationsRef.current = 0;
      pauseRequestedRef.current = false;
      stopRequestedRef.current = false;
      setTurns(0);
      setMutations(0);
      setVisuals(0);
      setTimeline([]);
      setResultConversation(null);
      setRememberKeptResult(false);
      setStage("idle");
    }
    selectRectReviewProposalRef.current = null;
    selectRectReviewLiveRef.current = null;
    setGoal(nextGoal);
  };
  const prepareReason = milestoneReviewBlocking
    ? "Keep or undo each deferred edit in the milestone review before starting a new run."
    : !companionReady
      ? "Connect Gemini before preparing a preview."
      : !executionAvailable
        ? "Local automation is not ready yet."
        : !hasGoal
          ? "Describe the outcome you want to continue."
          : !currentDocument || !actions
            ? "Open or create a document before preparing an Agent Run preview."
            : null;
  const latestTimeline = timeline[timeline.length - 1] ?? null;
  const busy =
    stage === "requesting" ||
    stage === "executing" ||
    stage === "preparing-preview";
  const showLocalRegionReview =
    spatialGoal || statusCode === "local-region-review-required";
  const pausePending =
    Boolean(controllerRef.current) && pauseRequestedRef.current;
  const primaryActionLabel = pendingProposalReview
    ? "Approve Proposal Above"
    : rendererRecoveryRequired && !renderedPreview
      ? "Prepare Recovery Preview"
      : rendererRecoveryRequired
        ? "Recovery Preview Ready"
        : stage === "preparing-preview"
          ? "Preview Is Preparing…"
          : stage === "requesting"
            ? "Waiting for Gemini…"
            : stage === "executing"
              ? "Applying Local Action…"
              : stage === "paused"
                ? "Review & Continue"
                : runIdRef.current && stage !== "finished"
                  ? "Review & Continue"
                  : "Ask Gemini For A Proposal";
  // Stable so the trust dial's callback effects never churn on unrelated
  // workspace re-renders (its allowlist grants would otherwise re-register).
  const selectWorkspaceTab = useCallback(
    (next: AgentWorkspaceMode) => {
      if (
        (next === "gemini" && executionOwnerRef.current === "procedure") ||
        (next === "procedure" && executionOwnerRef.current === "gemini")
      )
        return;
      selectRectReviewProposalRef.current = null;
      selectRectReviewLiveRef.current = null;
      const profileForWorkspace: AgentAuthorityProfileId =
        next === "gemini" ? "interactive-s" : "procedure-m";
      if (authorityProfile !== profileForWorkspace) {
        if (executionOwnerRef.current !== null || controllerRef.current) return;
        providerExecutionGenerationRef.current += 1;
        procedureExecutionGenerationRef.current += 1;
        invalidatePreviewAuthority();
        consentProfileRef.current = null;
        addTimeline("profile-changed-recapture-required", "ok");
        setAuthorityProfile(profileForWorkspace);
      }
      setWorkspaceMode(next);
      window.requestAnimationFrame(() =>
        (next === "gemini" ? geminiTabRef : procedureTabRef).current?.focus(),
      );
    },
    [addTimeline, authorityProfile, invalidatePreviewAuthority],
  );
  const openProcedureSetup = useCallback(
    () => selectWorkspaceTab("procedure"),
    [selectWorkspaceTab],
  );
  const handleAllowlistChange = useCallback(
    (state: AgentOperationAllowlistStateV1) => {
      // ADR 0010: mirror the session allowlist so proposal review timing can
      // consult it; never persisted, never authority.
      allowlistStateRef.current = state;
    },
    [],
  );
  const handleTrustPolicyChange = useCallback(
    (change: AgentTrustPolicyChangeV1) => {
      trustDialModeRef.current = change.availability.available
        ? change.requested
        : "review-every-change";
      resolvePendingProposalReview("stop");
      invalidatePreviewAuthority();
      // Returning to review-every-change only tightens review timing; keep an
      // already-surfaced result review card (its Keep/Undo re-verify exact
      // objects live) instead of hiding required human attention behind the
      // dial's auto-fallback.
      const tightensToEveryChange =
        change.previous === "review-at-milestones" &&
        change.requested === "review-every-change";
      if (!tightensToEveryChange) {
        setResultConversation(null);
        setResultVerdict(null);
        setResultDiff(null);
        setStatusCode("trust-policy-changed-recapture-required");
      }
    },
    [invalidatePreviewAuthority, resolvePendingProposalReview],
  );
  const openProjectLJobs = () => {
    const token = nowRunId();
    projectLJobsOpenerTokenRef.current = token;
    window.dispatchEvent(
      new CustomEvent("gimpshop:open-automation-jobs", {
        detail: { opener: "project-l", token },
      }),
    );
  };
  const selectAuthorityProfile = (next: AgentAuthorityProfileId) => {
    if (next === authorityProfile) {
      if (next === "project-l") openProjectLJobs();
      return;
    }
    if (executionOwnerRef.current !== null || controllerRef.current) return;
    // Fence late work before any profile/consent state becomes observable.
    const fenceProfileTransition = () => {
      controllerRef.current?.abort();
      providerExecutionGenerationRef.current += 1;
      procedureExecutionGenerationRef.current += 1;
    };
    fenceProfileTransition();
    // A consent check binds both the exact preview generation and surface.
    invalidatePreviewAuthority();
    consentProfileRef.current = null;
    addTimeline("profile-changed-recapture-required", "ok");
    setAuthorityProfile(next);
    if (next === "procedure-m") {
      selectWorkspaceTab("procedure");
      return;
    }
    if (next === "project-l") {
      openProjectLJobs();
      return;
    }
    selectWorkspaceTab("gemini");
  };
  const onWorkspaceTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next =
      event.key === "Home"
        ? "gemini"
        : event.key === "End"
          ? "procedure"
          : event.key === "ArrowLeft"
            ? workspaceMode === "gemini"
              ? "procedure"
              : "gemini"
            : event.key === "ArrowRight"
              ? workspaceMode === "procedure"
                ? "gemini"
                : "procedure"
              : null;
    if (!next) return;
    event.preventDefault();
    selectWorkspaceTab(next);
  };
  const copyRunReceipt = async () => {
    if (!runReceipt || receiptCopyBusy) return;
    setReceiptCopyBusy(true);
    setReceiptFeedback(null);
    try {
      // Serialized on demand: only these handlers need the JSON text.
      await copyTextToClipboard(agentRunReceiptJsonV1(runReceipt));
      setReceiptFeedback("Run receipt copied locally.");
    } catch (error) {
      setReceiptFeedback(
        clipboardErrorMessage(
          error,
          "Could not copy the run receipt. You can download it instead.",
        ),
      );
    } finally {
      setReceiptCopyBusy(false);
    }
  };
  const downloadRunReceipt = () => {
    if (!runReceipt) return;
    try {
      downloadBlob(
        new Blob([agentRunReceiptJsonV1(runReceipt)], {
          type: "application/json",
        }),
        AGENT_RUN_RECEIPT_FILENAME,
      );
      setReceiptFeedback("Run receipt download requested. Confirm it saved.");
    } catch {
      setReceiptFeedback("Could not download the run receipt.");
    }
  };
  const revertDetachedProcedure = useCallback(async () => {
    if (procedureRecoveryBusy) return;
    setProcedureRecoveryBusy(true);
    try {
      await reviewedProcedureV3RunCoordinator.revertRecovery();
    } finally {
      if (mountedRef.current) setProcedureRecoveryBusy(false);
    }
  }, [procedureRecoveryBusy]);

  const keepReviewedResult = useCallback(async () => {
    const eligibility = resultEligibilityRef.current;
    const map = eligibility ? OUTCOME_TOOL_MAP[eligibility.tool] : null;
    const live = useEditorStore.getState();
    const latest = live.history.undoStack[live.history.undoStack.length - 1];
    if (
      !eligibility ||
      eligibility.used ||
      !map ||
      !eligibility.visualEvidence ||
      live.document !== eligibility.document ||
      live.document.revision !== eligibility.revision ||
      agentRunDocumentGeneration(live.document) !== eligibility.generation ||
      latest !== eligibility.command ||
      controllerRef.current ||
      executionOwnerRef.current !== null
    ) {
      setCheckpointStatus(
        "This result is no longer eligible to keep as a local outcome example.",
      );
      setResultConversation(null);
      return;
    }
    eligibility.used = true;
    if (!rememberKeptResult) {
      if (mountedRef.current)
        setCheckpointStatus(
          "Result kept locally. Local outcome memory was not enabled.",
        );
      if (!mountedRef.current) return;
      setResultConversation(null);
      setStage("finished");
      addTimeline("result-kept", "ok");
      return;
    }
    try {
      const outcome =
        await outcomeMemoryDatabaseRef.current!.recordInteractiveRunOutcome({
          capabilityId: map.capabilityId,
          action: map.action,
          taskProfile: {
            taskPack: "general-layer-polish",
            assetClass: "unknown",
            effects: [map.effect],
            complexity: "simple",
          },
          // Only fixed, closed classifications enter memory. Provider args and
          // free-form goal text never reach this call.
          parameters: [],
          result: {
            status: "accepted",
            mutationBand: "1",
            assertionsPassed: 1,
            milestoneReviews: 1,
            recoveryCount: 0,
          },
          completion: "complete",
          mutationSettlement: "proven",
          humanReview: "accepted",
        });
      if (!mountedRef.current) return;
      setCheckpointStatus(
        outcome.status === "created"
          ? "Kept as a privacy-safe local outcome example."
          : "Result kept. This edit is not eligible for a local outcome example.",
      );
    } catch {
      if (mountedRef.current)
        setCheckpointStatus(
          "Result kept locally, but the privacy-safe outcome example could not be saved.",
        );
    }
    if (!mountedRef.current) return;
    setResultConversation(null);
    setStage("finished");
    addTimeline("result-kept", "ok");
  }, [addTimeline, rememberKeptResult]);

  const undoReviewedResult = useCallback(() => {
    const eligibility = resultEligibilityRef.current;
    const live = useEditorStore.getState();
    const latest = live.history.undoStack[live.history.undoStack.length - 1];
    if (
      !eligibility ||
      eligibility.used ||
      live.document !== eligibility.document ||
      live.document.revision !== eligibility.revision ||
      agentRunDocumentGeneration(live.document) !== eligibility.generation ||
      latest !== eligibility.command ||
      controllerRef.current ||
      executionOwnerRef.current !== null
    ) {
      resultEligibilityRef.current = null;
      setCheckpointStatus(
        "Revert is unavailable because the exact reviewed history state changed.",
      );
      return;
    }
    eligibility.used = true;
    live.undo();
    const after = useEditorStore.getState();
    const predecessor = after.document;
    if (
      !predecessor ||
      predecessor.revision !== eligibility.revision - 1 ||
      after.history.redoStack[after.history.redoStack.length - 1] !==
        eligibility.command
    ) {
      setCheckpointStatus(
        "The edit could not be verified as reverted. Review History before continuing.",
      );
    } else {
      // A checked human Undo is a hard run boundary. Keep the prior bounded
      // receipt visible until the next explicit preview, but synchronously
      // detach every provider/checkpoint authority so its successful-mutation
      // journal can never be resent against the reverted predecessor.
      detachRunAuthority({ runDocument: null, resetInteractionFlags: true });
      setCheckpointStatus(
        "Reverted the exact reviewed local edit. The prior run is closed; prepare a fresh exact preview to start again.",
      );
      setStage("stopped");
      addTimeline("result-undone", "ok");
    }
    resultEligibilityRef.current = null;
    setResultConversation(null);
  }, [addTimeline, detachRunAuthority]);

  /**
   * ADR 0009 steering without teardown. The typed text is classified through
   * the closed operator-feedback policy with the protocol's literal consent
   * flag; a rejection surfaces only enum copy and resolves nothing. Consent is
   * acknowledged exactly when this reviewed segment's provider-transfer
   * consent was consumed and has not been broken since.
   */
  const submitOperatorFeedback = (text: string) => {
    const segmentConsentAcknowledged =
      previewTransferState === "sent-or-may-have-been-sent" &&
      !stopRequestedRef.current;
    const classified = classifyAgentOperatorFeedbackTurnV1(
      segmentConsentAcknowledged
        ? { text, consentAcknowledged: true }
        : { text, consentAcknowledged: false },
      { budget: AGENT_RUN_OPERATIONAL_BUDGET, turnsUsed: turns },
    );
    if (
      classified.disposition !== "feedback-turn-allowed" ||
      !classified.feedback
    ) {
      setFeedbackNotice(OPERATOR_FEEDBACK_COPY[classified.code]);
      return;
    }
    pendingOperatorFeedbackRef.current = classified.feedback;
    resolvePendingProposalReview("feedback");
  };

  /**
   * Lazily creates the per-review preview coordinator. Every preview renders
   * inside a Canvas-owned disposable branch through the existing checked
   * executors and is proven restored before its outcome resolves; nothing a
   * preview does can commit, consume budget, or leave the device.
   */
  const acquireProposalPreviewCoordinator =
    (): ProposalPreviewCoordinator | null => {
      if (proposalPreviewCoordinatorRef.current)
        return proposalPreviewCoordinatorRef.current;
      if (!actions?.withRevertedDocumentState || !actions.snapshotComposite)
        return null;
      const coordinator = createProposalPreviewCoordinator({
        actions,
        readGeneration: () => {
          const document = useEditorStore.getState().document;
          return document ? agentRunDocumentGeneration(document) : -1;
        },
      });
      proposalPreviewCoordinatorRef.current = coordinator;
      return coordinator;
    };

  /**
   * Post-settle identity recheck, fail-closed: once the disposable branch has
   * restored, re-sync the identity watcher and treat any surviving foreign
   * document object as an operator document switch.
   */
  const settleTransientPreviewBranch = () => {
    const settled = useEditorStore.getState().document;
    documentIdentityRef.current = settled;
    if (runDocumentRef.current !== null && settled !== runDocumentRef.current)
      clearRunForDocumentChange();
  };

  /**
   * Shared guard, prologue, and settle for one disposable-branch preview
   * request against the pending review card. `onOutcome` runs only when the
   * exact card is still live; a late outcome is ignored.
   */
  const runInPreviewBranch = async <Outcome,>(
    call: (
      coordinator: ProposalPreviewCoordinator,
      request: ProposalPreviewableRequestV1,
    ) => Promise<Outcome>,
    onOutcome: (outcome: Outcome) => void,
  ): Promise<void> => {
    const pending = pendingProposalReviewRef.current;
    const request = pending?.previewRequest;
    if (!pending || !request || proposalPreviewBusy) return;
    const coordinator = acquireProposalPreviewCoordinator();
    if (!coordinator) {
      setProposalPreviewNotice(PROPOSAL_PREVIEW_COPY["branch-unavailable"]);
      return;
    }
    setProposalPreviewBusy(true);
    setProposalPreviewNotice(null);
    try {
      const outcome = await call(coordinator, request);
      // Ignore a late outcome once this exact review card is gone or swapped.
      if (!mountedRef.current || pendingProposalReviewRef.current !== pending)
        return;
      onOutcome(outcome);
    } finally {
      settleTransientPreviewBranch();
      if (mountedRef.current) setProposalPreviewBusy(false);
    }
  };

  /** Renders one uncommitted local preview of the pending previewable proposal. */
  const previewPendingProposal = () =>
    runInPreviewBranch(
      (coordinator, request) => coordinator.requestPreview(request),
      (outcome) => {
        if (outcome.code === "previewed") {
          setProposalPreviewImage(
            Object.freeze({
              dataUrl: previewImageDataUrl(outcome.preview),
              width: outcome.preview.width,
              height: outcome.preview.height,
            }),
          );
        } else {
          setProposalPreviewImage(null);
          setProposalPreviewNotice(PROPOSAL_PREVIEW_COPY[outcome.code]);
        }
      },
    );

  /** Derives bounded strength variants and previews them sequentially. */
  const compareStrengthVariants = () =>
    runInPreviewBranch(
      (coordinator, request) =>
        coordinator.requestStrengthVariantPreviews(request),
      (outcome) => {
        if (outcome.code === "strength-variants-previewed") {
          setStrengthVariants(outcome.variants);
          window.requestAnimationFrame(() =>
            variantSheetContainerRef.current?.focus({ preventScroll: true }),
          );
        } else {
          setStrengthVariants(null);
          setProposalPreviewNotice(PROPOSAL_PREVIEW_COPY[outcome.code]);
        }
      },
    );

  const discardStrengthVariants = () => {
    setStrengthVariants(null);
    window.requestAnimationFrame(() =>
      compareStrengthsButtonRef.current?.focus({ preventScroll: true }),
    );
  };

  /**
   * Swaps the pending review card to the human-chosen concrete strength
   * variant. Selection applies nothing and consumes no budget: the swapped
   * proposal (already re-validated by the same closed family parser, with its
   * own fresh fingerprint) simply becomes what Approve would execute through
   * the unchanged policy and executor checks. The model's expectation is
   * dropped because it predicted the original strength.
   */
  const selectStrengthVariant = (variant: ProposalStrengthVariantEntryV1) => {
    const pending = pendingProposalReviewRef.current;
    if (!pending || pending.proposal.kind !== "tool-call") return;
    const swapped: AgentToolCallProposalV1 = Object.freeze({
      kind: "tool-call",
      tool: pending.proposal.tool,
      args: variant.proposal as Record<string, unknown>,
    });
    const next: PendingProposalReview = Object.freeze({
      conversation: proposalConversation(
        pending.conversation.goal,
        swapped,
        pending.conversation.agentIntent ?? null,
      ),
      details: proposalReviewDetails(swapped, pending.document),
      expectation: null,
      proposal: swapped,
      document: pending.document,
      previewRequest: proposalPreviewableRequest(swapped, pending.document),
      resolve: pending.resolve,
    });
    approvedProposalOverrideRef.current = swapped;
    pendingProposalReviewRef.current = next;
    setPendingProposalReview(next);
    setStrengthVariants(null);
    setProposalPreviewImage(null);
    setProposalPreviewNotice(PROPOSAL_PREVIEW_COPY["variant-selected"]);
  };

  const removeDeferredResult = (key: string) => {
    commitDeferredResults(
      deferredResultsRef.current.filter((candidate) => candidate.key !== key),
    );
  };

  const keepDeferredResult = (card: DeferredMilestoneResult) => {
    removeDeferredResult(card.key);
    addTimeline("result-kept", "ok", card.turn);
  };

  const undoDeferredResult = (card: DeferredMilestoneResult) => {
    if (controllerRef.current || executionOwnerRef.current !== null) return;
    const live = useEditorStore.getState();
    const latest = live.history.undoStack[live.history.undoStack.length - 1];
    if (
      live.document !== card.document ||
      live.document.revision !== card.revisionAfter ||
      latest !== card.command
    ) {
      setCheckpointStatus(
        "Undo is unavailable for this deferred edit because the exact history state changed. Undo later deferred edits first, or review History.",
      );
      return;
    }
    live.undo();
    const after = useEditorStore.getState();
    const undone =
      after.document !== null &&
      after.document.revision === card.revisionAfter - 1 &&
      after.history.redoStack[after.history.redoStack.length - 1] ===
        card.command;
    // A checked human Undo is a hard run boundary: synchronously detach every
    // provider/checkpoint authority so the reverted state can never be resent.
    detachRunAuthority({ runDocument: null, resetInteractionFlags: true });
    removeDeferredResult(card.key);
    setResultConversation(null);
    setResultVerdict(null);
    setResultDiff(null);
    setStage("stopped");
    if (undone) {
      setCheckpointStatus(
        "Reverted the deferred local edit. The prior run is closed; remaining deferred edits still need Keep or Undo.",
      );
      addTimeline("result-undone", "ok", card.turn);
    } else {
      setCheckpointStatus(
        "The edit could not be verified as reverted. Review History before continuing.",
      );
    }
  };

  const outputRuntime = useMemo<AgentOutputCoordinatorRuntime | null>(() => {
    if (!actions) return null;
    // Deliberately read both stores at authority time. Rendered tab closures
    // can be stale during a tab switch or an undo ABA transition.
    const liveTabs = () => useDocumentTabsStore.getState();
    const tabFor = (document: EditorDocument) =>
      liveTabs().tabs.find(
        (tab) => tab.session?.document?.id === document.id,
      ) ?? null;
    const toTarget = (document: EditorDocument) => {
      const tab = tabFor(document);
      return tab
        ? {
            label: tab.title,
            witness: {
              document,
              documentId: document.id,
              revision: document.revision,
              generation: agentRunDocumentGeneration(document),
            },
          }
        : null;
    };
    return {
      actions,
      currentTarget: () => {
        const editor = useEditorStore.getState().document;
        const tabs = liveTabs();
        const tab = tabs.tabs.find(
          (candidate) => candidate.id === tabs.activeTabId,
        );
        // The tab route is presentation state and can lag one React tick
        // behind a checked Canvas commit. The current editor object remains
        // the authority; require only the stable tab/document identity here.
        if (!editor || tab?.session?.document?.id !== editor.id) return null;
        return toTarget(editor);
      },
      openTabs: () =>
        liveTabs().tabs.flatMap((tab) =>
          tab.session?.document
            ? [toTarget(tab.session.document)].filter(
                (value): value is NonNullable<typeof value> => value !== null,
              )
            : [],
        ),
    };
  }, [actions]);

  const generateCandidates = useCallback(async () => {
    if (!actions || candidateSession || candidateGenerating) return;
    const generation = ++candidateGenerationRef.current;
    setCandidateGenerating(true);
    try {
      const session = await createActiveLayerOpacityCandidateSession(
        {
          actions,
          readGeneration: () => {
            const document = useEditorStore.getState().document;
            return document ? agentRunDocumentGeneration(document) : -1;
          },
        },
        { values: [0.7, 0.8, 0.9, 1] },
      );
      if (mountedRef.current && generation === candidateGenerationRef.current)
        setCandidateSession(session);
      else session.discard();
    } catch {
      if (mountedRef.current && generation === candidateGenerationRef.current)
        setCheckpointStatus(
          "Local candidates could not be generated for the current document.",
        );
    } finally {
      if (mountedRef.current && generation === candidateGenerationRef.current)
        setCandidateGenerating(false);
    }
  }, [actions, candidateGenerating, candidateSession]);

  const saveInteractiveCheckpoint = useCallback(async () => {
    // Never checkpoint a live transport/executor or a pending proposal: those
    // objects can contain authority-bearing, provider-derived detail.
    const bindings = runBindingsRef.current;
    const checkpointEpoch = checkpointEpochRef.current;
    // A displayed proposal is safe to checkpoint only as the existing
    // redacted journal projection; the provider proposal itself remains in
    // React memory and is never serialized.
    if (
      (!preview &&
        !journalRef.current.some(
          (entry) => entry.sideEffect === "mutation" && entry.outcome !== "ok",
        )) ||
      !bindings ||
      checkpointWritingRef.current ||
      (controllerRef.current && !pendingProposalReviewRef.current) ||
      executionOwnerRef.current !== null ||
      stage === "executing" ||
      stage === "requesting"
    )
      return;
    checkpointWritingRef.current = true;
    setCheckpointStatus("Saving a local recovery checkpoint…");
    try {
      const persistedJournal = persistedCheckpointJournalRef.current;
      const capturedJournal = journalRef.current;
      const receipts = await Promise.all(
        capturedJournal.map((entry, localSequence) =>
          buildInteractiveRunJournalProjectionV1({
            sequence: persistedJournal.length + localSequence,
            turn: Math.max(1, entry.turn),
            kind:
              entry.kind === "execution"
                ? "execution"
                : entry.kind === "validation"
                  ? "validation"
                  : "checkpoint",
            operationCode: entry.tool === "none" ? "none" : entry.tool,
            outcome:
              entry.sideEffect === "mutation" && entry.outcome !== "ok"
                ? "uncertain"
                : entry.outcome === "ok"
                  ? "ok"
                  : entry.outcome === "skipped"
                    ? "skipped"
                    : entry.outcome === "failed"
                      ? "failed"
                      : "rejected",
            sideEffect: entry.sideEffect,
            revisionBefore: entry.revisionBefore,
            revisionAfter: entry.revisionAfter,
            summaryCode: entry.summaryCode,
            errorCode: entry.errorCode,
            settlement:
              entry.sideEffect === "mutation"
                ? entry.outcome === "ok"
                  ? "proven-settled"
                  : "outcome-uncertain"
                : "not-applicable",
          }),
        ),
      );
      if (receipts.some((entry) => !entry)) throw new Error("unsafe-journal");
      const journal = Object.freeze([
        ...persistedJournal,
        ...receipts.filter(
          (entry): entry is NonNullable<typeof entry> => entry !== null,
        ),
      ]);
      const checkpoint = await buildInteractiveRunCheckpointV1({
        digests: {
          plan: bindings.goal,
          source: bindings.source,
          catalog: bindings.catalog,
          engine: bindings.engine,
        },
        cursor: { nextTurn: turns + 1, nextPlanStep: 0 },
        counters: {
          turns,
          mutationAuthorityConsumed: mutations,
          visualObservations: visuals,
          externalEffectsInitiated: 0,
        },
        reloadPhase: capturedJournal.some(
          (entry) => entry.sideEffect === "mutation" && entry.outcome !== "ok",
        )
          ? "recovery-required"
          : "needs-exact-preview-review",
        journal,
      });
      if (!checkpoint) throw new Error("unsafe-checkpoint");
      const prior = interactiveCheckpointRef.current;
      const saved = prior
        ? await automationJobsDatabase.updateInteractiveRunCheckpoint(
            prior.jobId,
            prior.digest,
            checkpoint,
          )
        : await automationJobsDatabase.createInteractiveRunJob(checkpoint);
      if (
        checkpointEpoch !== checkpointEpochRef.current ||
        runBindingsRef.current !== bindings ||
        !mountedRef.current
      )
        return;
      if (
        (saved.status === "created" ||
          saved.status === "deduped" ||
          saved.status === "updated") &&
        "run" in saved
      ) {
        interactiveCheckpointRef.current = {
          jobId: saved.run.job.id,
          digest: saved.run.checkpoint.checkpointDigest,
        };
        persistedCheckpointJournalRef.current = saved.run.checkpoint.journal;
        // A new segment may have appended while IndexedDB was writing. Remove
        // only the exact captured prefix, never a later local receipt.
        if (
          journalRef.current.length >= capturedJournal.length &&
          capturedJournal.every(
            (entry, index) => journalRef.current[index] === entry,
          )
        ) {
          cumulativeRawJournalRef.current = combinedRawJournal(
            cumulativeRawJournalRef.current,
            capturedJournal,
          );
          journalRef.current = journalRef.current.slice(capturedJournal.length);
        }
        setCheckpointStatus(
          "Recovery checkpoint updated in Jobs. Continuing always requires a fresh reviewed segment.",
        );
      } else setCheckpointStatus("Checkpoint could not be saved.");
    } catch {
      if (checkpointEpoch === checkpointEpochRef.current && mountedRef.current)
        setCheckpointStatus(
          "Checkpoint could not be saved. Your local run remains available in this tab.",
        );
    } finally {
      checkpointWritingRef.current = false;
    }
  }, [mutations, preview, stage, turns, visuals]);

  // Safe boundaries only: an accepted proposal before execution is excluded,
  // as are active mutation/external-effect windows. This is intentionally
  // metadata-only; it never hydrates a proposal or authority back into state.
  useEffect(() => {
    const safeBoundary =
      Boolean(runBindingsRef.current) &&
      (Boolean(preview) ||
        journalRef.current.some(
          (entry) => entry.sideEffect === "mutation" && entry.outcome !== "ok",
        )) &&
      (!controllerRef.current || Boolean(pendingProposalReviewRef.current)) &&
      executionOwnerRef.current === null &&
      (stage === "paused" ||
        stage === "finished" ||
        stage === "stopped" ||
        stage === "awaiting-consent");
    if (safeBoundary) void saveInteractiveCheckpoint();
  }, [
    preview,
    resultConversation,
    saveInteractiveCheckpoint,
    stage,
    timeline.length,
  ]);

  // Durable run history (best-effort, local-only). One append per run key at
  // its first terminal stage: the privacy-redacted receipt, the enum terminal
  // status code, the user's own goal text, and the bounded telemetry summary.
  // A history-store failure is swallowed entirely — it can NEVER affect the
  // run outcome; the history panel itself reads as "History unavailable".
  useEffect(() => {
    if (stage !== "finished" && stage !== "stopped") return;
    const pending = historyPersistRef.current;
    const telemetry = telemetryRef.current;
    if (!pending.runKey || pending.persisted || !telemetry) return;
    const journal = combinedRawJournal(
      cumulativeRawJournalRef.current,
      journalRef.current,
    );
    let receipt: ReturnType<typeof buildAgentRunReceiptV1> = null;
    try {
      receipt = buildAgentRunReceiptV1({
        model: LOCAL_AGENT_COMPANION_MODEL,
        profile: AGENT_RUN_PROFILE,
        budget: AGENT_RUN_OPERATIONAL_BUDGET,
        counts: { turns, mutations, visualObservations: visuals },
        terminal: { stage, status: statusCode },
        journal,
        readResults: readResultsRef.current,
      });
    } catch {
      receipt = null;
    }
    if (
      !receipt ||
      (receipt.journal.length === 0 && receipt.inspections.length === 0)
    )
      return;
    pending.persisted = true;
    telemetry.observeJournal(journal);
    const store = historyStore ?? defaultAgentRunHistoryStore();
    const entry = {
      id: pending.runKey,
      endedAt: now(),
      terminalStatus: statusCode,
      receipt,
      goalText: goal,
      telemetry: telemetry.summary(),
    };
    try {
      void Promise.resolve()
        .then(() => store.append(entry))
        .catch(() => undefined);
    } catch {
      // History unavailable; the run outcome is unaffected.
    }
  }, [
    goal,
    historyStore,
    mutations,
    now,
    stage,
    statusCode,
    turns,
    visuals,
  ]);

  useEffect(() => {
    const resume = (detail: InteractiveAgentRunRecoveryLocator) => {
      if (detail.authorityGranted !== false) return;
      // Do not race a live transport/executor with a hydration request. The
      // person can Stop, wait for settlement, then Continue from Jobs.
      if (
        controllerRef.current ||
        executionOwnerRef.current !== null ||
        pendingProposalReviewRef.current
      ) {
        setCheckpointStatus(
          "Stop the active Agent Run and wait for it to settle before continuing a recovery checkpoint.",
        );
        return;
      }
      void automationJobsDatabase
        .loadInteractiveRunForExplicitResume(
          detail.jobId,
          detail.checkpointDigest,
          true,
        )
        .then((loaded) => {
          if (loaded.status !== "loaded" || !mountedRef.current) return;
          resolvePendingProposalReview("stop");
          invalidatePreviewAuthority();
          // Hydrate only bounded redacted progress. Goal text, proposals,
          // provider material, pixels and authority never enter this state.
          hydratedCheckpointRef.current = loaded.run.checkpoint;
          persistedCheckpointJournalRef.current = loaded.run.checkpoint.journal;
          interactiveCheckpointRef.current = {
            jobId: loaded.run.job.id,
            digest: loaded.run.checkpoint.checkpointDigest,
          };
          runBindingsRef.current = {
            goal: loaded.run.checkpoint.digests.plan,
            source: loaded.run.checkpoint.digests.source,
            catalog: loaded.run.checkpoint.digests.catalog,
            engine: loaded.run.checkpoint.digests.engine,
          };
          checkpointEpochRef.current += 1;
          journalRef.current = [];
          cumulativeRawJournalRef.current = [];
          setTurns(loaded.run.checkpoint.counters.turns);
          mutationsRef.current =
            loaded.run.checkpoint.counters.mutationAuthorityConsumed;
          setMutations(
            loaded.run.checkpoint.counters.mutationAuthorityConsumed,
          );
          setVisuals(loaded.run.checkpoint.counters.visualObservations);
          runIdRef.current = null;
          runGoalRef.current = null;
          runDocumentRef.current = null;
          setGoal("");
          setResultConversation(null);
          setStage("idle");
          setStatusCode("run-cleared");
          setCheckpointStatus(
            "Interrupted run loaded as redacted recovery information only. Re-enter the matching goal and prepare a new exact source preview; no prior proposal or authority was restored.",
          );
          window.requestAnimationFrame(() => {
            (
              reviewRequiredHeadingRef.current ?? checkpointStatusRef.current
            )?.focus({ preventScroll: true });
          });
        });
    };
    return subscribeInteractiveAgentRunRecovery(resume);
  }, [invalidatePreviewAuthority, resolvePendingProposalReview]);

  const authorityProfileLabel =
    authorityProfile === "interactive-s"
      ? "Interactive S"
      : authorityProfile === "procedure-m"
        ? "Procedure M"
        : "Project L";
  const agentRunSettings = (
    <details
      className="mt-2 overflow-hidden rounded border border-border bg-panel text-[11px] text-secondary"
      data-testid="agent-run-settings"
    >
      <summary
        aria-label="Run Settings & Privacy"
        className="focus-ring flex min-h-11 cursor-pointer items-center justify-between gap-2 px-2 py-1.5 hover:bg-hover"
      >
        <span className="min-w-0">
          <span className="block font-medium text-primary">
            Run Settings &amp; Privacy
          </span>
          <span className="block truncate text-[10px] text-muted">
            {authorityProfileLabel} · bounded local authority
          </span>
        </span>
        {authorityProfile === "interactive-s" ? (
          <span className="shrink-0 text-[10px] numeric text-muted">
            {turns}/{AGENT_RUN_OPERATIONAL_BUDGET.maxTurns} turns
          </span>
        ) : null}
      </summary>
      <div className="border-t border-border p-2">
        <fieldset className="rounded border border-border bg-input p-1">
          <legend className="px-1 text-[10px] font-medium text-primary">
            Automation Authority
          </legend>
          <div className="grid grid-cols-1 gap-1">
            {(
              [
                [
                  "interactive-s",
                  "Interactive S",
                  "Runs here · 8 turns, 4 edits, 5 views · review after every edit",
                ],
                [
                  "procedure-m",
                  "Procedure M",
                  "Runs locally · up to 16 edits · review after every edit by default; separately approved checked-local spans may include up to four edits",
                ],
                [
                  "project-l",
                  "Project L",
                  "Durable Batch Treatment · route to Jobs · no interactive mutation",
                ],
              ] as const
            ).map(([id, label, detail]) => (
              <button
                aria-describedby={
                  executionOwner !== null ||
                  Boolean(controllerRef.current) ||
                  procedureRecoveryBlocksAcquisition
                    ? "agent-authority-profile-unavailable"
                    : undefined
                }
                aria-pressed={authorityProfile === id}
                className="focus-ring min-h-11 rounded border border-transparent px-2 py-1 text-left text-[11px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45 aria-pressed:border-accent aria-pressed:bg-active"
                disabled={
                  executionOwner !== null ||
                  Boolean(controllerRef.current) ||
                  procedureRecoveryBlocksAcquisition
                }
                key={id}
                onClick={() => selectAuthorityProfile(id)}
                ref={id === "project-l" ? projectLProfileRef : undefined}
                type="button"
              >
                <span className="block font-medium">{label}</span>
                <span
                  className={
                    authorityProfile === id
                      ? "block text-[10px] leading-4 text-primary"
                      : "block text-[10px] leading-4 text-secondary"
                  }
                >
                  {detail}
                </span>
              </button>
            ))}
          </div>
        </fieldset>
        {executionOwner !== null ||
        controllerRef.current ||
        procedureRecoveryBlocksAcquisition ? (
          <p
            aria-live="polite"
            className="mt-1 text-[10px] leading-4 text-secondary"
            id="agent-authority-profile-unavailable"
          >
            Authority profiles are temporarily unavailable while a bounded
            action or exact recovery holds the execution lease.
          </p>
        ) : null}
        {authorityProfile === "interactive-s" ? (
          <>
            <div className="mt-2 grid grid-cols-3 gap-1 rounded border border-border bg-input p-2 text-[10px] numeric text-muted">
              <span>
                Turns {turns}/{AGENT_RUN_OPERATIONAL_BUDGET.maxTurns}
              </span>
              <span>
                Edits {mutations}/{AGENT_RUN_OPERATIONAL_BUDGET.maxMutations}
              </span>
              <span>
                Views {visuals}/
                {AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations}
              </span>
            </div>
            {companionState === "ready" ? (
              <div className="mt-2 flex min-h-11 items-center justify-between gap-2 rounded border border-border bg-input pl-2 text-[10px] text-muted">
                <span>Connected · Gemini 3.6 Flash</span>
                <button
                  className="focus-ring min-h-11 rounded border-l border-border px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45"
                  disabled={Boolean(controllerRef.current)}
                  onClick={() => void checkCompanion()}
                  type="button"
                >
                  Recheck Connection
                </button>
              </div>
            ) : (
              <details className="mt-2 rounded border border-border bg-input px-2 text-[10px] leading-4 text-muted">
                <summary className="focus-ring flex min-h-11 cursor-pointer items-center text-primary">
                  Connection Help
                </summary>
                <p className="pb-2">
                  Start the local companion with{" "}
                  <code>
                    ~/.config/ai-keys/run.zsh npm run automation:agent-companion
                  </code>
                  , then choose Recheck Connection. Your provider key stays in
                  the local wrapper.
                </p>
              </details>
            )}
            <button
              className="focus-ring mt-2 min-h-11 w-full rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
              disabled={
                !renderedPreview ||
                Boolean(controllerRef.current) ||
                Boolean(pendingProposalReview)
              }
              onClick={() => void saveInteractiveCheckpoint()}
              type="button"
            >
              Save Checkpoint to Jobs
            </button>
            <AgentTrustDial
              hasActiveLease={
                executionOwner !== null || Boolean(controllerRef.current)
              }
              documentId={currentDocument?.id}
              runId={runIdRef.current ?? undefined}
              onAllowlistChange={handleAllowlistChange}
              onOpenProcedureSetup={openProcedureSetup}
              onTrustPolicyChange={handleTrustPolicyChange}
            />
            {!spatialGoal ? (
              <details className="mt-2 text-[10px] leading-4 text-muted">
                <summary className="focus-ring flex min-h-11 cursor-pointer items-center rounded">
                  Google Gemini Transfer Details
                </summary>
                <p className="mt-1.5">
                  The displayed goal, exact low-resolution preview,
                  provider-safe editor observation, and bounded run-progress
                  receipts are sent through your local Gemini API key. The app
                  requests stateless turns (<code>store:false</code>) and does
                  not persist raw provider output locally. After approval, this
                  bounded run segment may send the displayed goal, later
                  provider-safe observations, and sanitized progress receipts
                  for up to {AGENT_RUN_OPERATIONAL_BUDGET.maxTurns} turns, until
                  a new exact preview, a goal edit, Stop, or run end. One
                  same-turn format repair may make a second Gemini request and
                  may retransmit the exact preview on its preview-bearing turn.
                  Stop can discard a late result and prevent new local actions,
                  but it cannot retract content already sent to Google. Google
                  project/account settings and paid or unpaid terms still apply;
                  on unpaid quota, content may be used to improve Google
                  products.
                </p>
                <p className="mt-1.5">
                  Each turn sends a name-, text-, path-, and local-ID-free
                  observation: canvas dimensions; exact selection bounds; layer
                  counts; and an opaque graph for every layer’s order, nesting,
                  transforms, mask/clipping state, effect/style types,
                  visibility, read-only lock state, opacity, and blend mode. A
                  local inspection can add up to four bounded numeric-only read
                  results (for example luminance, channel means, clipping,
                  contrast, noise, edge sharpness, and alpha coverage); it never
                  sends pixels, coordinates, local IDs, names, paths, or
                  inspection source imagery. Up to 24 sanitized run-progress
                  receipts may also be resent; they contain only tool type,
                  outcome, side-effect class, document revision numbers, and
                  fixed summary/error codes—not local IDs, names, pixels,
                  provider prose, or raw errors. Recognized spatial goals are
                  forced into local review before provider dispatch. Maximum:{" "}
                  {AGENT_RUN_OPERATIONAL_BUDGET.maxTurns} agent turns,{" "}
                  {AGENT_RUN_OPERATIONAL_BUDGET.maxTurns * 2} Gemini requests,{" "}
                  {AGENT_RUN_OPERATIONAL_BUDGET.maxMutations} local mutations,
                  and {AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations}{" "}
                  visual observations. One same-turn format repair may occur;
                  there is no automatic transport retry. Hidden reasoning and
                  raw provider output are not shown or stored.
                </p>
              </details>
            ) : null}
          </>
        ) : null}
      </div>
    </details>
  );

  return (
    <section
      aria-busy={busy}
      aria-label="Interactive Agent Run"
      className="min-w-0 w-full overflow-hidden rounded border border-border bg-input p-2"
      data-agent-run={companionState}
      data-automation-workspace-host="true"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[12px] font-medium text-primary">Agent Run</h2>
          <p className="mt-0.5 text-[11px] leading-4 text-muted">
            Describe an outcome, then review the exact preview and every edit.
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <button
            aria-label={`Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total} Capabilities: ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.agentRun} ready in Agent Run and ${AGENT_CAPABILITY_STARTERS_V1.length} guided starters`}
            aria-haspopup="dialog"
            aria-expanded={capabilityBrowserOpen}
            className="focus-ring min-h-11 rounded border border-border bg-panel px-2 py-1 text-left text-[11px] leading-4 text-primary hover:bg-hover"
            onClick={() => setCapabilityBrowserOpen(true)}
            ref={capabilityBrowserButtonRef}
            type="button"
          >
            <span className="block font-medium">
              Explore {AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total} Capabilities
            </span>
            <span className="block text-[10px] text-muted">
              {AGENT_CAPABILITY_CATALOG_SUMMARY_V1.agentRun} ready ·{" "}
              {AGENT_CAPABILITY_STARTERS_V1.length} guided starters
            </span>
          </button>
          <span
            aria-label={
              companionState === "ready"
                ? "Gemini companion connected"
                : companionState === "checking"
                  ? "Checking Gemini companion"
                  : "Gemini companion unavailable"
            }
            className={
              "inline-flex items-center gap-1 text-[10px] " +
              (companionState === "ready"
                ? "text-emerald-300"
                : companionState === "checking"
                  ? "text-muted"
                  : "text-yellow-200")
            }
            role="status"
          >
            <span
              aria-hidden="true"
              className={
                "h-1.5 w-1.5 rounded-full " +
                (companionState === "ready"
                  ? "bg-emerald-400"
                  : companionState === "checking"
                    ? "bg-muted"
                    : "bg-yellow-300")
              }
            />
            {companionState === "ready"
              ? "Gemini Ready"
              : companionState === "checking"
                ? "Checking…"
                : "Gemini Offline"}
          </span>
        </div>
      </div>
      {procedureRunPresentation.phase === "recovery-required" ? (
        <section
          aria-label="Reviewed Procedure recovery"
          className="mt-2 rounded border border-danger/50 bg-panel p-2 text-[11px] leading-4 text-secondary"
          role="status"
        >
          <p className="font-medium text-primary">
            A previous Reviewed Procedure run needs exact recovery.
          </p>
          <p className="mt-1">
            Further Gemini and Procedure acquisition is blocked. Revert the
            exact native History span, or inspect History if recovery becomes
            quarantined.
          </p>
          <button
            className="focus-ring mt-2 min-h-11 rounded border border-danger/60 px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45"
            disabled={procedureRecoveryBusy}
            onClick={() => void revertDetachedProcedure()}
            type="button"
          >
            {procedureRecoveryBusy
              ? "Reverting Exact Native Edit…"
              : "Revert Exact Native Edit"}
          </button>
        </section>
      ) : procedureRunPresentation.phase === "quarantined" ? (
        <p
          className="mt-2 rounded border border-danger/50 bg-panel p-2 text-[11px] leading-4 text-secondary"
          role="status"
        >
          Reviewed Procedure recovery was quarantined because the exact History
          witness drifted or reverted only partially. Inspect History before any
          further automation.
        </p>
      ) : null}
      {statusCode === "profile-changed-recapture-required" &&
      authorityProfile !== "interactive-s" ? (
        <p
          aria-live="polite"
          className="mt-2 rounded border border-border bg-panel p-2 text-[11px] text-secondary"
          data-agent-run-status-code={statusCode}
          role="status"
        >
          {statusMessage(statusCode)}
        </p>
      ) : null}
      {authorityProfile === "project-l" ? (
        <p
          className="mt-2 rounded border border-accent/30 bg-accent/10 p-2 text-[11px] leading-4 text-secondary"
          role="status"
        >
          Project L opens durable Batch Treatment in Jobs. It never grants
          interactive Agent Run mutation authority.
        </p>
      ) : null}
      {authorityProfile !== "project-l" ? (
        <div
          aria-label="Agent automation mode"
          className="mt-2 grid grid-cols-2 gap-1 rounded border border-border bg-panel p-1"
          role="tablist"
        >
          <p className="sr-only" id="agent-run-mode-lease-reason">
            The other automation mode is unavailable while the current action
            holds the shared execution lease.
          </p>
          <button
            aria-controls="agent-run-gemini-workspace"
            aria-describedby={
              executionOwner === "procedure"
                ? "agent-run-mode-lease-reason"
                : undefined
            }
            aria-selected={workspaceMode === "gemini"}
            className="focus-ring min-h-11 rounded px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45 aria-selected:bg-active"
            disabled={executionOwner === "procedure"}
            id="agent-run-gemini-tab"
            onClick={() => selectWorkspaceTab("gemini")}
            onKeyDown={onWorkspaceTabKeyDown}
            ref={geminiTabRef}
            role="tab"
            tabIndex={workspaceMode === "gemini" ? 0 : -1}
            type="button"
          >
            Gemini Run
          </button>
          <button
            aria-controls="agent-run-procedure-workspace"
            aria-describedby={
              executionOwner === "gemini"
                ? "agent-run-mode-lease-reason"
                : undefined
            }
            aria-selected={workspaceMode === "procedure"}
            className="focus-ring min-h-11 rounded px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45 aria-selected:bg-active"
            disabled={executionOwner === "gemini"}
            id="agent-run-procedure-tab"
            onClick={() => selectWorkspaceTab("procedure")}
            onKeyDown={onWorkspaceTabKeyDown}
            ref={procedureTabRef}
            role="tab"
            tabIndex={workspaceMode === "procedure" ? 0 : -1}
            type="button"
          >
            Reviewed Procedure
          </button>
        </div>
      ) : (
        <section
          aria-label="Project L authority profile"
          className="mt-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-secondary"
          role="status"
        >
          Project L is a durable Jobs route. Interactive Gemini and Reviewed
          Procedure execution are unavailable here. Open Jobs to plan or monitor
          Batch Treatment.
        </section>
      )}
      <div
        aria-hidden={
          workspaceMode !== "procedure" || authorityProfile !== "procedure-m"
        }
        aria-labelledby="agent-run-procedure-tab"
        {...(workspaceMode === "procedure" && authorityProfile === "procedure-m"
          ? {}
          : { inert: "" })}
        hidden={
          workspaceMode !== "procedure" || authorityProfile !== "procedure-m"
        }
        id="agent-run-procedure-workspace"
        role="tabpanel"
      >
        <ReviewedProcedureWorkspace
          acquireExecutionLease={acquireProcedureExecutionLease}
          executionAvailable={executionAvailable && executionOwner !== "gemini"}
        />
      </div>
      {workspaceMode === "gemini" && authorityProfile === "interactive-s" ? (
        <div
          aria-labelledby="agent-run-gemini-tab"
          id="agent-run-gemini-workspace"
          role="tabpanel"
        >
          <AgentCapabilityBrowser
            context={capabilityBrowserContext}
            onSelection={(selection: AgentCapabilityBrowserSelectionV1) => {
              const route = "route" in selection ? selection.route : undefined;
              capabilityHandoffFocusRef.current =
                route === "jobs"
                  ? "external"
                  : route === "candidate-comparison"
                    ? "candidate"
                    : route === "procedure-skill-library"
                      ? "procedure"
                      : "goal";
              if (selection.composerDraft) updateGoal(selection.composerDraft);
              setStarterRoute(route ?? null);
              setCandidateSession(null);
              if (route === "local-region-review") {
                updateGoal(
                  "Blur the background after I approve the exact local mask.",
                );
                addTimeline("local-region-review-required", "ok");
              } else if (route === "jobs") {
                window.dispatchEvent(
                  new CustomEvent("gimpshop:open-automation-jobs", {
                    detail: { opener: "agent-capability" },
                  }),
                );
              } else if (route === "procedure-skill-library") {
                selectWorkspaceTab("procedure");
              }
            }}
            onOpenChange={(open) => {
              setCapabilityBrowserOpen(open);
              if (!open)
                window.requestAnimationFrame(() => {
                  const handoff = capabilityHandoffFocusRef.current;
                  capabilityHandoffFocusRef.current = null;
                  if (handoff === "goal")
                    goalInputRef.current?.focus({ preventScroll: true });
                  else if (handoff === "candidate") {
                    const button = candidateGenerateButtonRef.current;
                    button?.focus({ preventScroll: true });
                    button?.scrollIntoView?.({ block: "nearest" });
                  } else if (handoff === "procedure")
                    procedureTabRef.current?.focus({ preventScroll: true });
                  else if (!handoff)
                    capabilityBrowserButtonRef.current?.focus({
                      preventScroll: true,
                    });
                });
            }}
            open={capabilityBrowserOpen}
          />
          {starterRoute === "candidate-comparison" ? (
            <section
              aria-busy={candidateGenerating}
              className="mt-2 rounded border border-border bg-panel p-3"
            >
              <p className="text-[12px] text-primary">
                Compare bounded local opacity candidates
              </p>
              <p className="mt-1 text-[11px] text-muted">
                Generate previews locally, then choose and apply one exact
                candidate.
              </p>
              <button
                className="focus-ring mt-2 min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                disabled={Boolean(candidateSession) || candidateGenerating}
                onClick={() => void generateCandidates()}
                ref={candidateGenerateButtonRef}
                type="button"
              >
                {candidateGenerating
                  ? "Generating Candidates…"
                  : "Generate Candidates"}
              </button>
              {candidateGenerating ? (
                <p className="mt-1 text-[11px] text-secondary" role="status">
                  Generating local candidate previews…
                </p>
              ) : null}
              {candidateSession ? (
                <div className="mt-3">
                  <AgentCandidateContactSheet
                    session={candidateSession}
                    onApplied={(result) => {
                      setCandidateSession(null);
                      setCheckpointStatus(
                        `Applied ${Math.round(result.opacity * 100)}% opacity as one reversible local edit.`,
                      );
                    }}
                    onDiscard={() => {
                      candidateSession.discard();
                      setCandidateSession(null);
                      setCheckpointStatus(
                        "Candidate sheet discarded. Generate a new local comparison for the current document.",
                      );
                    }}
                  />
                </div>
              ) : null}
            </section>
          ) : null}
          {(starterRoute === "output-export" ||
            starterRoute === "cross-document-copy") &&
          outputRuntime ? (
            <div className="mt-2">
              <AgentOutputWorkspace
                runId={runIdRef.current ?? "local-output"}
                runtime={outputRuntime}
                task={
                  starterRoute === "output-export" ? "export" : "embedded-copy"
                }
              />
            </div>
          ) : null}
          <label className="sr-only" htmlFor="agent-run-goal">
            Agent Run goal
          </label>
          <textarea
            aria-describedby={
              spatialGoal
                ? "agent-run-local-region-review-announcement"
                : undefined
            }
            aria-readonly={goalLocked}
            id="agent-run-goal"
            aria-label="Agent Run goal"
            className="mt-1 h-20 w-full resize-none rounded border border-border bg-panel p-2 text-[12px] leading-4 text-primary outline-none focus-ring placeholder:text-muted read-only:cursor-text read-only:opacity-75"
            maxLength={2000}
            onChange={(event) => updateGoal(event.currentTarget.value)}
            placeholder="Describe the outcome you want"
            readOnly={goalLocked}
            ref={goalInputRef}
            value={goal}
          />
          {checkpointStatus ? (
            <p
              className="mt-1 text-[11px] leading-4 text-secondary"
              ref={checkpointStatusRef}
              role="status"
              tabIndex={-1}
            >
              {checkpointStatus}
            </p>
          ) : null}
          {budgetMeterVisible && telemetryLive ? (
            <p
              aria-label="Run budget meter"
              className="numeric mt-2 flex flex-wrap gap-x-3 gap-y-0.5 rounded border border-border bg-panel px-2 py-1.5 text-[10px] text-muted"
              data-testid="agent-run-budget-meter"
            >
              <span>
                Turn {telemetryLive.turns.used}/{telemetryLive.turns.cap}
              </span>
              <span>
                Edits {telemetryLive.mutationAuthority.used}/
                {telemetryLive.mutationAuthority.cap}
              </span>
              <span>
                Observations {telemetryLive.visualObservations.used}/
                {telemetryLive.visualObservations.cap}
              </span>
              <ElapsedMeter readElapsedMs={readTelemetryElapsedMs} />
            </p>
          ) : null}
          {pendingProposalReview ? (
            <>
              {pendingProposalReview.details ? (
                <section
                  aria-label="Exact proposal review details"
                  className="mt-2 rounded border border-accent/40 bg-accent/10 p-3"
                >
                  <h3
                    className="text-[12px] font-medium text-primary"
                    ref={proposalDetailsHeadingRef}
                    tabIndex={-1}
                  >
                    {pendingProposalReview.details.title}
                  </h3>
                  <dl className="mt-2 grid gap-1 text-[11px] leading-4 text-secondary">
                    <div>
                      <dt className="inline font-medium text-primary">
                        Target:{" "}
                      </dt>
                      <dd className="inline">
                        {pendingProposalReview.details.target}
                      </dd>
                    </div>
                    <div>
                      <dt className="inline font-medium text-primary">
                        Operation:{" "}
                      </dt>
                      <dd className="inline">
                        {pendingProposalReview.details.operation}
                      </dd>
                    </div>
                    {pendingProposalReview.details.values.length === 0 ? (
                      <div>
                        <dt className="inline font-medium text-primary">
                          Bounded values:{" "}
                        </dt>
                        <dd className="inline">none</dd>
                      </div>
                    ) : null}
                    {pendingProposalReview.details.values.map((detail) => (
                      <div key={detail.label}>
                        <dt className="inline font-medium text-primary">
                          {detail.label}:{" "}
                        </dt>
                        <dd className="break-words inline">{detail.value}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-2 text-[11px] leading-4 text-secondary">
                    These exact bounded local values will be checked again
                    before this reversible edit can run.
                  </p>
                </section>
              ) : null}
              {pendingProposalReview.expectation ? (
                <p
                  className="mt-2 rounded border border-border bg-input p-2 text-[11px] leading-4 text-secondary"
                  data-testid="agent-run-expectation"
                >
                  {pendingProposalReview.expectation.ok
                    ? "Expects: " +
                      expectationSummaryLine(
                        pendingProposalReview.expectation.expectation,
                      )
                    : AGENT_OUTCOME_ASSERTION_COPY[
                        pendingProposalReview.expectation.reasonCode
                      ]}
                </p>
              ) : null}
              {pendingProposalReview.previewRequest ? (
                <section
                  aria-label="Local proposal preview"
                  className="mt-2 rounded border border-border bg-panel p-2"
                >
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                      disabled={proposalPreviewBusy}
                      onClick={() => void previewPendingProposal()}
                      type="button"
                    >
                      Preview
                    </button>
                    <button
                      className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                      disabled={proposalPreviewBusy}
                      onClick={() => void compareStrengthVariants()}
                      ref={compareStrengthsButtonRef}
                      type="button"
                    >
                      Compare Strengths
                    </button>
                  </div>
                  <p className="mt-1 text-[10px] leading-4 text-muted">
                    Previews render locally in a disposable branch that is
                    restored before anything else happens. They apply nothing
                    and consume no run budget.
                  </p>
                  {proposalPreviewBusy ? (
                    <p
                      className="mt-1 text-[11px] text-secondary"
                      role="status"
                    >
                      Rendering local preview…
                    </p>
                  ) : null}
                  {proposalPreviewImage ? (
                    <>
                      <img
                        alt="Uncommitted local preview of this proposal"
                        className="mt-2 max-h-44 w-full rounded border border-border bg-canvas object-contain"
                        src={proposalPreviewImage.dataUrl}
                      />
                      <p className="mt-1 text-[10px] leading-4 text-muted">
                        Uncommitted preview: {proposalPreviewImage.width} ×{" "}
                        {proposalPreviewImage.height} px. Approving above is
                        still the only way to apply this edit.
                      </p>
                    </>
                  ) : null}
                  {proposalPreviewNotice ? (
                    <p
                      className="mt-1 text-[11px] leading-4 text-secondary"
                      role="status"
                    >
                      {proposalPreviewNotice}
                    </p>
                  ) : null}
                </section>
              ) : null}
              {strengthVariants ? (
                <div
                  className="focus-ring mt-2 rounded"
                  ref={variantSheetContainerRef}
                  tabIndex={-1}
                >
                  <AgentProposalVariantContactSheet
                    onDiscard={discardStrengthVariants}
                    onSelectVariant={selectStrengthVariant}
                    variants={strengthVariants}
                  />
                </div>
              ) : null}
              <AgentConversationThread
                conversation={pendingProposalReview.conversation}
                feedbackNotice={feedbackNotice}
                onApprove={() => resolvePendingProposalReview("approve")}
                onRevise={() => resolvePendingProposalReview("revise")}
                onSendFeedback={submitOperatorFeedback}
                onStop={() => {
                  stopRequestedRef.current = true;
                  resolvePendingProposalReview("stop");
                  controllerRef.current?.abort();
                }}
              />
            </>
          ) : null}
          {renderedResultConversation && !pendingProposalReview ? (
            <>
              <AgentConversationThread
                conversation={renderedResultConversation}
                milestoneDiff={resultDiff}
                onKeepResult={() => {
                  void keepReviewedResult();
                }}
                onStop={stopOrClear}
                onUndo={undoReviewedResult}
              />
              {resultVerdict ? (
                <OutcomeVerdictBadge evaluation={resultVerdict} />
              ) : null}
            </>
          ) : null}
          {renderedResultConversation && !pendingProposalReview ? (
            <label className="mt-2 flex gap-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-secondary">
              <input
                checked={rememberKeptResult}
                className="focus-ring mt-0.5"
                onChange={(event) =>
                  setRememberKeptResult(event.currentTarget.checked)
                }
                type="checkbox"
              />
              <span>
                <span className="font-medium text-primary">
                  Save a local planning example
                </span>
                <br />
                Optional and off by default. Stores only closed local
                capability/action classifications and fixed result counts for
                future local planning; never your goal, provider text, document
                IDs, pixels, previews, or receipts.
              </span>
            </label>
          ) : null}
          {deferredResults.length > 0 && !controllerRef.current ? (
            <section
              aria-label="Milestone review"
              className="mt-2 rounded border border-accent/40 bg-panel p-3"
            >
              <h3 className="text-[12px] font-medium text-primary">
                Milestone Review — Deferred Edits
              </h3>
              <p className="mt-1 text-[11px] leading-4 text-secondary">
                These allowlisted non-destructive edits were applied with their
                checkpoints and journal receipts, and their exact review was
                deferred to this milestone. Keep or undo each edit before this
                run can finish. Undo works newest first.
              </p>
              <ol className="mt-2 space-y-2">
                {[...deferredResults].reverse().map((card) => (
                  <li
                    className="rounded border border-border bg-panel-raised p-3"
                    key={card.key}
                  >
                    <p className="text-[12px] font-medium text-primary">
                      Turn {card.turn} · {card.title}
                    </p>
                    {card.beforeDataUrl && card.afterDataUrl ? (
                      <div className="mt-2 min-w-0">
                        <AgentDiffViewer
                          afterDataUrl={card.afterDataUrl}
                          beforeDataUrl={card.beforeDataUrl}
                          heatmapDataUrl={card.diff.heatmapDataUrl}
                          parameterDeltas={card.diff.parameterDeltas}
                          {...(typeof card.diff.width === "number" &&
                          typeof card.diff.height === "number"
                            ? {
                                height: card.diff.height,
                                width: card.diff.width,
                              }
                            : {})}
                        />
                      </div>
                    ) : (
                      <div className="mt-2 grid min-w-0 gap-2 sm:grid-cols-2">
                        {card.beforeDataUrl ? (
                          <img
                            alt="Before local edit"
                            className="aspect-video w-full rounded border border-border object-contain"
                            src={card.beforeDataUrl}
                          />
                        ) : null}
                        {card.afterDataUrl ? (
                          <img
                            alt="After local edit"
                            className="aspect-video w-full rounded border border-border object-contain"
                            src={card.afterDataUrl}
                          />
                        ) : null}
                      </div>
                    )}
                    {card.verdict ? (
                      <OutcomeVerdictBadge evaluation={card.verdict} />
                    ) : null}
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        className="focus-ring min-h-11 rounded bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hover"
                        onClick={() => keepDeferredResult(card)}
                        type="button"
                      >
                        Keep Edit
                      </button>
                      <button
                        className="focus-ring min-h-11 rounded border border-border bg-panel px-3 text-[12px] text-primary hover:bg-hover"
                        onClick={() => undoDeferredResult(card)}
                        type="button"
                      >
                        Undo Edit
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          {!spatialGoal &&
          statusCode !== "profile-changed-recapture-required" ? (
            <>
              {!rendererRecoveryRequired ? (
                <button
                  aria-describedby={
                    !companionReady
                      ? "agent-run-connection-status"
                      : prepareReason
                        ? "agent-run-prepare-reason"
                        : undefined
                  }
                  className={
                    "focus-ring mt-2 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded border px-2 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-45 " +
                    (renderedPreview
                      ? "border-border bg-panel text-secondary hover:bg-hover hover:text-primary"
                      : "border-accent-muted bg-accent-muted text-primary hover:bg-accent")
                  }
                  data-agent-run-primary-action={
                    renderedPreview ? undefined : "true"
                  }
                  disabled={!canPrepare}
                  onClick={prepareFromButton}
                  ref={prepareButtonRef}
                  type="button"
                >
                  <Play aria-hidden="true" className="h-3.5 w-3.5" />
                  {stage === "preparing-preview"
                    ? "Preparing Exact Preview…"
                    : renderedPreview
                      ? "Refresh Exact Preview"
                      : "Prepare Exact Preview"}
                </button>
              ) : null}
              {prepareReason && companionReady ? (
                <p
                  className="mt-1 text-[11px] leading-4 text-muted"
                  id="agent-run-prepare-reason"
                >
                  {prepareReason}
                </p>
              ) : null}
              {companionState !== "ready" ? (
                <div
                  className="mt-0 flex min-h-11 min-w-0 items-center justify-between gap-2 rounded border border-yellow-400/30 bg-yellow-400/10 pl-2 text-[11px] text-yellow-100"
                  id="agent-run-connection-status"
                  role="status"
                >
                  <span className="min-w-0 leading-4">
                    {companionState === "checking"
                      ? "Checking the local Gemini connection…"
                      : "Gemini isn’t connected yet."}
                  </span>
                  <button
                    className="focus-ring min-h-11 shrink-0 rounded border-l border-border bg-input px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45"
                    disabled={
                      companionState === "checking" ||
                      Boolean(controllerRef.current)
                    }
                    onClick={() => void checkCompanion()}
                    type="button"
                  >
                    {companionState === "checking"
                      ? "Checking Connection…"
                      : "Recheck Connection"}
                  </button>
                </div>
              ) : null}
              {rendererRecoveryRequired ? (
                <div
                  className="mt-2 rounded border border-danger/60 bg-danger/10 p-2 text-[11px] leading-4 text-primary"
                  ref={rendererWarningRef}
                  role="alert"
                  tabIndex={-1}
                >
                  {statusMessage("renderer-unavailable-after-commit")}
                </div>
              ) : null}
              {renderedPreview ? (
                <>
                  {stage === "paused" ||
                  statusCode === "visual-check-required" ||
                  statusCode === "final-preview-prepared-locally" ? (
                    <h3
                      className="mt-2 text-[12px] font-medium text-primary"
                      ref={reviewRequiredHeadingRef}
                      tabIndex={-1}
                    >
                      {mutations > 0
                        ? "Applied — Review Result"
                        : "Review Required"}
                    </h3>
                  ) : null}
                  <img
                    alt="Exact reviewed Agent Run preview"
                    className="mt-2 max-h-44 w-full rounded border border-border bg-canvas object-contain"
                    src={renderedPreview.dataUrl}
                  />
                  <p className="mt-1 text-[10px] leading-4 text-muted">
                    Encoded preview: {renderedPreview.input.width} ×{" "}
                    {renderedPreview.input.height} px. Inspect the full canvas
                    at 100% for fine artifacts.
                  </p>
                  {previewTransferState === "awaiting-consent" ? (
                    <>
                      <p className="mt-2 rounded border border-accent/30 bg-accent/10 p-2 text-[11px] leading-4 text-secondary">
                        Interactive S sends Google Gemini this exact preview,
                        your displayed goal, provider-safe observations, and
                        bounded progress receipts for this reviewed segment. Do
                        not send sensitive imagery.
                      </p>
                      <label className="mt-2 flex min-h-11 items-center gap-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-primary">
                        <input
                          aria-describedby="agent-run-provider-consent-detail"
                          data-testid="agent-run-interactive-s-consent"
                          checked={consented}
                          className="h-4 w-4 shrink-0"
                          onChange={(event) => {
                            const approved =
                              event.currentTarget.checked &&
                              previewAuthorityMatches(renderedPreview, false) &&
                              previewPendingRef.current;
                            consentGenerationRef.current = approved
                              ? renderedPreview.generation
                              : null;
                            consentProfileRef.current = approved
                              ? "interactive-s"
                              : null;
                            setConsented(approved);
                          }}
                          ref={reviewConsentRef}
                          type="checkbox"
                        />
                        I approve Interactive S sending this exact preview, the
                        displayed goal, provider-safe observations, and bounded
                        run progress to Google Gemini for this segment of up to{" "}
                        {AGENT_RUN_OPERATIONAL_BUDGET.maxTurns} turns and{" "}
                        {AGENT_RUN_OPERATIONAL_BUDGET.maxMutations} edits.
                        Review is required after every edit.
                      </label>
                      <p
                        className="mt-1 text-[10px] leading-4 text-muted"
                        id="agent-run-provider-consent-detail"
                      >
                        Until a new exact preview is prepared, the goal is
                        edited, you Stop, or this run ends, later turns may send
                        the displayed goal, provider-safe observations, and
                        sanitized progress receipts. If you type mid-run
                        feedback on a proposal, your typed feedback text leaves
                        the device to Gemini within this consented segment and
                        consumes one turn. A fresh visual preview always
                        requires fresh consent. This does not grant edit,
                        region, treatment, or UI authority.
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-[10px] leading-4 text-muted">
                      {previewTransferState === "local-only"
                        ? "Local-only final review. These preview bytes were not sent to Google. Review the result and use Undo if you do not want to keep this local edit."
                        : "Companion dispatch began for this bounded turn. These preview bytes were sent or may have been sent to Google."}
                    </p>
                  )}
                </>
              ) : null}
              {renderedPreview ||
              rendererRecoveryRequired ||
              controllerRef.current ||
              runIdRef.current ? (
                <div className="mt-2">
                  <button
                    aria-describedby={
                      rendererRecoveryRequired
                        ? undefined
                        : "agent-run-run-detail"
                    }
                    className="focus-ring min-h-11 w-full rounded border border-accent-muted bg-accent-muted px-2 text-[12px] font-medium text-primary hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45"
                    data-agent-run-primary-action={
                      renderedPreview || rendererRecoveryRequired
                        ? "true"
                        : undefined
                    }
                    disabled={rendererRecoveryRequired ? !canPrepare : !canRun}
                    onClick={() => {
                      if (rendererRecoveryRequired) prepareFromButton();
                      else void run();
                    }}
                    type="button"
                  >
                    <span className="inline-flex items-center gap-1">
                      <Play aria-hidden="true" className="h-3.5 w-3.5" />
                      {primaryActionLabel}
                    </span>
                  </button>
                  {!rendererRecoveryRequired ? (
                    <p
                      className="mt-1 text-[10px] leading-4 text-muted"
                      id="agent-run-run-detail"
                    >
                      {pendingProposalReview
                        ? "Review the exact proposal above. Approve or revise it there before this Gemini turn can continue."
                        : "After preview-transfer consent, Agent Run presents each proposed mutation for explicit local approval. An approved reversible edit then pauses at Applied — Review Result."}
                    </p>
                  ) : null}
                  <div
                    className={
                      "mt-1 gap-1 " +
                      (controllerRef.current ? "grid grid-cols-2" : "flex")
                    }
                  >
                    {controllerRef.current ? (
                      <button
                        className="focus-ring min-h-11 rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                        disabled={pausePending || stopRequestedRef.current}
                        onClick={pause}
                        type="button"
                      >
                        <span className="inline-flex items-center gap-1">
                          <Pause aria-hidden="true" className="h-3.5 w-3.5" />
                          {pausePending ? "Pausing…" : "Pause"}
                        </span>
                      </button>
                    ) : null}
                    <button
                      aria-describedby={
                        !controllerRef.current &&
                        (runIdRef.current || renderedPreview)
                          ? "agent-run-clear-detail"
                          : undefined
                      }
                      className="focus-ring min-h-11 flex-1 rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                      disabled={
                        !controllerRef.current &&
                        !runIdRef.current &&
                        !renderedPreview
                      }
                      onClick={stopOrClear}
                      type="button"
                    >
                      <span className="inline-flex items-center gap-1">
                        <Square aria-hidden="true" className="h-3.5 w-3.5" />
                        {controllerRef.current
                          ? "Stop"
                          : "Clear Run & Receipts"}
                      </span>
                    </button>
                  </div>
                </div>
              ) : null}
              {!controllerRef.current &&
              (runIdRef.current || renderedPreview) ? (
                <p
                  className="mt-1 text-[10px] text-muted"
                  id="agent-run-clear-detail"
                >
                  Clear Run & Receipts keeps applied edits, which remain
                  undoable. Use Undo to revert an edit.
                </p>
              ) : null}
            </>
          ) : null}
          {showLocalRegionReview ? (
            <section
              className="mt-2 rounded border border-accent/30 bg-accent/10 p-2 text-[11px] leading-4"
              aria-labelledby="agent-run-local-review-title"
            >
              {spatialGoal ? (
                <p
                  aria-live="polite"
                  className="sr-only"
                  id="agent-run-local-region-review-announcement"
                  role="status"
                >
                  This goal requires Local Region Review; nothing was sent to
                  Gemini
                </p>
              ) : null}
              <h3
                className="font-medium text-primary"
                id="agent-run-local-review-title"
              >
                Continue in Local Region Review
              </h3>
              <p className="mt-1 text-secondary">
                Region processing stays local. This workflow starts with no
                mask, treatment, approval, or execution authority from Gemini.
              </p>
              {renderedSelectRectAdvisory ? (
                <p
                  className="mt-1 text-secondary"
                  data-testid="agent-select-rect-suggestion"
                >
                  Suggested review outline: x{" "}
                  {renderedSelectRectAdvisory.proposal.rect.x}, y{" "}
                  {renderedSelectRectAdvisory.proposal.rect.y}, width{" "}
                  {renderedSelectRectAdvisory.proposal.rect.width}, height{" "}
                  {renderedSelectRectAdvisory.proposal.rect.height}. Redraw or
                  explicitly accept it in Local Region Review before any
                  selection or treatment.
                </p>
              ) : null}
              {statusCode === "local-review-project-add-failed" ||
              statusCode === "local-review-handoff-failed" ? (
                <div
                  className="mt-2 rounded border border-danger/60 bg-danger/10 p-2 text-primary"
                  ref={localRegionRecoveryRef}
                  role="alert"
                  tabIndex={-1}
                >
                  {statusMessage(statusCode)} Review the selected project and
                  current document, then try capturing the snapshot again.
                </div>
              ) : null}
              {libraryProjects.length > 0 ? (
                <>
                  <label
                    className="mt-2 block text-secondary"
                    htmlFor="agent-run-local-review-project"
                  >
                    Capture the current editor state in a local project
                  </label>
                  <select
                    className="focus-ring mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary"
                    id="agent-run-local-review-project"
                    onChange={(event) =>
                      setHandoffProjectId(event.currentTarget.value)
                    }
                    value={handoffProjectId}
                  >
                    {libraryProjects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                  </select>
                  <p className="mt-2 text-[10px] text-muted">
                    {selectedProjectUsesCloudBackup
                      ? "Region processing stays local. Cloud backup is on for this project; after capture, backup will be attempted asynchronously."
                      : "Region processing stays local. Cloud backup is off for this project; this explicit snapshot stays on this device."}
                  </p>
                  <button
                    aria-describedby={
                      localReviewReason
                        ? "agent-run-local-review-reason"
                        : undefined
                    }
                    className="focus-ring mt-2 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                    disabled={handoffBusy || Boolean(localReviewReason)}
                    onClick={() =>
                      void addCurrentToProjectAndOpen(handoffProjectId)
                    }
                    type="button"
                  >
                    {handoffBusy
                      ? "Preparing Current Snapshot…"
                      : "Capture & Open Local Review"}
                  </button>
                  {localReviewReason ? (
                    <p
                      className="mt-1 text-[10px] leading-4 text-muted"
                      id="agent-run-local-review-reason"
                    >
                      {localReviewReason}
                    </p>
                  ) : null}
                </>
              ) : (
                <>
                  <button
                    aria-describedby={
                      localReviewReason
                        ? "agent-run-local-review-reason"
                        : undefined
                    }
                    className="focus-ring mt-2 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                    disabled={handoffBusy || Boolean(localReviewReason)}
                    onClick={() => void addCurrentToProjectAndOpen(null)}
                    type="button"
                  >
                    {handoffBusy
                      ? "Creating Local Review Project…"
                      : "Create Project, Capture Current Snapshot & Open Local Review"}
                  </button>
                  {localReviewReason ? (
                    <p
                      className="mt-1 text-[10px] leading-4 text-muted"
                      id="agent-run-local-review-reason"
                    >
                      {localReviewReason}
                    </p>
                  ) : null}
                  <p className="mt-1 text-[10px] text-muted">
                    Region processing stays local. This creates a new local-only
                    project and durable snapshot, then opens the human-only
                    region and treatment workflow.
                  </p>
                </>
              )}
            </section>
          ) : null}
          {!spatialGoal &&
          !(
            stage === "idle" &&
            (statusCode === "checking-companion" ||
              statusCode === "companion-incompatible" ||
              statusCode === "companion-unavailable" ||
              statusCode === "companion-ready")
          ) ? (
            <>
              <div
                {...(latestTimeline?.outcome === "failed"
                  ? { role: "alert" as const }
                  : { "aria-live": "polite", role: "status" as const })}
                className="mt-2 rounded border border-border bg-panel p-2 text-[11px] text-secondary"
                data-agent-run-stage={stage}
                data-agent-run-status-code={statusCode}
                data-agent-run-stream-stage={
                  streamStage && stage === "requesting" ? streamStage : undefined
                }
              >
                {streamStage && stage === "requesting"
                  ? STREAM_STAGE_COPY[streamStage]
                  : statusMessage(statusCode)}
              </div>
              {stage === "requesting" ? (
                <AgentSaysLiveStream subscribe={subscribeAgentSaysLive} />
              ) : null}
            </>
          ) : null}
          {runReceipt && hasRunReceipt ? (
            <section
              aria-label="Run receipt handoff"
              className="mt-2 rounded border border-border bg-panel p-2"
            >
              <p className="text-[11px] text-secondary">
                Local, bounded handoff: {runReceipt.journal.length} journal
                entries and {runReceipt.inspections.length} numeric
                inspections. It is not saved to Jobs.
              </p>
              <div className="mt-1 grid grid-cols-2 gap-1">
                <button
                  className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45"
                  disabled={receiptCopyBusy}
                  onClick={() => void copyRunReceipt()}
                  type="button"
                >
                  {receiptCopyBusy
                    ? "Copying Run Receipt…"
                    : "Copy Run Receipt"}
                </button>
                <button
                  className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover"
                  onClick={downloadRunReceipt}
                  type="button"
                >
                  Download Run Receipt
                </button>
              </div>
              {receiptFeedback ? (
                <p className="mt-1 text-[10px] text-muted" role="status">
                  {receiptFeedback}
                </p>
              ) : null}
            </section>
          ) : null}
          {fullRawJournal.length > 0 ? (
            <ol
              aria-label="Full bounded Agent Run journal"
              className="mt-2 space-y-1 border-t border-border pt-2 text-[10px] text-muted"
            >
              {fullRawJournal.map((entry, index) => (
                <li
                  className="rounded border border-border bg-panel px-2 py-1.5 text-secondary"
                  key={`${entry.turn}-${entry.kind}-${index}`}
                >
                  <span className="font-medium text-primary">
                    Turn {entry.turn} · {entry.kind} · {entry.tool}
                  </span>
                  <span className="mt-0.5 block">
                    {entry.outcome} · {entry.sideEffect} · revision{" "}
                    {entry.revisionBefore} → {entry.revisionAfter} ·{" "}
                    {entry.summaryCode}
                    {entry.errorCode ? ` · ${entry.errorCode}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          ) : null}
          {fullRawJournal.length > 0 &&
          telemetryLive &&
          telemetryLive.provider.requestCount > 0 ? (
            <p
              className="numeric mt-1 text-[10px] text-muted"
              data-testid="agent-run-provider-latency"
            >
              Provider requests {telemetryLive.provider.requestCount} · last{" "}
              {telemetryLive.provider.lastLatencyMs ?? 0} ms · max{" "}
              {telemetryLive.provider.maxLatencyMs} ms
            </p>
          ) : null}
          {timeline.length > 0 ? (
            <ol
              aria-label="Agent Run receipts"
              className="mt-2 space-y-1 border-t border-border pt-2 text-[10px] text-muted"
            >
              {timeline.map((entry, index) => (
                <li
                  className={
                    "rounded border px-2 py-1.5 " +
                    (entry.outcome === "failed"
                      ? "border-danger/60 bg-danger/10 text-primary"
                      : entry.outcome === "rejected"
                        ? "border-yellow-400/30 bg-yellow-400/10 text-yellow-100"
                        : "border-border bg-panel text-secondary")
                  }
                  key={index}
                >
                  <span className="font-medium text-primary">
                    {entry.turn ? "Turn " + entry.turn + " · " : ""}
                    {receiptHeading(entry)}
                  </span>
                  <span className="mt-0.5 block">
                    {entry.detail ?? statusMessage(entry.code)}
                  </span>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}
      {agentRunSettings}
      <details
        className="mt-2 overflow-hidden rounded border border-border bg-panel text-[11px] text-secondary"
        data-testid="agent-run-history"
      >
        <summary
          aria-label="Run History"
          className="focus-ring flex min-h-11 cursor-pointer items-center justify-between gap-2 px-2 py-1.5 hover:bg-hover"
        >
          <span className="min-w-0">
            <span className="block font-medium text-primary">Run History</span>
            <span className="block truncate text-[10px] text-muted">
              Recent run receipts · stored on this device only
            </span>
          </span>
        </summary>
        <div className="border-t border-border p-2">
          <AgentRunHistoryPanel
            now={now}
            onUseAsGoal={(goalText) => {
              // Drafting only: no run starts, no consent is granted, and a
              // live run's locked goal is never replaced from history.
              if (goalLocked) {
                setCheckpointStatus(
                  "Stop the active run before drafting a new goal from history.",
                );
                return;
              }
              updateGoal(goalText);
              window.requestAnimationFrame(() =>
                goalInputRef.current?.focus({ preventScroll: true }),
              );
            }}
            store={historyStore ?? defaultAgentRunHistoryStore()}
          />
        </div>
      </details>
    </section>
  );
}
