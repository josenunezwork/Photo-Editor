import { createAdjustmentNode, getOpDefinition } from '@/engine/ops/registry';
import type { Document } from '@/model/Document';
import { createId, findLayerById, type Layer } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import type { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import {
  agentAdjustmentParamsForNodeV1,
  type AgentAddAdjustmentV1,
} from '@/lib/automation/agent/agentAdjustment';
import { resolveAgentLayerHandleV1, type AgentLayerBindingV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { executeExactAgentDocumentCommand } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import {
  captureAgentMutationCheckpoint,
  type AgentMutationCheckpoint,
} from '@/lib/automation/agent/run/agentMutationCheckpoint';
import {
  agentDuplicableActiveRasterV1,
  agentLayerDuplicateAfterDocumentV1,
  agentLayerDuplicateNameV1,
  executeAgentLayerDuplicateV1,
} from '@/lib/automation/agent/layer/agentLayerDuplicateExecution';
import {
  executeAgentReviewedSelectionMaskV1,
  reviewedMaskUploadDataV1,
} from '@/lib/automation/agent/layer/agentReviewedSelectionMaskExecution';
import {
  agentReviewedRegionLocalRouteV1,
  type AgentReviewedRegionRouteV1,
  type AgentRunSourceV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';
import {
  captureReviewedSelectionAlpha8V1,
  type ReviewedSelectionCaptureV1,
  type SelectionScopedAdjustmentPlanV1,
} from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import type { TransientLayerResourceRequestV1 } from '@/lib/shell/transientResourcePlane';
import type { AgentToolNameV1 } from '@/lib/automation/agent/agentToolSurface';
import {
  consumeReviewedRegionAdjustmentCapabilityV1,
  mintSuccessorReviewedRegionCapabilityV1,
  revokeReviewedRegionAdjustmentCapabilityV1,
  REVIEWED_REGION_STAGES_V1,
  type ReviewedRegionCapabilityV1,
  type ReviewedRegionStageV1,
} from '@/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability';

/**
 * CR7 Cut 1 — the three-stage coordinator.
 *
 * Duplicate → mask-from-reviewed-selection → adjustment, as three ordinary
 * native commands. Each is one History entry, one revision, one commit witness
 * and **its own** mutation checkpoint whose revert range covers that stage
 * alone.
 *
 * The per-stage checkpoint is the part that could not be borrowed. The exact
 * store command mints a commit witness and imports no checkpoint module at
 * all, and the ordinary local-tool path captures exactly one checkpoint per
 * execution, keyed to one action digest and one expected command — so
 * dispatching this composite through it would yield one checkpoint spanning
 * three commands, or fail its `undoStack[last] !== expectedCommand` guard
 * outright. This coordinator therefore captures its own, once per stage, each
 * against the document its predecessor published. Reverting stage 2 removes
 * the mask and leaves the duplicate; reverting stage 1 removes the duplicate.
 *
 * There is no compound command, no history discount, and no transactional
 * rollback fiction: a stage that fails leaves its predecessors standing as
 * truthful, individually undoable History entries and says exactly how many
 * completed.
 */

export type SelectionScopedAdjustmentFailureV1 =
  | 'capability-refused'
  | 'duplicate-failed'
  | 'mask-failed'
  | 'adjustment-failed'
  | 'checkpoint-failed'
  | 'successor-refused'
  | 'selection-unreadable'
  | 'cancelled';

export interface SelectionScopedAdjustmentResultV1 {
  readonly code: 'committed' | 'refused' | 'partial';
  /** 0, 1, 2 or 3 — what the operator is told, and what Undo can reverse. */
  readonly completedStages: number;
  readonly checkpoints: readonly AgentMutationCheckpoint[];
  readonly duplicateLayerId: string | null;
  readonly failure?: SelectionScopedAdjustmentFailureV1;
  /** The failing stage's own code, for triage. Never shown verbatim. */
  readonly failureDetail?: string;
}

export interface ExecuteSelectionScopedAdjustmentInputV1 {
  /** The stage-1 token approval minted. Consumed here; never re-usable. */
  readonly capability: ReviewedRegionCapabilityV1;
  /** The live run source, read from state at call time. */
  readonly runSource: string;
  readonly canvasGeneration: number;
  readonly activeLayerHandle: string;
  readonly layerBinding: AgentLayerBindingV1;
  readonly selectionWidth: number;
  readonly selectionHeight: number;
  readonly approvedAlpha8: Uint8Array;
  readonly approvedDigest: string;
  readonly adjustment: AgentAddAdjustmentV1;
  /** 64 lowercase hex; each stage derives its own from it. */
  readonly actionDigest: string;
  /**
   * Reads the live selection's digest at each acquired fence. Supplied by the
   * caller because capturing a selection needs the canvas; returning `null`
   * means the selection can no longer be read, which is a refusal.
   */
  readonly currentSelectionDigest: () => string | null;
  readonly gate?: AutomationExecutionGate;
  readonly signal?: AbortSignal;
  readonly assertActive?: () => boolean;
  readonly duplicateLayerId?: string;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

function outcome(
  code: SelectionScopedAdjustmentResultV1['code'],
  completedStages: number,
  checkpoints: readonly AgentMutationCheckpoint[],
  duplicateLayerId: string | null,
  failure?: SelectionScopedAdjustmentFailureV1,
  failureDetail?: string,
): SelectionScopedAdjustmentResultV1 {
  return frozen({
    code,
    completedStages,
    checkpoints: Object.freeze([...checkpoints]),
    duplicateLayerId,
    ...(failure ? { failure } : {}),
    ...(failureDetail ? { failureDetail } : {}),
  });
}

/**
 * A distinct 64-hex action digest per stage, derived from the run's own.
 *
 * The checkpoint module requires a conventional hash-like token precisely so a
 * digest cannot encode a document name, a path, or a history label; this
 * derivation keeps that property (it mixes only the base digest and a fixed
 * stage word) while giving each stage a checkpoint key of its own. It is
 * synchronous because the whole publication window deliberately contains no
 * awaits between a commit and its checkpoint.
 */
export function reviewedRegionStageActionDigestV1(base: string, stage: ReviewedRegionStageV1): string {
  let digest = '';
  for (let round = 0; round < 8; round += 1) {
    let hash = Math.imul(0x811c9dc5 ^ round, 0x9e3779b9);
    const text = `${base}:${stage}:${round}`;
    for (let index = 0; index < text.length; index += 1) {
      hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
    }
    digest += (hash >>> 0).toString(16).padStart(8, '0');
  }
  return digest;
}

/**
 * Stage 3's after-document: one non-destructive node appended to the
 * duplicate.
 *
 * The node construction reproduces the shipped adjustment semantics — the
 * registry's default params overlaid with the approved ones, and the approved
 * opacity — rather than calling `executeAgentAddAdjustmentV1`, whose blanket
 * `selection-active` refusal at the acquired fence stays intact and unchanged
 * for every other caller in the product.
 */
export function reviewedRegionAdjustmentAfterDocumentV1(
  before: Document,
  duplicateLayerId: string,
  adjustment: AgentAddAdjustmentV1,
): Document | 'target-missing' | 'target-incompatible' {
  const target = findLayerById(before.layers, duplicateLayerId);
  if (!target) return 'target-missing';
  if (target.type !== 'raster') return 'target-incompatible';
  // The reviewed mask is what scopes the effect. A duplicate that lost it
  // between stage 2 and stage 3 would take the adjustment over its whole area.
  if (!target.hasMask || !target.maskEnabled) return 'target-incompatible';
  const node = createAdjustmentNode(adjustment.op);
  node.params = { ...node.params, ...agentAdjustmentParamsForNodeV1(adjustment) };
  node.opacity = (adjustment.opacityBps ?? 10_000) / 10_000;
  return {
    ...before,
    layers: before.layers.map((layer: Layer) => (
      layer.id === duplicateLayerId ? { ...layer, effects: [...layer.effects, node] } : layer
    )),
  };
}

interface StageContext {
  readonly stage: ReviewedRegionStageV1;
  readonly beforeDocument: Document;
  readonly beforeHistory: ReturnType<typeof useEditorStore.getState>['history'];
}

/** Captures the checkpoint for the stage that has just published. */
function captureStageCheckpoint(
  context: StageContext,
  base: string,
): AgentMutationCheckpoint | null {
  const state = useEditorStore.getState();
  const after = state.document;
  if (!after) return null;
  const expectedCommand = commandPublishedForDocument(after);
  const undoStack = state.history.undoStack;
  if (!expectedCommand || undoStack[undoStack.length - 1] !== expectedCommand) return null;
  const captured = captureAgentMutationCheckpoint({
    actionDigest: reviewedRegionStageActionDigestV1(base, context.stage),
    afterDocument: after,
    beforeDocument: context.beforeDocument,
    beforeHistory: context.beforeHistory,
    expectedCommand,
    state,
  });
  return captured.ok ? captured.checkpoint : null;
}

function active(input: ExecuteSelectionScopedAdjustmentInputV1): boolean {
  try {
    return input.signal?.aborted !== true && (input.assertActive?.() ?? true);
  } catch {
    return false;
  }
}

/**
 * Runs the approved composite, stage by stage.
 *
 * Every stage: read the live selection digest, spend that stage's token
 * against it, run the executor, prove the publication, capture the stage's own
 * checkpoint, and only then mint the successor. A stage whose capture fails is
 * a stage failure — its command stands and is undoable, but nothing after it
 * is minted.
 */
export async function executeSelectionScopedAdjustmentV1(
  input: ExecuteSelectionScopedAdjustmentInputV1,
): Promise<SelectionScopedAdjustmentResultV1> {
  const checkpoints: AgentMutationCheckpoint[] = [];
  let capability: ReviewedRegionCapabilityV1 | null = input.capability;
  let duplicateLayerId: string | null = null;
  let completed = 0;

  const refuse = (
    failure: SelectionScopedAdjustmentFailureV1,
    detail?: string,
  ): SelectionScopedAdjustmentResultV1 => {
    // A refusal never leaves a live successor behind.
    revokeReviewedRegionAdjustmentCapabilityV1(capability);
    capability = null;
    return outcome(completed === 0 ? 'refused' : 'partial', completed, checkpoints, duplicateLayerId, failure, detail);
  };

  for (const stage of REVIEWED_REGION_STAGES_V1) {
    if (!active(input)) return refuse('cancelled');
    const beforeState = useEditorStore.getState();
    const beforeDocument = beforeState.document;
    if (!beforeDocument) return refuse('capability-refused', 'document-missing');
    const beforeHistory = beforeState.history;

    // The live selection, re-read at every stage. Drift between preview and
    // stage 3 is the failure mode this whole design exists to refuse.
    const liveDigest = input.currentSelectionDigest();
    if (liveDigest === null) return refuse('selection-unreadable');

    const consumed = consumeReviewedRegionAdjustmentCapabilityV1({
      capability,
      stage,
      runSource: input.runSource,
      currentDocument: beforeDocument,
      canvasGeneration: input.canvasGeneration,
      activeLayerHandle: input.activeLayerHandle,
      selectionWidth: input.selectionWidth,
      selectionHeight: input.selectionHeight,
      selectionDigest: liveDigest,
      adjustment: input.adjustment,
      duplicateLayerId,
    });
    if (!consumed.ok) return refuse('capability-refused', consumed.code);
    const spent = capability!;
    capability = null;

    if (stage === 'duplicate-active-raster') {
      const result = await executeAgentLayerDuplicateV1(input.layerBinding, {
        expectedDocument: beforeDocument,
        gate: input.gate,
        signal: input.signal,
        assertActive: input.assertActive,
        ...(input.duplicateLayerId ? { duplicateLayerId: input.duplicateLayerId } : {}),
      });
      if (result.code !== 'committed' || !result.receipt) return refuse('duplicate-failed', result.code);
      duplicateLayerId = result.receipt.duplicateLayerId;
    } else if (stage === 'add-mask-from-reviewed-selection') {
      const result = await executeAgentReviewedSelectionMaskV1({
        targetLayerId: duplicateLayerId!,
        width: input.selectionWidth,
        height: input.selectionHeight,
        approvedAlpha8: input.approvedAlpha8,
        approvedDigest: input.approvedDigest,
      }, {
        expectedDocument: beforeDocument,
        gate: input.gate,
        signal: input.signal,
        assertActive: input.assertActive,
      });
      if (result.code !== 'committed') return refuse('mask-failed', result.code);
    } else {
      const target = duplicateLayerId!;
      const exact = await executeExactAgentDocumentCommand<{ readonly revisionBefore: number; readonly revisionAfter: number }, 'target-missing' | 'target-incompatible' | 'selection-changed'>({
        expectedDocument: beforeDocument,
        label: 'Add Reviewed Region Adjustment',
        gate: input.gate,
        signal: input.signal,
        assertActive: input.assertActive,
        rejectionCodes: ['target-missing', 'target-incompatible', 'selection-changed'] as const,
        build: (current) => {
          // The acquired fence repeats the region proof: the selection may
          // have moved between the check above and this callback.
          if (input.currentSelectionDigest() !== input.approvedDigest) return { ok: false, code: 'selection-changed' };
          const after = reviewedRegionAdjustmentAfterDocumentV1(current, target, input.adjustment);
          if (typeof after === 'string') return { ok: false, code: after };
          return { ok: true, after, receipt: { revisionBefore: current.revision, revisionAfter: current.revision + 1 } };
        },
      });
      if (exact.code !== 'committed') return refuse('adjustment-failed', exact.code);
    }

    const publishedDocument = useEditorStore.getState().document;
    if (!publishedDocument) return refuse('checkpoint-failed', 'document-missing');
    const checkpoint = captureStageCheckpoint({ stage, beforeDocument, beforeHistory }, input.actionDigest);
    if (!checkpoint) {
      completed += 1;
      return refuse('checkpoint-failed', stage);
    }
    checkpoints.push(checkpoint);
    completed += 1;

    const nextStage = REVIEWED_REGION_STAGES_V1[REVIEWED_REGION_STAGES_V1.indexOf(stage) + 1];
    if (!nextStage) break;
    capability = mintSuccessorReviewedRegionCapabilityV1({
      consumed: spent,
      stage: nextStage,
      publishedDocument,
      duplicateLayerId: duplicateLayerId!,
    });
    if (!capability) return refuse('successor-refused', nextStage);
  }

  return outcome('committed', completed, checkpoints, duplicateLayerId);
}

/* ------------------------------------------------------------------ *
 * Cut 1 reachability — preparing the exact preview the person approves
 * ------------------------------------------------------------------ */

/**
 * Everything one reviewed-region review needs, derived once from live state.
 *
 * The preview is built from the *same* two exported after-shape functions the
 * commit uses — `agentLayerDuplicateAfterDocumentV1` and
 * `reviewedRegionAdjustmentAfterDocumentV1` — so the frame the person approves
 * and the document the composite produces cannot drift into two different
 * pictures. What differs is only what must: the preview's duplicate carries a
 * **different** layer id from the one stage 1 will mint, because the transient
 * plane disposes every id it installed when the lease clears, and a shared id
 * would free the committed duplicate's texture the moment the commit ended the
 * lease.
 *
 * Nothing here mints a capability, touches History, or writes the store.
 */
export interface ReviewedRegionCompositePreparationV1 {
  readonly plan: SelectionScopedAdjustmentPlanV1;
  readonly adjustment: AgentAddAdjustmentV1;
  readonly approvedPlanStep: AgentReviewedRegionRouteV1['approvedPlanStep'];
  /** The exact call the policy is asked about and the coordinator executes. */
  readonly callArguments: Readonly<Record<string, unknown>>;
  readonly sourceDocument: Document;
  readonly previewDocument: Document;
  readonly resources: readonly TransientLayerResourceRequestV1[];
  readonly affectedEffectNodeIds: readonly string[];
  readonly capture: ReviewedSelectionCaptureV1;
  readonly canvasGeneration: number;
  readonly activeLayerHandle: string;
  readonly layerBinding: AgentLayerBindingV1;
  /** The original raster. Every later re-capture reads the region on ITS grid. */
  readonly sourceLayerId: string;
  readonly adjustmentLabel: string;
  /** A stable fingerprint of this review. Never a lease, never persisted. */
  readonly ownerToken: string;
}

export type ReviewedRegionCompositeRefusalV1 =
  | 'source-not-keyless'
  | 'document-unavailable'
  | 'target-unsupported'
  | 'selection-unreviewable'
  | 'goal-not-reviewed-region';

export interface PrepareReviewedRegionCompositeInputV1 {
  readonly runSource: AgentRunSourceV1;
  readonly tool: AgentToolNameV1;
  readonly args: unknown;
  readonly observedDocument: Document;
  readonly activeLayerHandle: string;
  /** Correlates the review with the run turn that produced it. */
  readonly reviewToken: string;
}

export type PrepareReviewedRegionCompositeResultV1 =
  | Readonly<{ ok: true; preparation: ReviewedRegionCompositePreparationV1 }>
  | Readonly<{ ok: false; code: ReviewedRegionCompositeRefusalV1 }>;

export function prepareReviewedRegionCompositeV1(
  input: PrepareReviewedRegionCompositeInputV1,
): PrepareReviewedRegionCompositeResultV1 {
  const refuse = (code: ReviewedRegionCompositeRefusalV1): PrepareReviewedRegionCompositeResultV1 =>
    Object.freeze({ ok: false as const, code });
  if (input.runSource !== 'local-planner') return refuse('source-not-keyless');
  const state = useEditorStore.getState();
  const document = state.document;
  if (!document || document !== input.observedDocument) return refuse('document-unavailable');
  if (!state.resourceBridge) return refuse('document-unavailable');

  const binding: AgentLayerBindingV1 = Object.freeze({
    documentId: document.id,
    revision: document.revision,
    handle: input.activeLayerHandle,
  });
  const resolution = resolveAgentLayerHandleV1(document, binding);
  if (!resolution.ok) return refuse('target-unsupported');
  // The Cut 1 envelope, checked here with the very predicate stage 1 repeats
  // at its acquired fence: an unlocked, visible, root, unmasked, unclipped
  // raster at normal blend and full opacity, and nothing else.
  const source = agentDuplicableActiveRasterV1(document, resolution.layerId);
  if (typeof source === 'string') return refuse('target-unsupported');

  const capture = captureReviewedSelectionAlpha8V1(document.selection, source);
  if (!capture) return refuse('selection-unreviewable');

  const route = agentReviewedRegionLocalRouteV1({
    runSource: input.runSource,
    tool: input.tool,
    args: input.args,
    documentId: document.id,
    basedOnRevision: document.revision,
    canvasGeneration: state.documentReplacementEpoch,
    activeLayerHandle: input.activeLayerHandle,
    selection: {
      width: capture.width,
      height: capture.height,
      digest: capture.digest,
      coverageBps: capture.coverageBps,
      // Cut 1 consumes whatever selection already exists; Cut 2's ring and
      // Cut 3's nouns are the sources that would narrow this further.
      provenance: 'current-selection',
    },
  });
  if (!route) return refuse('goal-not-reviewed-region');

  // A preview-only id. It never reaches the document, and the plane frees it
  // by this exact name when the lease ends.
  const previewLayerId = createId('layer');
  const duplicated = agentLayerDuplicateAfterDocumentV1(
    document,
    source,
    previewLayerId,
    agentLayerDuplicateNameV1(source),
  );
  const masked: Document = {
    ...duplicated,
    layers: duplicated.layers.map((layer) => (
      layer.id === previewLayerId ? { ...layer, hasMask: true, maskEnabled: true, maskLinked: true } : layer
    )),
  };
  const previewDocument = reviewedRegionAdjustmentAfterDocumentV1(masked, previewLayerId, route.adjustment);
  if (typeof previewDocument === 'string') return refuse('target-unsupported');
  const previewLayer = findLayerById(previewDocument.layers, previewLayerId);
  if (!previewLayer) return refuse('target-unsupported');
  const addedEffect = previewLayer.effects[previewLayer.effects.length - 1];

  return Object.freeze({
    ok: true as const,
    preparation: Object.freeze({
      plan: route.plan,
      adjustment: route.adjustment,
      approvedPlanStep: route.approvedPlanStep,
      callArguments: route.callArguments,
      sourceDocument: document,
      previewDocument,
      resources: Object.freeze([
        Object.freeze({ kind: 'duplicate-raster' as const, layerId: previewLayerId, sourceLayerId: source.id }),
        Object.freeze({
          kind: 'mask' as const,
          layerId: previewLayerId,
          width: capture.width,
          height: capture.height,
          data: reviewedMaskUploadDataV1(capture.alpha8),
        }),
      ]),
      affectedEffectNodeIds: Object.freeze(addedEffect ? [addedEffect.id] : []),
      capture,
      canvasGeneration: state.documentReplacementEpoch,
      activeLayerHandle: input.activeLayerHandle,
      layerBinding: binding,
      sourceLayerId: source.id,
      adjustmentLabel: reviewedRegionAdjustmentLabelV1(route.adjustment),
      ownerToken: `circle-it:${input.reviewToken}:${document.id}:${document.revision.toString()}`,
    }),
  });
}

/**
 * The operator's word for the adjustment — "Exposure", "White balance" — taken
 * from the shipped op catalog rather than from a table of CR7's own, so the
 * strip's summary and the completion sentence name the same thing the
 * Properties panel does.
 */
export function reviewedRegionAdjustmentLabelV1(adjustment: AgentAddAdjustmentV1): string {
  try {
    const label = getOpDefinition(adjustment.op).label;
    if (typeof label === 'string' && label.length > 0) return label;
  } catch {
    // An op the registry does not define cannot reach here through the parser,
    // but a label is presentation and must never be the thing that throws.
  }
  const spaced = adjustment.op.replace(/-/gu, ' ');
  return spaced.charAt(0).toLocaleUpperCase('en-US') + spaced.slice(1);
}
