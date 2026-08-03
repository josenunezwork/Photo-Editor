/**
 * Preview-before-apply for validated agent proposals.
 *
 * Renders one bounded, uncommitted capture of what applying a proposal WOULD
 * look like, generalizing the transient-preview discipline of
 * `parameterCandidateCoordinator`: the proposal is applied only inside a
 * disposable Canvas-owned document/history branch (`withRevertedDocumentState`)
 * whose transient revision never survives the branch. No document revision is
 * published, no history entry remains, and no checkpoint or witness is minted —
 * the executor receipt produced inside the branch is deliberately discarded and
 * `onExactPublication` observers are never wired up.
 *
 * A preview grants no authority and is impossible to confuse with execution:
 * the closed non-destructive families only (effect params, adjustment params,
 * layer opacity/blend mode) are previewable; destructive families (raster ops,
 * flips), selection, spatial, and export proposals are rejected with a closed
 * reason code before any branch or gate work. The success outcome carries the
 * literal `committed: false` and never a receipt, revision-after, or any
 * mutation-authority unit.
 */
import { useEditorStore } from "@/state/editorStore";
import {
  executeAgentAddAdjustmentV1,
  type AgentAdjustmentExecutionCode,
  type AgentAdjustmentExecutionResultV1,
} from "@/lib/automation/agent/agentAdjustmentExecution";
import { parseAgentAddAdjustmentV1 } from "@/lib/automation/agent/agentAdjustment";
import {
  executeAgentManageEffectV1,
  type AgentEffectExecutionCodeV1,
  type AgentEffectExecutionResultV1,
} from "@/lib/automation/agent/agentEffectExecution";
import { parseAgentManageEffectV1 } from "@/lib/automation/agent/agentEffect";
import {
  executeAgentSetLayerPropertiesV1,
  type AgentLayerExecutionCode,
  type AgentLayerExecutionResultV1,
} from "@/lib/automation/agent/agentLayerExecution";
import { parseAgentSetLayerPropertiesV1 } from "@/lib/automation/agent/agentDocumentGraph";
import type { AutomationCanvasActions } from "@/lib/automation/agent/canvasPort";
import type { AutomationExecutionGate } from "@/lib/automation/recipe/executionGate";
import type { Document } from "@/model/Document";

/** One preview capture may not exceed this encoded byte budget. */
export const PROPOSAL_PREVIEW_MAX_BYTES = 350_000;
export const PROPOSAL_PREVIEW_MAX_EDGE = 512;
export const PROPOSAL_PREVIEW_MIN_EDGE = 64;

/** The closed non-destructive proposal families a preview may render. */
export const PROPOSAL_PREVIEWABLE_FAMILIES = [
  "manage-effect",
  "add-adjustment",
  "set-layer-properties",
] as const;
export type ProposalPreviewableFamilyV1 = typeof PROPOSAL_PREVIEWABLE_FAMILIES[number];

/**
 * Closed list of families a preview must refuse: destructive raster work
 * (including flips), spatial/selection scope changes, and export authority.
 */
export const PROPOSAL_PREVIEW_REJECTED_FAMILIES = [
  "raster-transform",
  "photo-action",
  "local-tool",
  "layer-transform",
  "canvas-resize",
  "place-document",
  "selection",
  "spatial-region",
  "export",
] as const;
export type ProposalPreviewRejectedFamilyV1 = typeof PROPOSAL_PREVIEW_REJECTED_FAMILIES[number];

export type AgentProposalPreviewRequestV1 =
  | Readonly<{ family: "manage-effect"; documentBinding: unknown; layerBinding?: unknown; proposal: unknown }>
  | Readonly<{ family: "add-adjustment"; documentBinding: unknown; layerBinding?: unknown; proposal: unknown }>
  | Readonly<{ family: "set-layer-properties"; layerBinding: unknown; proposal: unknown }>
  | Readonly<{ family: ProposalPreviewRejectedFamilyV1 }>;

export interface ProposalPreviewImageV1 {
  readonly bytes: Uint8Array;
  readonly byteLength: number;
  readonly height: number;
  readonly mimeType: "image/jpeg" | "image/png" | "image/webp";
  readonly width: number;
}

/** Closed executor rejection detail; never `committed` and never `cancelled`. */
export type ProposalPreviewExecutionDetailV1 = Exclude<
  AgentEffectExecutionCodeV1 | AgentAdjustmentExecutionCode | AgentLayerExecutionCode,
  "committed" | "cancelled"
>;

export type ProposalPreviewOutcomeV1 =
  | Readonly<{
      code: "previewed";
      /** A preview is never an execution: this is a literal, load-bearing `false`. */
      committed: false;
      family: ProposalPreviewableFamilyV1;
      preview: ProposalPreviewImageV1;
      /** The revision the preview was rendered against (the still-current one). */
      sourceRevision: number;
    }>
  | Readonly<{ code: "family-not-previewable"; family: ProposalPreviewRejectedFamilyV1 }>
  | Readonly<{ code: "unknown-family" }>
  | Readonly<{ code: "invalid-proposal" }>
  | Readonly<{ code: "document-missing" }>
  | Readonly<{ code: "branch-unavailable" }>
  | Readonly<{ code: "witness-unavailable" }>
  | Readonly<{ code: "proposal-not-applicable"; detail: ProposalPreviewExecutionDetailV1 }>
  | Readonly<{ code: "capture-unavailable" }>
  | Readonly<{ code: "restore-mismatch" }>
  | Readonly<{ code: "cancelled" }>;

export interface ProposalPreviewCoordinatorRuntime {
  readonly actions: Pick<AutomationCanvasActions, "snapshotComposite" | "withRevertedDocumentState">;
  /** A monotonically-changing host/session generation; document revision alone is not an ABA fence. */
  readonly readGeneration: () => number;
  /**
   * Execution gate handed to the family executor for its one transient branch
   * commit. Defaults to the shared browser gate inside the executors.
   */
  readonly gate?: AutomationExecutionGate;
}

export interface ProposalPreviewRequestOptions {
  readonly signal?: AbortSignal;
}

export interface ProposalPreviewCoordinator {
  /** Queued FIFO; at most one preview branch is ever live at a time. */
  readonly requestPreview: (
    request: AgentProposalPreviewRequestV1,
    options?: ProposalPreviewRequestOptions,
  ) => Promise<ProposalPreviewOutcomeV1>;
  readonly isBusy: () => boolean;
  readonly pendingCount: () => number;
  /** Teardown-safe: cancels the live preview cooperatively and drains the queue. */
  readonly dispose: () => void;
}

const PREVIEWABLE = new Set<string>(PROPOSAL_PREVIEWABLE_FAMILIES);
const REJECTED = new Set<string>(PROPOSAL_PREVIEW_REJECTED_FAMILIES);

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

const CANCELLED: ProposalPreviewOutcomeV1 = frozen({ code: "cancelled" as const });

function imageMimeType(value: string): "image/jpeg" | "image/png" | "image/webp" | null {
  return value === "image/jpeg" || value === "image/png" || value === "image/webp" ? value : null;
}

function requestFamily(request: unknown): string | null {
  try {
    if (!request || typeof request !== "object" || Array.isArray(request)) return null;
    const descriptor = Object.getOwnPropertyDescriptor(request, "family");
    return descriptor && "value" in descriptor && typeof descriptor.value === "string" ? descriptor.value : null;
  } catch {
    return null;
  }
}

type PreviewableRequest = Extract<AgentProposalPreviewRequestV1, { family: ProposalPreviewableFamilyV1 }>;

function proposalIsValid(request: PreviewableRequest): boolean {
  switch (request.family) {
    case "manage-effect":
      return parseAgentManageEffectV1(request.proposal) !== null;
    case "add-adjustment":
      return parseAgentAddAdjustmentV1(request.proposal) !== null;
    case "set-layer-properties":
      return parseAgentSetLayerPropertiesV1(request.proposal) !== null;
  }
}

type TransientExecutionResult =
  | AgentEffectExecutionResultV1
  | AgentAdjustmentExecutionResultV1
  | AgentLayerExecutionResultV1;

/**
 * Applies the proposal to the disposable branch through the existing checked
 * family executor. The branch revision it publishes never survives the
 * enclosing `withRevertedDocumentState`, and its receipt is discarded here so
 * a preview can never smuggle out execution evidence.
 */
function executeProposalOnBranch(
  request: PreviewableRequest,
  expectedDocument: Document,
  runtime: ProposalPreviewCoordinatorRuntime,
  signal: AbortSignal,
): Promise<TransientExecutionResult> {
  const options = {
    expectedDocument,
    signal,
    assertActive: () => !signal.aborted,
    ...(runtime.gate ? { gate: runtime.gate } : {}),
  };
  switch (request.family) {
    case "manage-effect":
      return executeAgentManageEffectV1(request.documentBinding, request.layerBinding, request.proposal, options);
    case "add-adjustment":
      return executeAgentAddAdjustmentV1(request.documentBinding, request.layerBinding, request.proposal, options);
    case "set-layer-properties":
      return executeAgentSetLayerPropertiesV1(request.layerBinding, request.proposal, options);
  }
}

function abortLikeError(error: unknown): boolean {
  try {
    return error instanceof Error && error.name === "AbortError";
  } catch {
    return false;
  }
}

function safeGeneration(runtime: ProposalPreviewCoordinatorRuntime): number | null {
  try {
    const generation = runtime.readGeneration();
    return Number.isSafeInteger(generation) && generation >= 0 ? generation : null;
  } catch {
    return null;
  }
}

async function renderProposalPreviewOnce(
  runtime: ProposalPreviewCoordinatorRuntime,
  request: AgentProposalPreviewRequestV1,
  signal: AbortSignal,
): Promise<ProposalPreviewOutcomeV1> {
  const family = requestFamily(request);
  if (family === null || (!PREVIEWABLE.has(family) && !REJECTED.has(family))) return frozen({ code: "unknown-family" as const });
  if (REJECTED.has(family)) {
    return frozen({ code: "family-not-previewable" as const, family: family as ProposalPreviewRejectedFamilyV1 });
  }
  const previewable = request as PreviewableRequest;
  if (!proposalIsValid(previewable)) return frozen({ code: "invalid-proposal" as const });
  if (signal.aborted) return CANCELLED;

  const withRevertedDocumentState = runtime.actions.withRevertedDocumentState;
  if (!withRevertedDocumentState) return frozen({ code: "branch-unavailable" as const });
  const sourceGeneration = safeGeneration(runtime);
  if (sourceGeneration === null) return frozen({ code: "witness-unavailable" as const });
  const source = useEditorStore.getState().document;
  if (!source) return frozen({ code: "document-missing" as const });
  const historyBefore = useEditorStore.getState().history;

  let outcome: ProposalPreviewOutcomeV1 | null = null;
  let branchError: unknown = null;
  let branchFailed = false;
  try {
    await withRevertedDocumentState(async () => {
      if (signal.aborted) {
        outcome = CANCELLED;
        return;
      }
      const execution = await executeProposalOnBranch(previewable, source, runtime, signal);
      if (signal.aborted) {
        outcome = CANCELLED;
        return;
      }
      if (execution.code !== "committed") {
        outcome = execution.code === "cancelled"
          ? CANCELLED
          : frozen({ code: "proposal-not-applicable" as const, detail: execution.code });
        return;
      }
      const previewDocument = useEditorStore.getState().document;
      if (!previewDocument || previewDocument === source) {
        outcome = frozen({ code: "capture-unavailable" as const });
        return;
      }
      const snapshot = await runtime.actions.snapshotComposite({
        expectedDocument: previewDocument,
        expectedRevision: previewDocument.revision,
        includeDataUrl: false,
        maxBytes: PROPOSAL_PREVIEW_MAX_BYTES,
        maxEdge: PROPOSAL_PREVIEW_MAX_EDGE,
        minEdge: PROPOSAL_PREVIEW_MIN_EDGE,
        scope: "document",
      });
      const mimeType = snapshot ? imageMimeType(snapshot.blob.type) : null;
      if (!snapshot || !mimeType || snapshot.blob.size === 0 || snapshot.blob.size > PROPOSAL_PREVIEW_MAX_BYTES) {
        outcome = frozen({ code: "capture-unavailable" as const });
        return;
      }
      const bytes = new Uint8Array(await snapshot.blob.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > PROPOSAL_PREVIEW_MAX_BYTES
        || !Number.isSafeInteger(snapshot.width) || !Number.isSafeInteger(snapshot.height)
        || snapshot.width < 1 || snapshot.height < 1
        || snapshot.width > PROPOSAL_PREVIEW_MAX_EDGE || snapshot.height > PROPOSAL_PREVIEW_MAX_EDGE) {
        outcome = frozen({ code: "capture-unavailable" as const });
        return;
      }
      outcome = frozen({
        code: "previewed" as const,
        committed: false as const,
        family: previewable.family,
        preview: frozen({
          bytes,
          byteLength: bytes.byteLength,
          height: snapshot.height,
          mimeType,
          width: snapshot.width,
        }),
        sourceRevision: source.revision,
      });
    });
  } catch (error) {
    branchFailed = true;
    branchError = error;
  }

  // The branch has ended; before anything else, prove the exact prior state
  // (document object, history object, host generation) was restored.
  let restored = false;
  try {
    const state = useEditorStore.getState();
    restored = state.document === source && state.history === historyBefore && safeGeneration(runtime) === sourceGeneration;
  } catch {
    restored = false;
  }
  if (!restored) return frozen({ code: "restore-mismatch" as const });
  if (signal.aborted) return CANCELLED;
  if (branchFailed) return abortLikeError(branchError) ? CANCELLED : frozen({ code: "capture-unavailable" as const });
  return outcome ?? frozen({ code: "capture-unavailable" as const });
}

/**
 * Creates the queued preview coordinator. Requests run strictly FIFO — one
 * disposable branch at a time — and `dispose` cancels cooperatively: the live
 * branch still restores before its (now `cancelled`) outcome resolves, so a
 * component unmount mid-preview can never strand a transient document state.
 */
export function createProposalPreviewCoordinator(
  runtime: ProposalPreviewCoordinatorRuntime,
): ProposalPreviewCoordinator {
  let tail: Promise<unknown> = Promise.resolve();
  let activeCount = 0;
  let queuedCount = 0;
  let disposed = false;
  const disposeController = new AbortController();

  const requestPreview = (
    request: AgentProposalPreviewRequestV1,
    options: ProposalPreviewRequestOptions = {},
  ): Promise<ProposalPreviewOutcomeV1> => {
    if (disposed) return Promise.resolve(CANCELLED);
    queuedCount += 1;
    const run = tail.then(async () => {
      queuedCount -= 1;
      activeCount += 1;
      const controller = new AbortController();
      const abort = () => controller.abort();
      disposeController.signal.addEventListener("abort", abort, { once: true });
      options.signal?.addEventListener("abort", abort, { once: true });
      if (disposed || disposeController.signal.aborted || options.signal?.aborted) controller.abort();
      try {
        if (controller.signal.aborted) return CANCELLED;
        return await renderProposalPreviewOnce(runtime, request, controller.signal);
      } finally {
        activeCount -= 1;
        disposeController.signal.removeEventListener("abort", abort);
        options.signal?.removeEventListener("abort", abort);
      }
    });
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  return Object.freeze({
    requestPreview,
    isBusy: () => activeCount > 0,
    pendingCount: () => queuedCount,
    dispose: () => {
      disposed = true;
      disposeController.abort();
    },
  });
}
