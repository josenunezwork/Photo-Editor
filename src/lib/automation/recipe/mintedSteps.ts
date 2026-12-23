/**
 * ADR 0030 — batch execution of mint-only recipe steps.
 *
 * A `minted-*` step replays committed, human-reviewed values from a settled
 * Interactive Agent Run through the exact store command path the agent lane
 * and the adaptive batch executor already use
 * (`executeExactAgentDocumentCommand`): one pure build over the current
 * document, one fingerprint-checked native publication, one `+1` revision
 * witness. No new bridge authority is introduced — the step values are
 * re-parsed through the same closed agent grammars that admitted them at
 * accept time, against the current registry, before anything mutates.
 *
 * Layer-scoped steps target the ACTIVE layer: batch recipes run on
 * materialized single-layer sources (exactly like the reviewed portable-look
 * lane), and no local layer identity survives the mint.
 */
import { createAdjustmentNode, splitOpVersionedParams } from '@/engine/ops/registry';
import type { AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';
import { stampAdjustmentArea } from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { activeLayerOf, createAdjustmentLayer } from '@/model/Layer';
import type { BlendMode } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';

import { agentAdjustmentParamsForNodeV1, parseAgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import { parseAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { agentEffectParamsForNodeV1, parseAgentManageEffectV1 } from '@/lib/automation/agent/agentEffect';
import type { AutomationDocumentMutationAuthority, CanvasActionOutcome } from '@/lib/automation/agent/canvasPort';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE } from './executionGate';
import { type AutomationMintedRecipeStep, type AutomationRecipe } from './recipeTypes';
import { AUTOMATION_MINTED_RECIPE_TAG, isAutomationMintedRecipeStep } from './recipeValidation';
import { createExactHistoryRecipeMintWitnessV1 } from './historyRecipeMintWitness';

export interface ExecuteMintedRecipeStepOptions {
  readonly mutationAuthority?: AutomationDocumentMutationAuthority;
  readonly assertActive?: () => void;
  readonly signal?: AbortSignal;
  /** Exact, resolved parent recipe identity supplied by the runtime. */
  readonly recipeLineage?: Readonly<{ readonly parentRecipeDigest: string; readonly parentRecipeId: string; readonly stepIndex: number }>;
}

const MINTED_STEP_LABELS: Readonly<Record<AutomationMintedRecipeStep['type'], string>> = Object.freeze({
  'minted-effect-add': 'Replay Reviewed Agent Effect',
  'minted-adjustment-add': 'Replay Reviewed Agent Adjustment',
  'minted-layer-property': 'Replay Reviewed Agent Layer Properties',
});

/**
 * Execution-side half of the ADR 0030 belt: a recipe containing `minted-*`
 * steps must carry the closed mint provenance tag, independent of the
 * validator that already enforced it upstream.
 */
export function assertMintedStepReplayAuthority(recipe: Pick<AutomationRecipe, 'steps' | 'tags'>): void {
  if (recipe.steps.some(isAutomationMintedRecipeStep) && !recipe.tags.includes(AUTOMATION_MINTED_RECIPE_TAG)) {
    throw new Error('Minted agent-run steps require the ' + AUTOMATION_MINTED_RECIPE_TAG + ' mint provenance tag to replay.');
  }
}

/** Pure model transform for one minted step; a string is a closed rejection. */
function buildAfterDocument(before: Document, step: AutomationMintedRecipeStep): Document | 'invalid-minted-step' | 'target-incompatible' {
  if (step.type === 'minted-layer-property') {
    // The same closed grammar that admitted the committed values; the handle
    // is synthetic because replay always targets the active layer.
    const properties = parseAgentSetLayerPropertiesV1({
      layer: 'layer-1',
      ...(step.visible !== undefined ? { visible: step.visible } : {}),
      ...(step.opacityBps !== undefined ? { opacityBps: step.opacityBps } : {}),
      ...(step.blendMode !== undefined ? { blendMode: step.blendMode } : {}),
    });
    if (!properties) return 'invalid-minted-step';
    const layer = activeLayerOf(before);
    if (!layer || layer.locked) return 'target-incompatible';
    if (properties.blendMode !== undefined
      && (layer.type === 'adjustment' || (properties.blendMode === 'pass-through' && layer.type !== 'group'))) {
      return 'target-incompatible';
    }
    const next: Layer = {
      ...layer,
      ...(properties.visible !== undefined ? { visible: properties.visible } : {}),
      ...(properties.opacityBps !== undefined ? { opacity: properties.opacityBps / 10_000 } : {}),
      ...(properties.blendMode !== undefined ? { blendMode: properties.blendMode as BlendMode } : {}),
    };
    if (next.visible === layer.visible && next.opacity === layer.opacity && next.blendMode === layer.blendMode) {
      // Desired state already holds; the exact executor reports `no-op`
      // rather than minting an unearned revision witness.
      return before;
    }
    return { ...before, layers: before.layers.map((candidate) => candidate.id === layer.id ? next : candidate) };
  }

  let op: AdjustmentOpType;
  let params: Readonly<Record<string, AdjustmentParamValue>>;
  let opacityBps: number | undefined;
  // The closed agent grammar is the one AI providers face, and it never admits an op's hidden versioned settings
  // (edge-safe Sharpen). A recorded node keeps them: they are checked against the registry here and re-attached
  // after the grammar has admitted the visible settings.
  const { settings, versioned } = splitOpVersionedParams(step.op, step.params ?? {});

  if (step.type === 'minted-effect-add') {
    const parsed = parseAgentManageEffectV1({
      action: 'add',
      target: step.scope,
      ...(step.scope === 'layer' ? { layer: 'layer-1' } : {}),
      op: step.op,
      ...(Object.keys(settings).length > 0 ? { params: settings } : {}),
      ...(step.opacityBps !== undefined ? { opacityBps: step.opacityBps } : {}),
    });
    if (!parsed || parsed.action !== 'add') return 'invalid-minted-step';
    op = parsed.op;
    params = agentEffectParamsForNodeV1(parsed);
    opacityBps = parsed.opacityBps;
  } else {
    const parsed = parseAgentAddAdjustmentV1({
      action: 'add',
      target: step.scope,
      ...(step.scope === 'layer' ? { layer: 'layer-1' } : {}),
      op: step.op,
      params: settings,
      ...(step.opacityBps !== undefined ? { opacityBps: step.opacityBps } : {}),
    });
    if (!parsed) return 'invalid-minted-step';
    op = parsed.op;
    params = agentAdjustmentParamsForNodeV1(parsed);
    opacityBps = parsed.opacityBps;
  }

  const node = createAdjustmentNode(op);
  node.params = { ...node.params, ...params, ...versioned };
  node.opacity = (opacityBps ?? 10_000) / 10_000;

  if (step.scope === 'document') {
    const added = createAdjustmentLayer({
      name: step.type === 'minted-effect-add' ? 'Reviewed Agent Effect' : 'Reviewed Agent Adjustment',
      width: before.width,
      height: before.height,
      effects: [],
    });
    const stamped = stampAdjustmentArea(before, added, node);
    return stamped.ok ? { ...before, layers: [...before.layers, { ...added, effects: [stamped.node] }] } : 'target-incompatible';
  }

  const layer = activeLayerOf(before);
  if (!layer || layer.locked) return 'target-incompatible';
  if (layer.type !== 'raster' && layer.type !== 'group' && layer.type !== 'adjustment') return 'target-incompatible';
  const stamped = stampAdjustmentArea(before, layer, node);
  if (!stamped.ok) return 'target-incompatible';
  return {
    ...before,
    layers: before.layers.map((candidate) => candidate.id === layer.id ? { ...candidate, effects: [...candidate.effects, stamped.node] } : candidate),
  };
}

/**
 * Executes one minted step against the current (transient batch or active)
 * document. Callers hold the automation execution gate — this runs inside
 * `withAutomationRuntimeSession` or the Jobs-owned exclusive lane, the same
 * contract as every other recipe mutation step.
 */
export async function executeMintedRecipeStep(
  step: AutomationMintedRecipeStep,
  options: ExecuteMintedRecipeStepOptions = {},
): Promise<CanvasActionOutcome> {
  // Hoisted so the exact-store command graph stays on the reviewed first-use
  // side instead of being dragged into a precached chunk by this module's
  // static import. It is awaited before the `before` snapshot is taken, so the
  // optimistic-concurrency window the `expectedDocument` guard closes is not
  // widened by the fetch.
  const { executeExactAgentDocumentCommand } = await import('@/lib/automation/agent/execution/agentExactStoreCommand');
  const label = MINTED_STEP_LABELS[step.type];
  const before = useEditorStore.getState().document;
  if (!before) {
    throw new Error('Open or create a document before replaying a minted agent-run step.');
  }
  options.mutationAuthority?.assertActive();

  const exact = await executeExactAgentDocumentCommand<
    { readonly revisionBefore: number; readonly revisionAfter: number },
    'invalid-minted-step' | 'target-incompatible'
  >({
    expectedDocument: before,
    label,
    executionAuthority: AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.assertActive ? { assertActive: options.assertActive } : {}),
    ...(options.mutationAuthority ? { isolationToken: options.mutationAuthority.isolationToken } : {}),
    historyRecipeMintWitness: createExactHistoryRecipeMintWitnessV1(step, {
      parentRecipeDigest: options.recipeLineage?.parentRecipeDigest ?? null,
      parentRecipeId: options.recipeLineage?.parentRecipeId ?? null,
      producer: 'minted-recipe-replay',
      stepIndex: options.recipeLineage?.stepIndex ?? null,
    }, before),
    rejectionCodes: ['invalid-minted-step', 'target-incompatible'] as const,
    build: (current) => {
      const after = buildAfterDocument(current, step);
      if (typeof after === 'string') return { ok: false, code: after };
      return {
        ok: true,
        after,
        receipt: { revisionBefore: current.revision, revisionAfter: current.revision + 1 },
      };
    },
  });

  if (exact.code === 'committed') {
    return {
      documentRevisionBefore: exact.receipt?.revisionBefore ?? before.revision,
      documentRevisionAfter: exact.receipt?.revisionAfter ?? null,
      historyLabel: label,
      sideEffect: 'document',
      status: 'applied',
    };
  }
  if (exact.code === 'no-op') {
    return {
      documentRevisionBefore: before.revision,
      documentRevisionAfter: before.revision,
      historyLabel: label,
      reason: label + ' did not change the editor.',
      sideEffect: 'document',
      status: 'no-op',
    };
  }
  const reason = mintedStepFailureReason(exact.code, label);
  throw exact.code === 'target-incompatible' ? new StepDoesNotFitPhotoError(reason, STEP_DOES_NOT_FIT_COPY.layer) : new Error(reason);
}

export const STEP_DOES_NOT_FIT_COPY = Object.freeze({
  layer: 'The selected layer in this photo is locked or can’t take these steps.',
  already: 'This photo already has one of these changes, so it was left alone.',
  unchanged: 'These steps changed nothing in this photo, so it was left alone.',
});

/** One photo cannot take a step, proven before anything was committed: a project run skips that photo and goes on. */
export class StepDoesNotFitPhotoError extends Error {
  constructor(message: string, readonly skipReason: string) {
    super(message);
    this.name = 'StepDoesNotFitPhotoError';
  }
}

function mintedStepFailureReason(code: string, label: string): string {
  switch (code) {
    case 'invalid-minted-step':
      return label + ' was refused: the minted step no longer matches the closed reviewed-edit grammar.';
    case 'target-incompatible':
      return label + ' was refused: the target layer is locked, missing, or incompatible.';
    case 'cancelled':
      return label + ' was cancelled before it committed.';
    case 'document-missing':
    case 'document-changed':
      return label + ' was refused: the document changed before the reviewed values could replay.';
    default:
      return label + ' failed to commit (' + code + ').';
  }
}
