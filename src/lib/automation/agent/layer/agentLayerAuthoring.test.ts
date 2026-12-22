import { beforeEach, describe, expect, it, vi } from 'vitest';

import { classifyAgentExecutionCall } from '@/lib/automation/agent/agentExecutionPolicy';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { automationEditorStatus, type AutomationEditorStatusInput } from '@/lib/automation/recipe/status';
import { DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

import { agentLayerAuthoringByteAdmittedV1, executeAgentLayerAuthoringV1 } from './agentLayerAuthoringExecution';
import { executeAgentAddAdjustmentV1 } from './agentAdjustmentExecution';

function document() {
  const layer = createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8 });
  return createDocument({ id: 'doc-1', name: 'Document', width: 8, height: 8, layers: [layer], activeLayerId: 'base' });
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ documentByteAdmissionWarning: null, resourceBridge: null });
});

describe('agent layer authoring over a selection', () => {
  it('counts the mask an active selection adds to a new adjustment layer', () => {
    const before = { ...document(), selection: createFullSelection(8, 8) };
    const historyBytes = DOCUMENT_BYTE_ADMISSION_CEILING_BYTES
      - estimateDocumentRetainedBytes({ ...before, layers: [...before.layers, createAdjustmentLayer({ name: 'x', width: 8, height: 8, effects: [] })] });
    const action = { action: 'add-adjustment-layer', op: 'exposure' } as const;
    expect(agentLayerAuthoringByteAdmittedV1(before, historyBytes, action)).toBe(true);
    useEditorStore.setState({ resourceBridge: {} as LayerResourceBridge });
    expect(agentLayerAuthoringByteAdmittedV1(before, historyBytes, action)).toBe(false);
  });

  it('commits an adjustment over a selection, and a later step meant for that area never runs on the whole photo', async () => {
    const before = { ...document(), selection: createFullSelection(8, 8) };
    useEditorStore.getState().setDocument(before);
    useEditorStore.setState({ resourceBridge: { createMask: vi.fn(), uploadMask: vi.fn(), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    await expect(executeAgentLayerAuthoringV1({ action: 'add-adjustment-layer', op: 'exposure' }, { expectedDocument: before, assertActive: () => true })).resolves.toMatchObject({ code: 'committed' });
    const after = useEditorStore.getState().document!;
    expect(after.selection).toBeNull();
    expect(after.layers.at(-1)).toMatchObject({ type: 'adjustment', hasMask: true });

    // A step reviewed while the area was selected is bound to that revision.
    const adjustment = { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.2 } } as const;
    await expect(executeAgentAddAdjustmentV1({ documentId: before.id, revision: before.revision }, null, adjustment, {
      gate: new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'agent-authoring-test' }),
    })).resolves.toEqual({ code: 'revision-changed' });
    expect(useEditorStore.getState().document).toBe(after);

    // A step proposed afresh still needs a goal that says the whole photo.
    const status = automationEditorStatus(useEditorStore.getState() as unknown as AutomationEditorStatusInput);
    const effect = { action: 'add', target: 'document', op: 'vibrance', params: { vibrance: 0.2 } } as const;
    const classify = (goal: string, name = 'gimpshop.add_adjustment', plan = false) => classifyAgentExecutionCall(
      { name, arguments: name === 'gimpshop.add_adjustment' ? adjustment : effect },
      { status, basedOnStatus: status, goal, ...(plan ? { approvedPlanStep: { tool: name as 'gimpshop.manage_effect', targetKind: 'document', operation: name === 'gimpshop.add_adjustment' ? 'exposure' : 'vibrance' } } : {}) },
    ).disposition;
    expect(classify('Add an exposure adjustment with exposure 0.2 stops to the whole photo.')).toBe('reversible-recipe-auto-executable');
    for (const area of ['the selection', 'the selected area', 'the selected area of the whole photo', 'the selected sky']) {
      expect(classify(`Add an exposure adjustment with exposure 0.2 stops to ${area}.`), area).not.toBe('reversible-recipe-auto-executable');
      for (const name of ['gimpshop.add_adjustment', 'gimpshop.manage_effect']) {
        expect(classify('Brighten the photo.', name, true), name).toBe('reversible-recipe-auto-executable');
        expect(classify(`Brighten ${area}.`, name, true), `${name}: ${area}`).not.toBe('reversible-recipe-auto-executable');
      }
    }
  });
});
