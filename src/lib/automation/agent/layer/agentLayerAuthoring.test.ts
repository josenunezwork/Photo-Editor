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
import { parseAgentManageLayerStackV1 } from './agentLayerStack';

function document() {
  const layer = createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8 });
  return createDocument({ id: 'doc-1', name: 'Document', width: 8, height: 8, layers: [layer], activeLayerId: 'base' });
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ documentByteAdmissionWarning: null, resourceBridge: null });
});

describe('agent layer authoring', () => {
  it('parses only the bounded authoring DTOs', () => {
    expect(parseAgentManageLayerStackV1({ action: 'add-layer', name: 'Retouch' })).toMatchObject({ action: 'add-layer', name: 'Retouch' });
    expect(parseAgentManageLayerStackV1({ action: 'add-adjustment-layer', op: 'exposure' })).toMatchObject({ action: 'add-adjustment-layer', op: 'exposure' });
    expect(parseAgentManageLayerStackV1({ action: 'add-layer', name: 'Retouch', fill: 'foreground' })).toBeNull();
    expect(parseAgentManageLayerStackV1({ action: 'add-adjustment-layer', op: 'curves' })).toBeNull();
    expect(parseAgentManageLayerStackV1({ action: 'add-layer', name: 'Bad\u0000name' })).toBeNull();
    expect(parseAgentManageLayerStackV1({ action: 'add-layer', name: 'Bad\u200bname' })).toBeNull();
    expect(parseAgentManageLayerStackV1(Object.assign(Object.create({ action: 'add-layer' }), { name: 'Retouch' }))).toBeNull();
  });

  it('rejects missing or stale documents before dispatch', async () => {
    const before = document();
    const history = useEditorStore.getState().history;
    await expect(executeAgentLayerAuthoringV1({ action: 'add-layer' }, { expectedDocument: before, assertActive: () => true })).resolves.toMatchObject({ code: 'document-changed' });
    expect(useEditorStore.getState().history).toBe(history);
    useEditorStore.getState().setDocument(before);
    const staleHistory = useEditorStore.getState().history;
    await expect(executeAgentLayerAuthoringV1({ action: 'add-layer' }, { expectedDocument: { ...before }, assertActive: () => true })).resolves.toMatchObject({ code: 'document-changed' });
    expect(useEditorStore.getState().history).toBe(staleHistory);
  });

  it('refuses raster-layer byte admission before dispatching the store action', async () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 16384, height: 8192 });
    const before = createDocument({ id: 'ceiling', name: 'Ceiling', width: 16384, height: 8192, layers: [base], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(before);
    const history = useEditorStore.getState().history;
    await expect(executeAgentLayerAuthoringV1({ action: 'add-layer' }, { expectedDocument: before, assertActive: () => true })).resolves.toMatchObject({ code: 'byte-admission-refused' });
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history).toBe(history);
  });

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

  it('uses the real store history path for both layer types', async () => {
    const rasterBefore = document();
    useEditorStore.getState().setDocument(rasterBefore);
    await expect(executeAgentLayerAuthoringV1({ action: 'add-layer', name: 'Retouch' }, { expectedDocument: rasterBefore, assertActive: () => true })).resolves.toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);

    const adjustmentBefore = useEditorStore.getState().document!;
    await expect(executeAgentLayerAuthoringV1({ action: 'add-adjustment-layer', op: 'exposure' }, { expectedDocument: adjustmentBefore, assertActive: () => true })).resolves.toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.type === 'adjustment')).toBe(true);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.type === 'adjustment')).toBe(false);
  });

  it('reports a native authoring failure after the gate callback starts', async () => {
    const before = document();
    useEditorStore.getState().setDocument(before);
    const authoring = vi.spyOn(useEditorStore.getState(), 'addLayer').mockImplementation(() => {
      throw new Error('native authoring failed');
    });
    try {
      await expect(executeAgentLayerAuthoringV1(
        { action: 'add-layer' },
        { expectedDocument: before, assertActive: () => true },
      )).resolves.toEqual({ code: 'commit-failed' });
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    } finally {
      authoring.mockRestore();
    }
  });

  it('treats a pre-aborted signal as cancelled before the gate callback starts', async () => {
    const before = document();
    useEditorStore.getState().setDocument(before);
    const controller = new AbortController();
    controller.abort(new Error('operator stopped this run'));

    await expect(executeAgentLayerAuthoringV1(
      { action: 'add-layer' },
      { expectedDocument: before, signal: controller.signal, assertActive: () => true },
    )).resolves.toEqual({ code: 'cancelled' });
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('keeps a published commit when Stop arrives from its publication callback', async () => {
    const before = document();
    useEditorStore.getState().setDocument(before);
    const controller = new AbortController();

    await expect(executeAgentLayerAuthoringV1(
      { action: 'add-layer' },
      {
        expectedDocument: before,
        signal: controller.signal,
        assertActive: () => !controller.signal.aborted,
        onCheckedDocumentSuccessor: () => controller.abort(new Error('operator stopped this run')),
      },
    )).resolves.toMatchObject({
      code: 'committed',
      receipt: { revisionBefore: before.revision, revisionAfter: before.revision + 1 },
    });
    expect(controller.signal.aborted).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });
});
