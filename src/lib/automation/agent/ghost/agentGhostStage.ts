/**
 * One-gesture, local-only rendering for a complete ghost plan.
 *
 * Admission happens before document isolation. Admitted proposals then pass
 * through the ordinary checked executors in one disposable branch, with a
 * fresh binding for every transient revision. Only one bounded composite is
 * retained, and exact document/history/generation restoration is proven
 * before any outcome resolves.
 */
import { executeAgentAddAdjustmentV1 } from '@/lib/automation/agent/layer/agentAdjustmentExecution';
import { executeAgentManageEffectV1 } from '@/lib/automation/agent/layer/agentEffectExecution';
import { executeAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/layer/agentLayerExecution';
import { AGENT_PLAN_MAX_STEPS_V1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AutomationCanvasActions } from '@/lib/automation/agent/canvasPort';
import type { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type {
  AgentGhostPlanIdentityV1,
  AgentGhostStageProposalV1,
} from './agentGhostPlan';
import {
  AGENT_SPECULATIVE_RENDER_BUDGET_MS_V1,
  AGENT_SPECULATIVE_RENDER_MAX_SOURCE_MEGAPIXELS_V1,
  agentSpeculativeRenderSettleTooSlowV1,
  agentSpeculativeRenderSourceTooLargeV1,
} from './agentSpeculativeRenderLimits';

// Preserve the Ghost-facing name without evaluating the coordinator's binding
// while this chunk initializes. The protocol remains its only owner; Ghost
// reads the imported binding from its runtime guards below.
export { AGENT_PLAN_MAX_STEPS_V1 as AGENT_GHOST_MAX_STEPS_V1 };
/**
 * The two device limits now live in `agentSpeculativeRenderLimits.ts` so the
 * Canvas Reply strength handle can share the exact numbers without inheriting
 * this module's session fuse. These aliases keep every AX29 caller and its
 * pinned test source-compatible; the values are unchanged.
 */
export const AGENT_GHOST_MAX_SOURCE_MEGAPIXELS_V1 = AGENT_SPECULATIVE_RENDER_MAX_SOURCE_MEGAPIXELS_V1;
export const AGENT_GHOST_RENDER_BUDGET_MS_V1 = AGENT_SPECULATIVE_RENDER_BUDGET_MS_V1;

export type AgentGhostPreviewRequestV1 =
  | Readonly<{
      family: 'manage-effect';
      documentBinding: unknown;
      layerBinding?: unknown;
      proposal: unknown;
    }>
  | Readonly<{
      family: 'add-adjustment';
      documentBinding: unknown;
      layerBinding?: unknown;
      proposal: unknown;
    }>
  | Readonly<{
      family: 'set-layer-properties';
      layerBinding: unknown;
      proposal: unknown;
    }>;

export interface AgentGhostCaptureLimitsV1 {
  readonly maxBytes: number;
  readonly maxEdge: number;
  readonly minEdge: number;
}

export interface AgentGhostStageRuntimeV1 {
  readonly actions: Pick<
    AutomationCanvasActions,
    'snapshotComposite' | 'withRevertedDocumentState'
  >;
  readonly readGeneration: () => number;
  readonly gate?: AutomationExecutionGate;
}

export interface AgentGhostStageOptionsV1 {
  readonly captureLimits: AgentGhostCaptureLimitsV1;
  readonly handoff: AgentGhostPlanIdentityV1;
  readonly mapProposal: (
    step: AgentGhostStageProposalV1,
    document: Document,
  ) => AgentGhostPreviewRequestV1 | null;
  readonly now?: () => number;
  readonly signal?: AbortSignal;
}

export interface AgentGhostPreviewImageV1 {
  readonly bytes: Uint8Array;
  readonly byteLength: number;
  readonly height: number;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly width: number;
}

type AgentGhostExecutionDetailV1 = Exclude<
  | Awaited<ReturnType<typeof executeAgentManageEffectV1>>['code']
  | Awaited<ReturnType<typeof executeAgentAddAdjustmentV1>>['code']
  | Awaited<ReturnType<typeof executeAgentSetLayerPropertiesV1>>['code'],
  'committed' | 'cancelled'
>;

export type AgentGhostStageOutcomeV1 =
  | Readonly<{
      code: 'previewed';
      committed: false;
      documentId: string;
      handoff: AgentGhostPreviewHandoffKeyV1;
      isolationDurationMs: number;
      preview: AgentGhostPreviewImageV1;
      renderDurationMs: number;
      sourceGeneration: number;
      sourceRevision: number;
    }>
  | Readonly<{ code: 'plan-empty' }>
  | Readonly<{ code: 'plan-too-long' }>
  | Readonly<{ code: 'source-too-large' }>
  | Readonly<{ code: 'slow-device' }>
  | Readonly<{
      code: 'plan-not-fully-previewable';
      stepIndex: number;
      tool: AgentGhostStageProposalV1['proposal']['tool'];
    }>
  | Readonly<{
      code: 'step-not-applicable';
      detail: AgentGhostExecutionDetailV1;
      stepIndex: number;
    }>
  | Readonly<{
      code:
        | 'branch-unavailable'
        | 'cancelled'
        | 'capture-unavailable'
        | 'document-changed'
        | 'document-missing'
        | 'restore-mismatch'
        | 'witness-unavailable';
    }>;

export interface AgentGhostPreviewHandoffKeyV1
  extends AgentGhostPlanIdentityV1 {
  readonly documentId: string;
  readonly generation: number;
  readonly revision: number;
}

export interface AgentGhostPreviewHandoffV1 {
  readonly key: AgentGhostPreviewHandoffKeyV1;
  readonly preview: AgentGhostPreviewImageV1;
}

let lastRenderDurationMs = 0;
let handoff: AgentGhostPreviewHandoffV1 | null = null;

const frozen = <T extends object>(value: T): Readonly<T> =>
  Object.freeze(value);

function clonePreview(
  preview: AgentGhostPreviewImageV1,
): AgentGhostPreviewImageV1 {
  const bytes = preview.bytes.slice();
  return frozen({ ...preview, bytes, byteLength: bytes.byteLength });
}

function sameHandoffKey(
  left: AgentGhostPreviewHandoffKeyV1,
  right: AgentGhostPreviewHandoffKeyV1,
): boolean {
  return (
    left.actionDigest === right.actionDigest &&
    left.documentId === right.documentId &&
    left.generation === right.generation &&
    left.goalDigest === right.goalDigest &&
    left.plannerVersion === right.plannerVersion &&
    left.revision === right.revision &&
    left.stagingDigest === right.stagingDigest &&
    left.syntheticRunId === right.syntheticRunId
  );
}

/** Keeps only the latest process-local preview; it grants no mutation authority. */
export function storeAgentGhostPreviewHandoffV1(
  key: AgentGhostPreviewHandoffKeyV1,
  preview: AgentGhostPreviewImageV1,
): void {
  handoff = frozen({ key: frozen({ ...key }), preview: clonePreview(preview) });
}

/** Returns a defensive copy only for a byte-equal compound identity. */
export function readAgentGhostPreviewHandoffV1(
  key: AgentGhostPreviewHandoffKeyV1,
): AgentGhostPreviewHandoffV1 | null {
  if (!handoff || !sameHandoffKey(handoff.key, key)) return null;
  return frozen({ key: handoff.key, preview: clonePreview(handoff.preview) });
}

export const readAgentGhostStageHandoffV1 = readAgentGhostPreviewHandoffV1;

/** Clears only process-local ghost state; production never persists it. */
export function resetAgentGhostStageSessionV1(): void {
  lastRenderDurationMs = 0;
  handoff = null;
}

/** Records the last measured branch cost; passing zero clears the session fuse. */
export function recordAgentGhostRenderDurationV1(durationMs: number): void {
  lastRenderDurationMs =
    Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : Infinity;
}

export function inspectAgentGhostStageDeviceV1(): Readonly<{
  lastDurationMs: number;
  slow: boolean;
}> {
  return frozen({
    lastDurationMs: lastRenderDurationMs,
    slow: agentSpeculativeRenderSettleTooSlowV1(lastRenderDurationMs),
  });
}

export function agentGhostRenderOfferV1(
  document: Pick<Document, 'height' | 'width'> | null,
): 'available' | 'document-missing' | 'source-too-large' | 'slow-device' {
  if (!document) return 'document-missing';
  if (agentSpeculativeRenderSourceTooLargeV1(document)) return 'source-too-large';
  return agentSpeculativeRenderSettleTooSlowV1(lastRenderDurationMs)
    ? 'slow-device'
    : 'available';
}

export type AgentGhostStageOfferV1 =
  | Readonly<{ code: 'available' }>
  | Readonly<{ code: 'document-missing' | 'plan-empty' }>
  | Readonly<{ code: 'plan-too-long'; maxSteps: number }>
  | Readonly<{ code: 'source-too-large'; maxMegapixels: number }>
  | Readonly<{ code: 'slow-device'; copy: string }>;

export function inspectAgentGhostStageOfferV1(
  document: Pick<Document, 'height' | 'width'> | null,
  steps: readonly AgentGhostStageProposalV1[],
): AgentGhostStageOfferV1 {
  if (steps.length === 0) return frozen({ code: 'plan-empty' as const });
  if (steps.length > AGENT_PLAN_MAX_STEPS_V1)
    return frozen({
      code: 'plan-too-long' as const,
      maxSteps: AGENT_PLAN_MAX_STEPS_V1,
    });
  const offer = agentGhostRenderOfferV1(document);
  if (offer === 'source-too-large')
    return frozen({
      code: 'source-too-large' as const,
      maxMegapixels: AGENT_GHOST_MAX_SOURCE_MEGAPIXELS_V1,
    });
  if (offer === 'slow-device')
    return frozen({
      code: 'slow-device' as const,
      copy:
        'Ghost preview is off on this device — the last one took too long.',
    });
  return frozen({ code: offer });
}

function safeGeneration(runtime: AgentGhostStageRuntimeV1): number | null {
  try {
    const generation = runtime.readGeneration();
    return Number.isSafeInteger(generation) && generation >= 0
      ? generation
      : null;
  } catch {
    return null;
  }
}

function validLimits(limits: AgentGhostCaptureLimitsV1): boolean {
  return (
    Number.isSafeInteger(limits.maxBytes) &&
    limits.maxBytes > 0 &&
    Number.isSafeInteger(limits.maxEdge) &&
    limits.maxEdge > 0 &&
    Number.isSafeInteger(limits.minEdge) &&
    limits.minEdge > 0 &&
    limits.minEdge <= limits.maxEdge
  );
}

function imageMimeType(
  value: string,
): AgentGhostPreviewImageV1['mimeType'] | null {
  return value === 'image/jpeg' || value === 'image/png' || value === 'image/webp'
    ? value
    : null;
}

function mapProposalSafely(
  options: AgentGhostStageOptionsV1,
  step: AgentGhostStageProposalV1,
  document: Document,
): AgentGhostPreviewRequestV1 | null {
  try {
    return options.mapProposal(step, document);
  } catch {
    return null;
  }
}

async function executeStep(
  request: AgentGhostPreviewRequestV1,
  expectedDocument: Document,
  runtime: AgentGhostStageRuntimeV1,
  signal: AbortSignal,
) {
  const options = {
    expectedDocument,
    signal,
    assertActive: () => !signal.aborted,
    ...(runtime.gate ? { gate: runtime.gate } : {}),
  };
  switch (request.family) {
    case 'manage-effect':
      return executeAgentManageEffectV1(
        request.documentBinding,
        request.layerBinding,
        request.proposal,
        options,
      );
    case 'add-adjustment':
      return executeAgentAddAdjustmentV1(
        request.documentBinding,
        request.layerBinding,
        request.proposal,
        options,
      );
    case 'set-layer-properties':
      return executeAgentSetLayerPropertiesV1(
        request.layerBinding,
        request.proposal,
        options,
      );
  }
}

/**
 * Stages every admitted mutation in one disposable branch and captures the
 * finished composite. Cancellation remains cooperative until exact restoration
 * has been checked.
 */
export async function stageAgentGhostPlanV1(
  runtime: AgentGhostStageRuntimeV1,
  steps: readonly AgentGhostStageProposalV1[],
  options: AgentGhostStageOptionsV1,
): Promise<AgentGhostStageOutcomeV1> {
  if (steps.length === 0) return frozen({ code: 'plan-empty' as const });
  if (steps.length > AGENT_PLAN_MAX_STEPS_V1)
    return frozen({ code: 'plan-too-long' as const });
  if (!validLimits(options.captureLimits))
    return frozen({ code: 'capture-unavailable' as const });

  const stateBefore = useEditorStore.getState();
  const source = stateBefore.document;
  if (!source) return frozen({ code: 'document-missing' as const });
  const offer = agentGhostRenderOfferV1(source);
  if (offer !== 'available') return frozen({ code: offer });
  const generation = safeGeneration(runtime);
  if (generation === null)
    return frozen({ code: 'witness-unavailable' as const });
  const historyBefore = stateBefore.history;

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (!step) return frozen({ code: 'capture-unavailable' as const });
    if (!mapProposalSafely(options, step, source))
      return frozen({
        code: 'plan-not-fully-previewable' as const,
        stepIndex: index,
        tool: step.proposal.tool,
      });
  }
  if (
    useEditorStore.getState().document !== source ||
    useEditorStore.getState().history !== historyBefore ||
    safeGeneration(runtime) !== generation
  )
    return frozen({ code: 'document-changed' as const });
  if (options.signal?.aborted)
    return frozen({ code: 'cancelled' as const });
  const branch = runtime.actions.withRevertedDocumentState;
  if (!branch) return frozen({ code: 'branch-unavailable' as const });

  const signal = options.signal ?? new AbortController().signal;
  const now = options.now ?? (() => performance.now());
  const startedAt = now();
  let isolationStartedAt = startedAt;
  let isolationEndedAt = startedAt;
  let outcome: AgentGhostStageOutcomeV1 | null = null;
  let branchError = false;

  try {
    isolationStartedAt = now();
    await branch(async () => {
      let current = source;
      for (let index = 0; index < steps.length; index += 1) {
        const step = steps[index];
        if (!step) {
          outcome = frozen({ code: 'capture-unavailable' as const });
          return;
        }
        if (signal.aborted) {
          outcome = frozen({ code: 'cancelled' as const });
          return;
        }
        const request = mapProposalSafely(options, step, current);
        if (!request) {
          outcome = frozen({
            code: 'plan-not-fully-previewable' as const,
            stepIndex: index,
            tool: step.proposal.tool,
          });
          return;
        }
        const execution = await executeStep(request, current, runtime, signal);
        if (execution.code !== 'committed') {
          outcome =
            execution.code === 'cancelled'
              ? frozen({ code: 'cancelled' as const })
              : frozen({
                  code: 'step-not-applicable' as const,
                  detail: execution.code,
                  stepIndex: index,
                });
          return;
        }
        const next = useEditorStore.getState().document;
        if (!next || next === current) {
          outcome = frozen({ code: 'capture-unavailable' as const });
          return;
        }
        current = next;
      }
      if (signal.aborted) {
        outcome = frozen({ code: 'cancelled' as const });
        return;
      }
      const snapshot = await runtime.actions.snapshotComposite({
        expectedDocument: current,
        expectedRevision: current.revision,
        includeDataUrl: false,
        maxBytes: options.captureLimits.maxBytes,
        maxEdge: options.captureLimits.maxEdge,
        minEdge: options.captureLimits.minEdge,
        scope: 'document',
      });
      const mimeType = snapshot ? imageMimeType(snapshot.blob.type) : null;
      if (
        !snapshot ||
        !mimeType ||
        snapshot.blob.size < 1 ||
        snapshot.blob.size > options.captureLimits.maxBytes
      ) {
        outcome = frozen({ code: 'capture-unavailable' as const });
        return;
      }
      const bytes = new Uint8Array(await snapshot.blob.arrayBuffer());
      if (
        bytes.byteLength < 1 ||
        bytes.byteLength > options.captureLimits.maxBytes ||
        !Number.isSafeInteger(snapshot.width) ||
        !Number.isSafeInteger(snapshot.height) ||
        snapshot.width < 1 ||
        snapshot.height < 1 ||
        snapshot.width > options.captureLimits.maxEdge ||
        snapshot.height > options.captureLimits.maxEdge
      ) {
        outcome = frozen({ code: 'capture-unavailable' as const });
        return;
      }
      const handoffKey = frozen({
        ...options.handoff,
        documentId: source.id,
        generation,
        revision: source.revision,
      });
      outcome = frozen({
        code: 'previewed' as const,
        committed: false as const,
        documentId: source.id,
        handoff: handoffKey,
        isolationDurationMs: 0,
        preview: frozen({
          bytes,
          byteLength: bytes.byteLength,
          height: snapshot.height,
          mimeType,
          width: snapshot.width,
        }),
        renderDurationMs: 0,
        sourceGeneration: generation,
        sourceRevision: source.revision,
      });
    });
    isolationEndedAt = now();
  } catch {
    isolationEndedAt = now();
    branchError = true;
  }

  const restored = (() => {
    try {
      const state = useEditorStore.getState();
      return (
        state.document === source &&
        state.history === historyBefore &&
        safeGeneration(runtime) === generation
      );
    } catch {
      return false;
    }
  })();
  if (!restored) return frozen({ code: 'restore-mismatch' as const });
  const renderDurationMs = Math.max(0, now() - startedAt);
  recordAgentGhostRenderDurationV1(renderDurationMs);
  if (signal.aborted) return frozen({ code: 'cancelled' as const });
  if (branchError) return frozen({ code: 'capture-unavailable' as const });
  const completed = outcome as AgentGhostStageOutcomeV1 | null;
  if (completed?.code !== 'previewed')
    return completed ?? frozen({ code: 'capture-unavailable' as const });
  storeAgentGhostPreviewHandoffV1(completed.handoff, completed.preview);
  return frozen({
    ...completed,
    isolationDurationMs: Math.max(0, isolationEndedAt - isolationStartedAt),
    renderDurationMs,
  });
}
