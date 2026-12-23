import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { createAdjustmentNode } from '@/engine/ops/registry';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';

import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { parseAgentManageLayerStackV1, type AgentManageLayerStackV1 } from './agentLayerStack';

export type AgentLayerAuthoringExecutionCodeV1 = 'committed' | 'cancelled' | 'document-changed' | 'invalid-input' | 'byte-admission-refused' | 'commit-failed';
export interface AgentLayerAuthoringExecutionReceiptV1 { readonly revisionBefore: number; readonly revisionAfter: number; }

function authoringAction(value: AgentManageLayerStackV1): value is Extract<AgentManageLayerStackV1, { action: 'add-layer' | 'add-adjustment-layer' }> {
  return value.action === 'add-layer' || value.action === 'add-adjustment-layer';
}

/** Pure byte-admission mirror for the store creation action, before it is invoked. */
export function agentLayerAuthoringByteAdmittedV1(document: Document, historyBytes: number, action: Extract<AgentManageLayerStackV1, { action: 'add-layer' | 'add-adjustment-layer' }>): boolean {
  // The store turns an active selection into the new layer's mask and clears it: mask bytes in, selection bytes out.
  const masked = action.action === 'add-adjustment-layer' && Boolean(document.selection?.bounds && useEditorStore.getState().resourceBridge);
  const layer = action.action === 'add-layer'
    ? createRasterLayer({ name: action.name ?? 'Layer', width: document.width, height: document.height })
    : { ...createAdjustmentLayer({ name: action.op, width: document.width, height: document.height, effects: [createAdjustmentNode(action.op)] }),
        hasMask: masked };
  return admitDocumentByteGrowth({ beforeDocument: document, afterDocument: { ...document, layers: [...document.layers, layer], ...(masked ? { selection: null } : {}) }, historyBytes }).admitted;
}

/** Calls the existing store creation verbs only after exact document and byte-admission fences hold. */
export async function executeAgentLayerAuthoringV1(input: unknown, options: { readonly expectedDocument: Document; readonly signal?: AbortSignal; readonly assertActive: () => boolean; readonly onCheckedDocumentSuccessor?: (successor: Document) => void; }): Promise<{ readonly code: AgentLayerAuthoringExecutionCodeV1; readonly receipt?: AgentLayerAuthoringExecutionReceiptV1 }> {
  const action = parseAgentManageLayerStackV1(input);
  if (!action || !authoringAction(action)) return { code: 'invalid-input' };
  if (!options.assertActive()) return { code: 'cancelled' };
  let executionStarted = false;
  try {
    return await automationExecutionGate.runExclusive(() => {
      executionStarted = true;
      const state = useEditorStore.getState();
      const before = state.document;
      const historyBefore = state.history;
      if (!before || before !== options.expectedDocument || !options.assertActive()) return { code: !options.assertActive() ? 'cancelled' as const : 'document-changed' as const };
      if (!agentLayerAuthoringByteAdmittedV1(before, historyBefore.estimatedMemoryBytes, action)) return { code: 'byte-admission-refused' as const };
      if (action.action === 'add-layer') state.addLayer(action.name === undefined ? undefined : { name: action.name });
      else state.addAdjustmentLayer(action.op);
      const afterState = useEditorStore.getState();
      const after = afterState.document;
      if (!after || after.id !== before.id || after.revision !== before.revision + 1 || afterState.history === historyBefore || !commandPublishedForDocument(after)) return { code: 'commit-failed' as const };
      // Notify inside the native publication boundary, before the Web Lock or
      // this async executor yields. A later store read could be an external edit.
      const revisionAfter = after.revision;
      try { options.onCheckedDocumentSuccessor?.(after); } catch { /* the proven publication remains committed */ }
      return { code: 'committed' as const, receipt: { revisionBefore: before.revision, revisionAfter } };
    }, { signal: options.signal });
  } catch {
    if (!executionStarted && options.signal?.aborted) return { code: 'cancelled' };
    return { code: 'commit-failed' };
  }
}
