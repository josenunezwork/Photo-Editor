import { createAdjustmentNode } from '@/engine/ops/registry';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';

import {
  agentAdjustmentParamsForNodeV1,
  parseAgentAddAdjustmentV1,
  type AgentAddAdjustmentV1,
  type AgentAdjustmentDocumentBindingV1,
} from './agentAdjustment';
import { resolveAgentLayerHandleV1, type AgentLayerBindingV1 } from './agentDocumentGraph';
import { AutomationExecutionGate, automationExecutionGate } from './executionGate';
import { isExactAgentCommitWitnessV1 } from './agentCommitWitness';

export const AGENT_ADJUSTMENT_EXECUTION_CODES = [
  'committed',
  'document-missing',
  'document-changed',
  'revision-changed',
  'handle-invalid',
  'invalid-adjustment',
  'target-locked',
  'target-incompatible',
  'selection-active',
  'cancelled',
  'lock-unavailable',
  'commit-failed',
  'commit-state-uncertain',
] as const;

export type AgentAdjustmentExecutionCode = typeof AGENT_ADJUSTMENT_EXECUTION_CODES[number];

/** Deliberately contains no document/layer/node IDs, names, paths, or authority. */
export interface AgentAdjustmentExecutionReceiptV1 {
  readonly target: 'document' | 'layer';
  readonly op: AgentAddAdjustmentV1['op'];
  readonly revisionBefore: number;
  readonly revisionAfter: number;
}

export interface AgentAdjustmentExecutionResultV1 {
  readonly code: AgentAdjustmentExecutionCode;
  readonly receipt?: AgentAdjustmentExecutionReceiptV1;
}

export interface ExecuteAgentAddAdjustmentOptionsV1 {
  readonly expectedDocument?: Document;
  readonly gate?: AutomationExecutionGate;
  /** A run-owned fence (for example Stop/Clear) rechecked while holding the lock. */
  readonly assertActive?: () => boolean;
  /** Optional cancellation source for callers that already own an AbortController. */
  readonly signal?: AbortSignal;
}

function frozen<T extends object>(properties: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), properties)) as Readonly<T>;
}

function result(code: AgentAdjustmentExecutionCode, receipt?: AgentAdjustmentExecutionReceiptV1): AgentAdjustmentExecutionResultV1 {
  return frozen({ code, ...(receipt ? { receipt } : {}) });
}

/**
 * A truthy commit return is not proof that this particular mutation committed.
 * Keep the receipt boundary deliberately stricter than the store API: prove the
 * witness, the published document, and one adjacent history command all agree.
 */
function isExactCommitWitness(
  witness: DocumentCommitWitness | null | undefined,
  before: Document,
  after: Document,
  historyBefore: ReturnType<typeof useEditorStore.getState>['history'],
): witness is DocumentCommitWitness {
  return isExactAgentCommitWitnessV1({ witness, before, after, historyBefore, published: useEditorStore.getState().document, historyAfter: useEditorStore.getState().history, label: 'Add Agent Adjustment' });
}

/**
 * A malformed return or exception is not proof that the store did not publish.
 * The exact document and history identities captured immediately before the
 * store call are the only safe boundary for distinguishing a failed call from
 * a potentially committed one.
 */
function publicationMayHaveOccurred(
  before: Document,
  historyBefore: ReturnType<typeof useEditorStore.getState>['history'],
): boolean {
  try {
    const state = useEditorStore.getState();
    return state.document !== before || state.history !== historyBefore;
  } catch {
    return true;
  }
}

function resolvedDocumentBinding(document: Document, binding: AgentAdjustmentDocumentBindingV1 | unknown): AgentAdjustmentExecutionCode | null {
  try {
    if (!binding || typeof binding !== 'object' || Array.isArray(binding)) return 'document-changed';
    const source = binding as Record<string, unknown>;
    const prototype = Object.getPrototypeOf(source);
    if (prototype !== Object.prototype && prototype !== null || Object.getOwnPropertySymbols(source).length !== 0) return 'document-changed';
    const keys = Object.keys(source);
    if (keys.length !== 2 || !keys.includes('documentId') || !keys.includes('revision')) return 'document-changed';
    const documentId = Object.getOwnPropertyDescriptor(source, 'documentId');
    const revision = Object.getOwnPropertyDescriptor(source, 'revision');
    if (!documentId || !revision || !('value' in documentId) || !('value' in revision)) return 'document-changed';
    if (typeof documentId.value !== 'string' || documentId.value !== document.id) return 'document-changed';
    if (!Number.isSafeInteger(revision.value) || revision.value !== document.revision) return 'revision-changed';
    return null;
  } catch {
    return 'document-changed';
  }
}

function layerBindingForHandle(binding: AgentLayerBindingV1 | unknown, handle: string): Readonly<{ documentId: unknown; revision: unknown; handle: string }> | null {
  try {
    if (!binding || typeof binding !== 'object' || Array.isArray(binding)) return null;
    const source = binding as Record<string, unknown>;
    const prototype = Object.getPrototypeOf(source);
    if (prototype !== Object.prototype && prototype !== null || Object.getOwnPropertySymbols(source).length !== 0) return null;
    const keys = Object.keys(source);
    if (keys.length !== 3 || !keys.every((key) => ['documentId', 'revision', 'handle'].includes(key))) return null;
    const documentId = Object.getOwnPropertyDescriptor(source, 'documentId');
    const revision = Object.getOwnPropertyDescriptor(source, 'revision');
    const layer = Object.getOwnPropertyDescriptor(source, 'handle');
    if (!documentId || !revision || !layer || !('value' in documentId) || !('value' in revision) || !('value' in layer)) return null;
    // The opaque graph binding is authoritative. Never substitute a tool-call
    // handle here: doing so could retarget a stale or mismatched action.
    if (typeof layer.value !== 'string' || layer.value !== handle) return null;
    return frozen({ documentId: documentId.value, revision: revision.value, handle: layer.value });
  } catch {
    return null;
  }
}

function executionIsActive(options: ExecuteAgentAddAdjustmentOptionsV1): boolean {
  try {
    return !options.signal?.aborted && (options.assertActive?.() ?? true);
  } catch {
    return false;
  }
}

function targetLayer(document: Document, binding: AgentLayerBindingV1 | unknown, adjustment: AgentAddAdjustmentV1): Layer | AgentAdjustmentExecutionCode {
  if (adjustment.target !== 'layer') return 'target-incompatible';
  const safeBinding = layerBindingForHandle(binding, adjustment.layer!);
  if (!safeBinding) return 'handle-invalid';
  const resolved = resolveAgentLayerHandleV1(document, safeBinding);
  if (!resolved.ok) return resolved.reason;
  const layer = document.layers.find((entry) => entry.id === resolved.layerId);
  if (!layer) return 'handle-invalid';
  if (layer.locked) return 'target-locked';
  // Adjustment layers already model document/backdrop behavior; a V1 layer
  // target is only an opaque raster/group effect-stack target.
  if (layer.type !== 'raster' && layer.type !== 'group') return 'target-incompatible';
  return layer;
}

function buildAfterDocument(document: Document, binding: AgentLayerBindingV1 | unknown, adjustment: AgentAddAdjustmentV1): Document | AgentAdjustmentExecutionCode {
  const node = createAdjustmentNode(adjustment.op);
  node.params = { ...node.params, ...agentAdjustmentParamsForNodeV1(adjustment) };
  node.opacity = (adjustment.opacityBps ?? 10_000) / 10_000;
  if (adjustment.target === 'document') {
    const layer = createAdjustmentLayer({
      name: 'Agent ' + adjustment.op,
      width: document.width,
      height: document.height,
      effects: [node],
    });
    // `commitDocumentChange` owns the single revision bump. Adding a fresh
    // root adjustment cannot invalidate parentage/clipping of existing layers.
    return { ...document, layers: [...document.layers, layer] };
  }
  const target = targetLayer(document, binding, adjustment);
  if (typeof target === 'string') return target;
  return {
    ...document,
    layers: document.layers.map((layer) => layer.id === target.id ? { ...layer, effects: [...layer.effects, node] } : layer),
  };
}

/**
 * Commit exactly one non-destructive `add` adjustment after a Web-Lock-held,
 * identity-sensitive document and opaque-handle recheck. This never uses a
 * local fallback in a browser realm: unavailable coordination fails closed.
 */
export async function executeAgentAddAdjustmentV1(
  documentBinding: AgentAdjustmentDocumentBindingV1 | unknown,
  layerBinding: AgentLayerBindingV1 | unknown,
  input: unknown,
  options: ExecuteAgentAddAdjustmentOptionsV1 = {},
): Promise<AgentAdjustmentExecutionResultV1> {
  const adjustment = parseAgentAddAdjustmentV1(input);
  if (!adjustment) return result('invalid-adjustment');
  if (!executionIsActive(options)) return result('cancelled');
  const observed = useEditorStore.getState().document;
  if (!observed) return result('document-missing');
  if (options.expectedDocument && observed !== options.expectedDocument) return result('document-changed');
  const bindingFailure = resolvedDocumentBinding(observed, documentBinding);
  if (bindingFailure) return result(bindingFailure);
  if (adjustment.target === 'layer') {
    const preflight = targetLayer(observed, layerBinding, adjustment);
    if (typeof preflight === 'string') return result(preflight);
  }

  try {
    return await (options.gate ?? automationExecutionGate).runExclusive(() => {
      // This callback can have waited behind another automation operation.
      if (!executionIsActive(options)) return result('cancelled');
      const before = useEditorStore.getState().document;
      if (!before) return result('document-missing');
      // Object identity prevents ABA replacement from reusing an id/revision.
      if (before !== observed || (options.expectedDocument && before !== options.expectedDocument)) return result('document-changed');
      const currentBindingFailure = resolvedDocumentBinding(before, documentBinding);
      if (currentBindingFailure) return result(currentBindingFailure);
      // V1 adjustments have no immutable selection target. A live selection
      // would make a nominal document/layer adjustment change scope later as
      // the selection changes, so reject it at the final commit fence.
      if (before.selection !== null) return result('selection-active');
      if (adjustment.target === 'layer') {
        const currentTarget = targetLayer(before, layerBinding, adjustment);
        if (typeof currentTarget === 'string') return result(currentTarget);
      }
      const after = buildAfterDocument(before, layerBinding, adjustment);
      if (typeof after === 'string') return result(after);
      if (after === before) return result('commit-failed');
      let historyBefore: ReturnType<typeof useEditorStore.getState>['history'] | undefined;
      try {
        if (!executionIsActive(options)) return result('cancelled');
        historyBefore = useEditorStore.getState().history;
        const witness = useEditorStore.getState().commitDocumentChange('Add Agent Adjustment', before, after);
        if (!isExactCommitWitness(witness, before, after, historyBefore)) {
          return result(publicationMayHaveOccurred(before, historyBefore) ? 'commit-state-uncertain' : 'commit-failed');
        }
        return result('committed', frozen({
          target: adjustment.target,
          op: adjustment.op,
          revisionBefore: before.revision,
          revisionAfter: witness.revision,
        }));
      } catch {
        return result(historyBefore && publicationMayHaveOccurred(before, historyBefore) ? 'commit-state-uncertain' : 'commit-failed');
      }
    }, { signal: options.signal });
  } catch (error) {
    if (!executionIsActive(options)) return result('cancelled');
    return error instanceof Error && error.name === 'AbortError' ? result('cancelled') : result('lock-unavailable');
  }
}
