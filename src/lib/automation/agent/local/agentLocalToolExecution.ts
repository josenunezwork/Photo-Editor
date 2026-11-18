import { executeAgentAddAdjustmentV1 } from '@/lib/automation/agent/layer/agentAdjustmentExecution';
import { validateAgentExecutionReceipt } from '@/lib/automation/agent/agentExecutionPolicy';
import { executeExactAgentDocumentCommand } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { AGENT_LAYER_STACK_FAILURE_REASONS_V1 } from '@/lib/automation/agent/layer/agentLayerStack';
import { executeAgentManageEffectV1 } from '@/lib/automation/agent/layer/agentEffectExecution';
import { executeAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/layer/agentLayerExecution';
import { buildAgentLayerStackPlanV1 } from '@/lib/automation/agent/layer/agentLayerStack';
import { executeAgentLayerTransformV1 } from '@/lib/automation/agent/layer/agentLayerTransformExecution';
import {
  capturePublishedAgentMutationCheckpointV1,
  revertAgentMutationCheckpoint,
  type AgentMutationCheckpoint,
} from '@/lib/automation/agent/run/agentMutationCheckpoint';
import { extractAgentPhotoActionV1 } from '@/lib/automation/agent/recipe/agentPhotoAction';
import { parseAgentRasterTransformV1 } from '@/lib/automation/agent/agentRasterTransform';
import {
  executeAgentAddTextLayerV1,
  executeAgentApplyPortableLookV1,
  executeAgentResizeCanvasV1,
} from '@/lib/automation/agent/recipe/agentRecipeActionExecution';
import { executeAgentManageSelectionV1 } from '@/lib/automation/agent/selection/agentSelectionExecution';
import { executeAgentManageLayerMaskV1 } from '@/lib/automation/agent/layer/agentLayerMaskExecution';
import { executeAgentLayerAuthoringV1 } from '@/lib/automation/agent/layer/agentLayerAuthoringExecution';
import {
  parseAgentImageInspectionRequestV1,
  parseAgentRectInspectionRequestV2,
  type AgentImageInspectionV1,
} from '@/lib/automation/agent/agentImageInspectionProtocol';
import type { AgentObservationV1, AgentToolNameV1 } from '@/lib/automation/agent/agentRunProtocol';
import { aiTreatmentPortableLookSnapshot } from '@/lib/automation/project/aiTreatmentPlan';
import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import { withAutomationRuntimeSession } from '@/lib/automation/recipe/runtime';
import type { Document } from '@/model/Document';
import {
  commandPublishedForDocument,
  useEditorStore,
} from '@/state/editorStore';
import type { AgentLocalToolCanvasActions } from '@/lib/automation/agent/canvasPort';

export type AgentLocalToolExecutionResultV1 =
  | Readonly<{
      kind: 'read';
      revision: number;
      inspection?: AgentImageInspectionV1;
    }>
  | Readonly<{
      kind: 'committed';
      revisionBefore: number;
      revisionAfter: number;
      checkpoint: AgentMutationCheckpoint | null;
      priorCheckpointConsumed: boolean;
      rendererAvailable: boolean;
    }>
  | Readonly<{
      kind: 'rejected';
      code:
        | 'invalid-local-recipe'
        | 'image-inspection-unavailable'
        | 'raster-transform-canvas-unavailable'
        | 'resize-capability-unavailable'
        | 'look-snapshot-unavailable'
        | 'text-capability-unavailable'
        | 'revert-checkpoint-unavailable'
        | 'unsupported-local-call';
      revision: number;
    }>
  | Readonly<{
      kind: 'failed';
      code: 'status-unavailable' | 'local-executor-failed' | 'target-locked' | 'target-incompatible' | 'invalid-hierarchy' | 'no-op' | 'byte-admission-refused'
        | 'text-formatting-ambiguous' | 'text-layout-unavailable' | 'text-does-not-fit';
      revision: number;
    }>
  | Readonly<{ kind: 'stale'; code: 'stale-document'; revision: number }>
  | Readonly<{ kind: 'cancelled'; code: 'run-not-active'; revision: number }>
  | Readonly<{
      kind: 'uncertain';
      code: 'commit-state-uncertain' | 'rollback-integrity-failed';
      revisionBefore: number;
      revisionAfter: number;
    }>
  | Readonly<{
      kind: 'attention-required';
      code:
        | 'partial-revision-change'
        | 'reentrant-revision-change'
        | 'unattributed-revision-change';
      revisionBefore: number;
      revisionAfter: number;
    }>;

export interface ExecuteAgentLocalToolInputV1 {
  readonly tool: AgentToolNameV1;
  /** Already protocol-admitted arguments; this dispatcher still parses every mutating DTO. */
  readonly args: unknown;
  readonly actions: AgentLocalToolCanvasActions | null;
  readonly runtime: AutomationRuntime;
  readonly getStatus: () => AutomationEditorStatus;
  readonly observedDocument: Document;
  readonly observedStatus: AutomationEditorStatus;
  readonly observation: AgentObservationV1;
  readonly actionDigest: string;
  /** Removes the opaque checkpoint before undo begins, including failed undo. */
  readonly takePriorCheckpoint?: () => AgentMutationCheckpoint | null;
  readonly signal: AbortSignal;
  readonly assertActive: () => boolean;
  /** Local-only exact document object published by each admitted mutation. */
  readonly onCheckedDocumentSuccessor?: (successor: Document) => void;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value);
}
function currentRevision(input: ExecuteAgentLocalToolInputV1): number {
  const document = useEditorStore.getState().document;
  return document?.id === input.observedDocument.id
    ? document.revision
    : input.observedDocument.revision;
}
function active(input: ExecuteAgentLocalToolInputV1): boolean {
  return !input.signal.aborted && input.assertActive();
}
function statusMatches(input: ExecuteAgentLocalToolInputV1): boolean {
  const status = input.getStatus().document;
  return (
    status?.id === input.observedDocument.id &&
    status.revision === input.observedDocument.revision
  );
}
function receiptProvesCommit(
  receipt:
    | {
        readonly documentId?: string;
        readonly revisionBefore: number;
        readonly revisionAfter: number;
      }
    | undefined,
  input: ExecuteAgentLocalToolInputV1,
): boolean {
  if (!receipt) return false;
  if (
    receipt.documentId !== undefined &&
    receipt.documentId !== input.observedDocument.id
  )
    return false;
  return (
    validateAgentExecutionReceipt(
      {
        documentId: input.observedDocument.id,
        mutation: true,
        revisionAfter: receipt.revisionAfter,
        revisionBefore: receipt.revisionBefore,
      },
      {
        documentId: input.observedDocument.id,
        mutation: true,
        revisionBefore: input.observedDocument.revision,
      },
    ).disposition === 'reversible-recipe-auto-executable'
  );
}
type RejectedCode = Extract<
  AgentLocalToolExecutionResultV1,
  { kind: 'rejected' }
>['code'];
function rejected(
  input: ExecuteAgentLocalToolInputV1,
  code: RejectedCode,
): AgentLocalToolExecutionResultV1 {
  return frozen({ kind: 'rejected', code, revision: currentRevision(input) });
}
function inspectionFence(
  input: ExecuteAgentLocalToolInputV1,
  expectedRevision: number,
): AgentLocalToolExecutionResultV1 | null {
  const revision = currentRevision(input);
  if (!active(input))
    return frozen({ kind: 'cancelled' as const, code: 'run-not-active' as const, revision });
  const current = useEditorStore.getState().document;
  if (
    current === null ||
    current !== input.observedDocument ||
    current.id !== input.observedDocument.id ||
    current.revision !== expectedRevision
  )
    return frozen({ kind: 'stale' as const, code: 'stale-document' as const, revision });
  try {
    if (!statusMatches(input))
      return frozen({ kind: 'stale' as const, code: 'stale-document' as const, revision });
  } catch {
    return frozen({ kind: 'failed' as const, code: 'status-unavailable' as const, revision });
  }
  return null;
}
function classifyFailure(
  input: ExecuteAgentLocalToolInputV1,
  code: string,
): AgentLocalToolExecutionResultV1 {
  const current = useEditorStore.getState().document;
  if (
    current === null ||
    current.id !== input.observedDocument.id ||
    (current !== input.observedDocument &&
      current.revision === input.observedDocument.revision)
  )
    return frozen({
      kind: 'stale' as const,
      code: 'stale-document' as const,
      revision: input.observedDocument.revision,
    });
  const revisionAfter = currentRevision(input);
  if (code.includes('commit-state-uncertain'))
    return frozen({
      kind: 'uncertain' as const,
      code: 'commit-state-uncertain' as const,
      revisionBefore: input.observedDocument.revision,
      revisionAfter,
    });
  if (code.includes('rollback-integrity-failed'))
    return frozen({
      kind: 'uncertain' as const,
      code: 'rollback-integrity-failed' as const,
      revisionBefore: input.observedDocument.revision,
      revisionAfter,
    });
  if (revisionAfter === input.observedDocument.revision + 1)
    return frozen({
      kind: 'attention-required' as const,
      code: 'partial-revision-change' as const,
      revisionBefore: input.observedDocument.revision,
      revisionAfter,
    });
  if (revisionAfter > input.observedDocument.revision + 1)
    return frozen({
      kind: 'attention-required' as const,
      code: 'reentrant-revision-change' as const,
      revisionBefore: input.observedDocument.revision,
      revisionAfter,
    });
  if (input.signal.aborted || !input.assertActive())
    return frozen({
      kind: 'cancelled' as const,
      code: 'run-not-active' as const,
      revision: revisionAfter,
    });
  if (code.includes('document-changed') || code.includes('stale'))
    return frozen({
      kind: 'stale' as const,
      code: 'stale-document' as const,
      revision: revisionAfter,
    });
  if (code === 'target-locked' || code === 'target-incompatible' || code === 'invalid-hierarchy' || code === 'no-op')
    return frozen({ kind: 'failed' as const, code: code as 'target-locked' | 'target-incompatible' | 'invalid-hierarchy' | 'no-op', revision: revisionAfter });
  if (code === 'ambiguous-formatting' || code === 'layout-unavailable' || code === 'text-does-not-fit')
    return frozen({ kind: 'failed' as const, code: code === 'ambiguous-formatting' ? 'text-formatting-ambiguous' as const
      : code === 'layout-unavailable' ? 'text-layout-unavailable' as const : 'text-does-not-fit' as const, revision: revisionAfter });
  return frozen({
    kind: 'failed' as const,
    code: 'local-executor-failed' as const,
    revision: revisionAfter,
  });
}

/**
 * Closed, UI-free local Agent Run dispatcher. It accepts no provider authority:
 * all handles are rebound to the exact observed document and every executor
 * reparses its own DTO before entering its mutation lock.
 */
export async function executeAgentLocalToolV1(
  input: ExecuteAgentLocalToolInputV1,
): Promise<AgentLocalToolExecutionResultV1> {
  const revisionBefore = input.observedDocument.revision;
  let checkedSuccessor: Document | null = null;
  const publishCheckedSuccessor = (successor: Document): void => {
    if (checkedSuccessor !== null) return;
    checkedSuccessor = successor;
    try { input.onCheckedDocumentSuccessor?.(successor); } catch { /* exact publication remains committed */ }
  };
  const onExactPublication = (publication: { readonly published: Document }): void => {
    publishCheckedSuccessor(publication.published);
  };
  if (!active(input))
    return frozen({
      kind: 'cancelled' as const,
      code: 'run-not-active' as const,
      revision: currentRevision(input),
    });
  try {
    if (
      input.observedStatus.document?.id !== input.observedDocument.id ||
      input.observedStatus.document.revision !== revisionBefore ||
      useEditorStore.getState().document !== input.observedDocument ||
      !statusMatches(input)
    )
      return frozen({
        kind: 'stale' as const,
        code: 'stale-document' as const,
        revision: currentRevision(input),
      });
  } catch {
    return frozen({
      kind: 'failed' as const,
      code: 'status-unavailable' as const,
      revision: currentRevision(input),
    });
  }
  const assertObservedActive = () =>
    active(input) &&
    useEditorStore.getState().document === input.observedDocument &&
    useEditorStore.getState().document?.revision === revisionBefore;
  const historyBefore = useEditorStore.getState().history;
  let committed = false;
  let rendererAvailable = true;
  let priorCheckpointConsumed = false;
  try {
    if (
      input.tool === 'gimpshop.get_status' ||
      input.tool === 'gimpshop.validate_recipe'
    ) {
      if (
        input.tool === 'gimpshop.validate_recipe' &&
        !extractAgentPhotoActionV1(input.args)
      )
        return rejected(input, 'invalid-local-recipe');
      input.getStatus();
      return frozen({ kind: 'read', revision: revisionBefore });
    }
    if (input.tool === 'gimpshop.inspect_image' || input.tool === 'gimpshop.inspect_rect') {
      const request = input.tool === 'gimpshop.inspect_rect'
        ? parseAgentRectInspectionRequestV2(input.args)
        : parseAgentImageInspectionRequestV1(input.args);
      if (!input.actions || !request)
        return rejected(input, 'image-inspection-unavailable');
      let inspection: AgentImageInspectionV1 | null;
      try {
        inspection = await input.actions.inspectImage({
          documentId: input.observedDocument.id,
          expectedDocument: input.observedDocument,
          expectedRevision: revisionBefore,
          ...request,
        });
      } catch {
        return inspectionFence(input, revisionBefore) ?? rejected(input, 'image-inspection-unavailable');
      }
      // A renderer can truthfully return no measurable inspection for an
      // exact document (for example, a fully transparent canvas). Keep that
      // distinct from real object/revision/status drift so the UI never
      // invents a document-change failure. The exact-state fences remain the
      // first authority check after the asynchronous readback.
      const fence = inspectionFence(input, revisionBefore);
      if (fence) return fence;
      if (!inspection) return rejected(input, 'image-inspection-unavailable');
      return frozen({ kind: 'read', revision: revisionBefore, inspection });
    }
    if (input.tool === 'gimpshop.apply_recipe') {
      const action = extractAgentPhotoActionV1(input.args);
      if (!action) return rejected(input, 'invalid-local-recipe');
      const run = await withAutomationRuntimeSession(
        (session) => {
          const state = useEditorStore.getState();
          state.assertDocumentTransitionIdle();
          if (state.document !== input.observedDocument)
            throw new Error('stale-local-document-object');
          return session.runRecipe(
            action.recipe,
            input.runtime,
            {},
            {
              assertActive: () => {
                if (!active(input)) throw new Error('agent-run-stopped');
              },
              signal: input.signal,
              onCheckedDocumentSuccessor: publishCheckedSuccessor,
            },
          );
        },
        { signal: input.signal },
      );
      const step = run.steps[0];
      if (
        step?.status !== 'ran' ||
        step.documentWitnessBefore?.documentId !== input.observedDocument.id ||
        step.documentWitnessAfter?.documentId !== input.observedDocument.id ||
        step.documentWitnessBefore?.revision !== revisionBefore ||
        step.documentWitnessAfter?.revision !== revisionBefore + 1
      )
        return classifyFailure(input, 'recipe-receipt-unproven');
      committed = true;
    } else if (
      input.tool === 'gimpshop.set_layer_properties' &&
      input.observation.localBinding
    ) {
      const layer =
        typeof (input.args as { layer?: unknown }).layer === 'string'
          ? (input.args as { layer: string }).layer
          : '';
      const outcome = await executeAgentSetLayerPropertiesV1(
        {
          documentId: input.observation.localBinding.documentId,
          handle: layer,
          revision: input.observation.localBinding.revision,
        },
        input.args,
        {
          assertActive: assertObservedActive,
          expectedDocument: input.observedDocument,
          signal: input.signal,
          onExactPublication,
        },
      );
      if (
        outcome.code !== 'committed' ||
        !receiptProvesCommit(outcome.receipt, input)
      )
        return classifyFailure(input, outcome.code);
      // This legacy compact executor returns only after its exact store
      // witness; capture the published object at that proven seam.
      if (checkedSuccessor === null) {
        const published = useEditorStore.getState().document;
        if (published) publishCheckedSuccessor(published);
      }
      committed = true;
    } else if (
      input.tool === 'gimpshop.add_adjustment' &&
      input.observation.localBinding
    ) {
      const layer =
        typeof (input.args as { layer?: unknown }).layer === 'string'
          ? (input.args as { layer: string }).layer
          : null;
      const outcome = await executeAgentAddAdjustmentV1(
        { documentId: input.observedDocument.id, revision: revisionBefore },
        layer
          ? {
              documentId: input.observedDocument.id,
              handle: layer,
              revision: revisionBefore,
            }
          : null,
        input.args,
        {
          assertActive: assertObservedActive,
          expectedDocument: input.observedDocument,
          signal: input.signal,
          onExactPublication,
        },
      );
      if (
        outcome.code !== 'committed' ||
        !receiptProvesCommit(outcome.receipt, input)
      )
        return classifyFailure(input, outcome.code);
      committed = true;
    } else if (
      input.tool === 'gimpshop.manage_effect' &&
      input.observation.localBinding
    ) {
      const layer =
        typeof (input.args as { layer?: unknown }).layer === 'string'
          ? (input.args as { layer: string }).layer
          : '';
      const outcome = await executeAgentManageEffectV1(
        { documentId: input.observedDocument.id, revision: revisionBefore },
        {
          documentId: input.observedDocument.id,
          handle: layer,
          revision: revisionBefore,
        },
        input.args,
        {
          assertActive: assertObservedActive,
          expectedDocument: input.observedDocument,
          signal: input.signal,
          onExactPublication,
        },
      );
      if (
        outcome.code !== 'committed' ||
        !receiptProvesCommit(outcome.receipt, input)
      )
        return classifyFailure(input, outcome.code);
      committed = true;
    } else if (
      input.tool === 'gimpshop.manage_selection' &&
      input.observation.localBinding
    ) {
      const outcome = await executeAgentManageSelectionV1(
        { documentId: input.observedDocument.id, revision: revisionBefore },
        input.args,
        {
          assertActive: assertObservedActive,
          expectedDocument: input.observedDocument,
          signal: input.signal,
          onExactPublication,
          computeColorRangeSelection: async (request, document) => input.actions?.computeAgentColorRangeSelection(request, { expectedDocument: document, expectedRevision: document.revision }) ?? null,
        },
      );
      if (
        outcome.code !== 'committed' ||
        !receiptProvesCommit(outcome.receipt, input)
      )
        return classifyFailure(input, outcome.code);
      committed = true;
    } else if (input.tool === 'gimpshop.manage_layer_stack') {
      const parsedAction = typeof (input.args as { action?: unknown }).action === 'string' ? (input.args as { action: string }).action : '';
      if (parsedAction === 'add-layer' || parsedAction === 'add-adjustment-layer') {
        const outcome = await executeAgentLayerAuthoringV1(input.args, { expectedDocument: input.observedDocument, signal: input.signal, assertActive: assertObservedActive, onCheckedDocumentSuccessor: publishCheckedSuccessor });
        if (outcome.code !== 'committed' || !receiptProvesCommit(outcome.receipt, input)) return classifyFailure(input, outcome.code);
        committed = true;
      } else {
      const layer =
        typeof (input.args as { layer?: unknown }).layer === 'string'
          ? (input.args as { layer: string }).layer
          : '';
      const outcome = await executeExactAgentDocumentCommand({
        expectedDocument: input.observedDocument,
        label: 'Manage Agent Layer Stack',
        signal: input.signal,
        assertActive: assertObservedActive,
        onExactPublication,
        rejectionCodes: AGENT_LAYER_STACK_FAILURE_REASONS_V1,
        build: (current) => {
          const plan = buildAgentLayerStackPlanV1(
            current,
            {
              documentId: input.observedDocument.id,
              handle: layer,
              revision: revisionBefore,
            },
            input.args,
          );
          return plan.ok
            ? { ok: true as const, after: plan.after, receipt: plan.action }
            : { ok: false as const, code: plan.reason };
        },
      });
      if (outcome.code !== 'committed' || !outcome.receipt)
        return classifyFailure(input, outcome.code);
      committed = true;
      }
    } else if (input.tool === 'gimpshop.manage_layer_mask' && input.observation.localBinding) {
      const outcome = await executeAgentManageLayerMaskV1(input.args, { expectedDocument: input.observedDocument, signal: input.signal, assertActive: assertObservedActive, onExactPublication });
      if (outcome.code !== 'committed' || !receiptProvesCommit(outcome.receipt, input)) return classifyFailure(input, outcome.code);
      committed = true;
    } else if (input.tool === 'gimpshop.transform_layer') {
      const layer =
        typeof (input.args as { layer?: unknown }).layer === 'string'
          ? (input.args as { layer: string }).layer
          : '';
      const outcome = await executeAgentLayerTransformV1(
        {
          documentId: input.observedDocument.id,
          handle: layer,
          revision: revisionBefore,
        },
        input.args,
        input.observedDocument,
        undefined,
        { assertActive: assertObservedActive, signal: input.signal, onExactPublication },
      );
      if (
        outcome.code !== 'committed' ||
        !receiptProvesCommit(outcome.receipt, input)
      )
        return classifyFailure(input, outcome.code);
      committed = true;
    } else if (
      input.tool === 'gimpshop.transform_raster_layer' &&
      input.observation.localBinding
    ) {
      const transform = parseAgentRasterTransformV1(input.args);
      const execute = input.actions?.executeAgentRasterTransform;
      if (!transform || !execute)
        return rejected(input, 'raster-transform-canvas-unavailable');
      const outcome = await execute(transform, {
        expectedDocument: input.observedDocument,
        binding: {
          documentId: input.observedDocument.id,
          handle: transform.layer,
          revision: revisionBefore,
        },
        signal: input.signal,
        assertActive: assertObservedActive,
        onCheckedDocumentSuccessor: publishCheckedSuccessor,
      });
      if (
        (outcome.code !== 'committed' &&
          outcome.code !== 'committed-renderer-unavailable') ||
        (outcome.code === 'committed' &&
          !receiptProvesCommit(outcome.receipt, input))
      )
        return classifyFailure(input, outcome.code);
      rendererAvailable = outcome.code === 'committed';
      committed = true;
    } else if (input.tool === 'gimpshop.resize_canvas') {
      const geometry = typeof input.args === 'object' && input.args !== null && 'operation' in input.args;
      const capability = input.actions?.assessAgentCanvasCapability;
      const geometryAction = input.actions?.executeAgentDocumentGeometry;
      if (geometry && !geometryAction) return rejected(input, 'resize-capability-unavailable');
      if (!geometry && !capability) return rejected(input, 'resize-capability-unavailable');
      const outcome = await (geometry ? geometryAction!(input.args as import('@/lib/automation/agent/recipe/agentRecipeActions').AgentDocumentGeometryV1,
        { assertActive: assertObservedActive, expectedDocument: input.observedDocument, expectedRevision: revisionBefore, signal: input.signal,
          onCheckedDocumentSuccessor: publishCheckedSuccessor },
      ) : executeAgentResizeCanvasV1(
        { documentId: input.observedDocument.id, revision: revisionBefore },
        input.args,
        {
          assertActive: assertObservedActive,
          expectedDocument: input.observedDocument,
          signal: input.signal,
          onExactPublication,
          assessLiveCapability: capability,
        },
      ));
      if (
        (outcome.code !== 'committed' &&
          outcome.code !== 'committed-renderer-unavailable') ||
        !receiptProvesCommit(outcome.receipt, input)
      )
        return classifyFailure(input, outcome.code === 'recovery-required' ? 'rollback-integrity-failed' : outcome.code);
      rendererAvailable = outcome.code === 'committed';
      committed = true;
    } else if (
      input.tool === 'gimpshop.apply_portable_look' &&
      input.observation.documentGraph?.activeHandle
    ) {
      const presetId =
        typeof (input.args as { presetId?: unknown }).presetId === 'string'
          ? (input.args as { presetId: string }).presetId
          : '';
      const snapshot = aiTreatmentPortableLookSnapshot(presetId);
      if (!snapshot) return rejected(input, 'look-snapshot-unavailable');
      const outcome = await executeAgentApplyPortableLookV1(
        { documentId: input.observedDocument.id, revision: revisionBefore },
        {
          documentId: input.observedDocument.id,
          handle: input.observation.documentGraph.activeHandle,
          revision: revisionBefore,
        },
        input.args,
        snapshot,
        {
          assertActive: assertObservedActive,
          expectedDocument: input.observedDocument,
          signal: input.signal,
          onExactPublication,
        },
      );
      if (
        (outcome.code !== 'committed' &&
          outcome.code !== 'committed-renderer-unavailable') ||
        !receiptProvesCommit(outcome.receipt, input)
      )
        return classifyFailure(input, outcome.code);
      rendererAvailable = outcome.code === 'committed';
      committed = true;
    } else if (
      input.tool === 'gimpshop.add_text_layer' &&
      input.observation.documentGraph?.activeHandle
    ) {
      const capability = input.actions?.assessAgentCanvasCapability;
      if (!capability) return rejected(input, 'text-capability-unavailable');
      const outcome = await executeAgentAddTextLayerV1(
        { documentId: input.observedDocument.id, revision: revisionBefore },
        {
          documentId: input.observedDocument.id,
          handle: input.observation.documentGraph.activeHandle,
          revision: revisionBefore,
        },
        input.args,
        {
          assertActive: assertObservedActive,
          expectedDocument: input.observedDocument,
          signal: input.signal,
          onExactPublication,
          assessLiveCapability: capability,
        },
      );
      if (
        (outcome.code !== 'committed' &&
          outcome.code !== 'committed-renderer-unavailable') ||
        !receiptProvesCommit(outcome.receipt, input)
      )
        return classifyFailure(input, outcome.code);
      rendererAvailable = outcome.code === 'committed';
      committed = true;
    } else if (input.tool === 'gimpshop.update_text_content' && input.observation.documentGraph?.activeHandle) {
      const capability = input.actions?.assessAgentCanvasCapability;
      if (!capability) return rejected(input, 'text-capability-unavailable');
      const { executeAgentTextContentUpdateV1 } = await import('@/lib/automation/agent/recipe/agentTextContentUpdateExecution');
      const outcome = await executeAgentTextContentUpdateV1(
        { documentId: input.observedDocument.id, revision: revisionBefore },
        { documentId: input.observedDocument.id, handle: input.observation.documentGraph.activeHandle, revision: revisionBefore },
        input.args,
        { assertActive: assertObservedActive, expectedDocument: input.observedDocument, signal: input.signal,
          onExactPublication, assessLiveCapability: capability },
      );
      if ((outcome.code !== 'committed' && outcome.code !== 'committed-renderer-unavailable')
        || !receiptProvesCommit(outcome.receipt, input)) return classifyFailure(input, outcome.code);
      rendererAvailable = outcome.code === 'committed';
      committed = true;
    } else if (input.tool === 'gimpshop.revert_last_agent_change') {
      const checkpoint = input.takePriorCheckpoint?.() ?? null;
      if (!checkpoint) return rejected(input, 'revert-checkpoint-unavailable');
      priorCheckpointConsumed = true;
      const reverted = await revertAgentMutationCheckpoint(checkpoint, {
        assertActive: () => active(input),
        getState: () => useEditorStore.getState(),
        signal: input.signal,
        onCheckedDocumentSuccessor: publishCheckedSuccessor,
      });
      if (reverted.outcome !== 'reverted')
        return classifyFailure(input, reverted.reason);
      if (currentRevision(input) !== reverted.revisionAfter)
        return classifyFailure(input, 'revert-revision-unproven');
      committed = true;
    } else return rejected(input, 'unsupported-local-call');

    const after = useEditorStore.getState().document;
    if (
      !committed ||
      !after ||
      after.id !== input.observedDocument.id ||
      (!priorCheckpointConsumed && after.revision !== revisionBefore + 1)
    )
      return classifyFailure(input, 'commit-state-uncertain');
    const publishedAfter: Document = after;
    const publishedRevision = publishedAfter.revision;
    if (checkedSuccessor !== publishedAfter)
      return classifyFailure(input, 'checked-successor-missing');
    // Stop may arrive synchronously from a publication subscriber. It forbids
    // later work, but cannot erase an exact successor and command that have
    // already committed; finish capturing the one-use checkpoint below.
    let checkpoint: AgentMutationCheckpoint | null = null;
    if (!priorCheckpointConsumed) {
      const expectedCommand = commandPublishedForDocument(after);
      const undoStack = useEditorStore.getState().history.undoStack;
      if (
        !expectedCommand ||
        undoStack[undoStack.length - 1] !== expectedCommand
      )
        return classifyFailure(input, 'mutation-checkpoint-command-missing');
      const captured = capturePublishedAgentMutationCheckpointV1({
        actionDigest: input.actionDigest,
        afterDocument: after,
        beforeDocument: input.observedDocument,
        beforeHistory: historyBefore,
        expectedCommand,
        state: useEditorStore.getState(),
      });
      if (!captured.ok)
        return classifyFailure(input, 'mutation-checkpoint-' + captured.reason);
      checkpoint = captured.checkpoint;
    }
    return frozen({
      kind: 'committed',
      revisionBefore,
      revisionAfter: publishedRevision,
      checkpoint,
      priorCheckpointConsumed,
      rendererAvailable,
    });
  } catch (error: unknown) {
    return classifyFailure(
      input,
      error instanceof Error ? error.message : 'local-executor-threw',
    );
  }
}
