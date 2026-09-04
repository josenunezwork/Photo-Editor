/**
 * CR6 Cut A — the private staging/execution adapter for the three Look fixes
 * (`.codex/cr6-marks-on-the-photo.md` §3.8, ADR 0072 decisions 4 and 5).
 *
 * This is deliberately NOT a generic command escape hatch. It admits exactly
 * three closed action ids, reproduces the shipped store transform against one
 * exact bound source, and publishes the already-staged model through the exact
 * agent command path so the edit lands with a commit witness and a mutation
 * checkpoint — which the shipped `applyAutoLevels` / `applyAutoContrast` /
 * `applyAutoWhiteBalance` commands do not mint, because they publish their own
 * history command directly.
 *
 * `editorStore.ts` is read-only reference for this lane: `buildAutoNode` and
 * `appendConfiguredNode` are non-exported closures inside the store, so there
 * is no primitive to reuse. The three steps below reproduce them, and the
 * equivalence with the shipped commands is asserted by a test rather than
 * assumed (§10 criterion 6).
 *
 * The two guards this module exists for are layered on purpose and BOTH are
 * load-bearing (§11 arm B): the staged binding must still describe the exact
 * live source, and the recaptured parameters must fingerprint identically to
 * the ones the operator auditioned. Either alone would let the other's failure
 * through.
 */
import { autoContrastMap, autoLevelsMap, autoWhiteBalanceGains } from '@/lib/autoEnhance';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { updateLayer, type Document } from '@/model/Document';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { HistogramData } from '@/model/Histogram';
import type { Layer } from '@/model/Layer';
import type { Command, HistoryState } from '@/state/history';
import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson } from '@/lib/automation/core/index';
import {
  fingerprintAgentOutcomeExpectationV1,
  type AgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentLookFindingV1, AgentLookFixIdV1 } from '@/lib/automation/agent/agentLookFinding';
import {
  captureAgentMutationCheckpoint,
  type AgentMutationCheckpoint,
} from '@/lib/automation/agent/run/agentMutationCheckpoint';
import { executeExactAgentDocumentCommand } from './agentExactStoreCommand';

export const AGENT_LOOK_STAGED_FIX_V1 = 'agent-look-staged-fix-v1' as const;
export const AGENT_LOOK_FINGERPRINT_DOMAIN = 'gimpshop.agent-look-parameters.v1';

/** The exact History labels the shipped store commands use. Never widened. */
export const AGENT_LOOK_COMMAND_LABELS: Readonly<Record<AgentLookFixIdV1, string>> = Object.freeze({
  'editor.image.auto-levels': 'Auto Levels',
  'editor.image.auto-contrast': 'Auto Contrast',
  'editor.image.auto-white-balance': 'Auto White Balance',
});

/**
 * Everything one Look operation is bound to. Object identity, not id/revision
 * equality: a tab A → B → A restoration can hand back a `Document` carrying
 * the old id and revision, and `documentReplacementEpoch` plus
 * `operationGeneration` close that hole.
 */
export interface AgentLookSourceBindingV1 {
  readonly activeTabId: string;
  readonly sourceDocument: Document;
  readonly sourceHistory: HistoryState;
  readonly documentReplacementEpoch: number;
  readonly documentId: string;
  readonly revision: number;
  readonly activeLayerId: string;
  readonly width: number;
  readonly height: number;
  readonly resourceBridge: object;
  readonly compositorGeneration: number;
  readonly operationGeneration: number;
}

export interface AgentLookStagedFixV1 {
  readonly version: typeof AGENT_LOOK_STAGED_FIX_V1;
  readonly finding: AgentLookFindingV1;
  readonly binding: AgentLookSourceBindingV1;
  /** The one revision-neutral model both the audition and the commit use. */
  readonly afterDocument: Document;
  readonly nodeId: string;
  readonly parameterFingerprint: string;
  readonly expectationFingerprint: string;
  readonly actionDigest: string;
  readonly ownerToken: object;
  readonly publicationGeneration: number;
}

export type AgentLookStageRefusalV1 =
  | 'stale-source'
  | 'layer-missing'
  | 'histogram-unavailable'
  | 'histogram-empty'
  | 'model-rejected';

export type AgentLookStageResultV1 =
  | Readonly<{ ok: true; staged: AgentLookStagedFixV1 }>
  | Readonly<{ ok: false; reason: AgentLookStageRefusalV1 }>;

export type AgentLookCommitCodeV1 =
  | 'committed'
  | 'stale-source'
  | 'parameter-drift'
  | 'histogram-unavailable'
  | 'lock-unavailable'
  | 'refused'
  | 'commit-state-uncertain';

export type AgentLookCommitResultV1 =
  | Readonly<{
      code: 'committed';
      checkpoint: AgentMutationCheckpoint;
      revisionBefore: number;
      revisionAfter: number;
      beforeDocument: Document;
      afterDocument: Document;
      nodeId: string;
    }>
  | Readonly<{ code: Exclude<AgentLookCommitCodeV1, 'committed'> }>;

/** The narrow store surface this adapter reads. Injected so it stays testable. */
export interface AgentLookExecutionStateV1 {
  readonly document: Document | null;
  readonly history: HistoryState;
}

export interface AgentLookExecutionPortsV1 {
  readonly getState: () => AgentLookExecutionStateV1;
  readonly captureHistogram: (layer: Layer) => HistogramData | null;
  /** The command object the store tied to the published document. */
  readonly commandForDocument: (document: Document | null) => Command | null;
  /** Everything outside the document model that can invalidate the binding. */
  readonly bindingIsLive: (binding: AgentLookSourceBindingV1) => boolean;
  readonly assertActive?: () => boolean;
}

function activeLayerFor(document: Document, layerId: string): Layer | null {
  if (document.activeLayerId !== layerId) return null;
  return document.layers.find((layer) => layer.id === layerId) ?? null;
}

/**
 * The live-binding predicate (§3.5). Exact objects first, then the identity
 * fields, then the caller's out-of-model generations.
 *
 * This is one of the two guards §11 arm B neutralises together. Weakening it
 * alone is survivable only because the fingerprint check below still refuses —
 * which is exactly why the mutation script removes both.
 */
export function agentLookBindingIsExactV1(
  binding: AgentLookSourceBindingV1,
  ports: Pick<AgentLookExecutionPortsV1, 'getState' | 'bindingIsLive'>,
): boolean {
  try {
    const state = ports.getState();
    const document = state.document;
    if (!document) return false;
    if (document !== binding.sourceDocument) return false;
    if (state.history !== binding.sourceHistory) return false;
    if (document.id !== binding.documentId || document.revision !== binding.revision) return false;
    if (document.width !== binding.width || document.height !== binding.height) return false;
    if (document.activeLayerId !== binding.activeLayerId) return false;
    return ports.bindingIsLive(binding);
  } catch {
    return false;
  }
}

/**
 * Builds the node exactly as `editorStore.ts:4285-4310` builds it, from the
 * histogram the shipped command would have captured.
 *
 * The node is created ONCE per staging and its generated id is retained, so
 * the audition and the publication can never describe different documents.
 */
function buildLookNode(actionId: AgentLookFixIdV1, histogram: HistogramData): AdjustmentNode {
  if (actionId === 'editor.image.auto-white-balance') {
    const node = createAdjustmentNode('channel-mixer');
    const gains = autoWhiteBalanceGains(histogram);
    node.params = { ...node.params, rr: gains.rr, gg: gains.gg, bb: gains.bb };
    return node;
  }
  const node = createAdjustmentNode('levels');
  node.params = {
    ...node.params,
    levels: actionId === 'editor.image.auto-levels' ? autoLevelsMap(histogram) : autoContrastMap(histogram),
  };
  return node;
}

/**
 * The canonical parameter fingerprint the audition and the commit compare on.
 *
 * It covers the action, the node type and every derived parameter — and
 * deliberately NOT the generated node id, which is per-staging identity rather
 * than a value the operator saw.
 */
export async function fingerprintAgentLookParametersV1(
  actionId: AgentLookFixIdV1,
  node: AdjustmentNode,
): Promise<string> {
  return digestCanonicalJson(
    { actionId, params: JSON.parse(JSON.stringify(node.params)) as unknown, type: node.type },
    AUTOMATION_CORE_BUDGETS.parser,
    { domain: AGENT_LOOK_FINGERPRINT_DOMAIN },
  );
}

/**
 * Stages one revision-neutral correction (§3.8).
 *
 * `updateLayer` bumps the revision through `replaceLayers`, and the exact
 * executor's canonical-after predicate requires the staged model to carry the
 * SOURCE revision — the store owns the N → N+1 increment. Restoring the source
 * revision here is what makes the same object valid both as CR1's speculative
 * frame and as the exact publication's planned model.
 */
export async function stageAgentLookFixV1(
  finding: AgentLookFindingV1,
  binding: AgentLookSourceBindingV1,
  ports: AgentLookExecutionPortsV1,
  publicationGeneration: number,
): Promise<AgentLookStageResultV1> {
  const refuse = (reason: AgentLookStageRefusalV1): AgentLookStageResultV1 => Object.freeze({ ok: false as const, reason });
  if (!agentLookBindingIsExactV1(binding, ports)) return refuse('stale-source');
  const layer = activeLayerFor(binding.sourceDocument, binding.activeLayerId);
  if (!layer || layer.type === 'group') return refuse('layer-missing');

  let histogram: HistogramData | null;
  try { histogram = ports.captureHistogram(layer); } catch { return refuse('histogram-unavailable'); }
  // The store refuses in exactly this order and performs no document or
  // History work when it does (editorStore.ts:2013-2029).
  if (!histogram) return refuse('histogram-unavailable');
  if (histogram.sampleCount === 0) return refuse('histogram-empty');

  const node = buildLookNode(finding.actionId, histogram);
  const bumped = updateLayer(binding.sourceDocument, layer.id, (current) => ({
    ...current,
    effects: [...current.effects, node],
  }));
  if (bumped === binding.sourceDocument) return refuse('model-rejected');
  const afterDocument: Document = { ...bumped, revision: binding.sourceDocument.revision };

  const parameterFingerprint = await fingerprintAgentLookParametersV1(finding.actionId, node);
  const expectationFingerprint = await fingerprintAgentOutcomeExpectationV1(finding.expectation);
  const actionDigest = await digestCanonicalJson(
    {
      actionId: finding.actionId,
      documentId: binding.documentId,
      findingId: finding.id,
      parameterFingerprint,
      publicationGeneration,
      revision: binding.revision,
    },
    AUTOMATION_CORE_BUDGETS.parser,
    { domain: AGENT_LOOK_FINGERPRINT_DOMAIN },
  );
  // The staging round-trips through `await`, so the source may have moved
  // under it. Re-fence before publishing anything to the canvas.
  if (!agentLookBindingIsExactV1(binding, ports)) return refuse('stale-source');

  return Object.freeze({
    ok: true as const,
    staged: Object.freeze({
      version: AGENT_LOOK_STAGED_FIX_V1,
      finding,
      binding,
      afterDocument,
      nodeId: node.id,
      parameterFingerprint,
      expectationFingerprint,
      actionDigest,
      ownerToken: Object.freeze({}),
      publicationGeneration,
    }),
  });
}

/**
 * The one explicit human activation (ADR 0072 decision 5).
 *
 * It reacquires the automation execution lock through the exact executor,
 * revalidates the binding, recaptures the histogram, rederives the parameters
 * and refuses unless the canonical fingerprint still equals the one the
 * operator auditioned. Drift never commits a different correction than the one
 * that was shown.
 *
 * Once publication may have happened, nothing is retried and nothing is
 * automatically undone: `commit-state-uncertain` is a terminal answer.
 */
export async function commitAgentLookFixV1(
  staged: AgentLookStagedFixV1,
  ports: AgentLookExecutionPortsV1,
  expectation: AgentOutcomeExpectationV1,
): Promise<AgentLookCommitResultV1> {
  const refuse = (code: Exclude<AgentLookCommitCodeV1, 'committed'>): AgentLookCommitResultV1 => Object.freeze({ code });
  if (!agentLookBindingIsExactV1(staged.binding, ports)) return refuse('stale-source');
  if (await fingerprintAgentOutcomeExpectationV1(expectation) !== staged.expectationFingerprint) return refuse('parameter-drift');

  const before = staged.binding.sourceDocument;
  const historyBefore = ports.getState().history;
  const layer = activeLayerFor(before, staged.binding.activeLayerId);
  if (!layer || layer.type === 'group') return refuse('stale-source');

  let recaptured: HistogramData | null;
  try { recaptured = ports.captureHistogram(layer); } catch { return refuse('histogram-unavailable'); }
  if (!recaptured || recaptured.sampleCount === 0) return refuse('histogram-unavailable');
  const rederived = buildLookNode(staged.finding.actionId, recaptured);
  if (await fingerprintAgentLookParametersV1(staged.finding.actionId, rederived) !== staged.parameterFingerprint) {
    return refuse('parameter-drift');
  }
  if (!agentLookBindingIsExactV1(staged.binding, ports)) return refuse('stale-source');

  const outcome = await executeExactAgentDocumentCommand<{ readonly nodeId: string }>({
    assertActive: () => ports.assertActive?.() !== false && agentLookBindingIsExactV1(staged.binding, ports),
    // The already-staged model, by identity. Rebuilding it here would publish
    // a document the operator never saw (§12 risk 6).
    build: (current) => current === before
      ? Object.freeze({ ok: true as const, after: staged.afterDocument, receipt: { nodeId: staged.nodeId } })
      : Object.freeze({ ok: false as const, code: 'plan-rejected' as const }),
    expectedDocument: before,
    label: AGENT_LOOK_COMMAND_LABELS[staged.finding.actionId],
  });

  if (outcome.code === 'commit-state-uncertain') return refuse('commit-state-uncertain');
  if (outcome.code === 'lock-unavailable') return refuse('lock-unavailable');
  if (outcome.code !== 'committed') return refuse(outcome.code === 'document-changed' ? 'stale-source' : 'refused');

  const state = ports.getState();
  const published = state.document;
  if (!published || published.id !== before.id || published.revision !== before.revision + 1) {
    return refuse('commit-state-uncertain');
  }
  const expectedCommand = ports.commandForDocument(published);
  const undoStack = state.history.undoStack;
  if (!expectedCommand || undoStack[undoStack.length - 1] !== expectedCommand) return refuse('commit-state-uncertain');
  const captured = captureAgentMutationCheckpoint({
    actionDigest: staged.actionDigest,
    afterDocument: published,
    beforeDocument: before,
    beforeHistory: historyBefore,
    expectedCommand,
    state,
  });
  if (!captured.ok) return refuse('commit-state-uncertain');

  return Object.freeze({
    code: 'committed' as const,
    checkpoint: captured.checkpoint,
    revisionBefore: before.revision,
    revisionAfter: published.revision,
    beforeDocument: before,
    afterDocument: published,
    nodeId: staged.nodeId,
  });
}
