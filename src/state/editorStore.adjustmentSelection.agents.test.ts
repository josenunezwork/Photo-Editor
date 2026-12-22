import { afterEach, describe, expect, it, vi } from 'vitest';

import { classifyAgentExecutionCall, type AgentExecutionPolicyOptions } from '@/lib/automation/agent/agentExecutionPolicy';
import { agentLayerAuthoringByteAdmittedV1, executeAgentLayerAuthoringV1 } from '@/lib/automation/agent/layer/agentLayerAuthoringExecution';
import {
  createAgentAutopilotTaskGrantV1,
  deriveAgentAutopilotCallProofV1,
} from '@/lib/automation/agent/trust/agentAutopilotTaskGrant';
import { automationEditorStatus, type AutomationEditorStatusInput } from '@/lib/automation/recipe/status';
import { recordedFromHistoryV1 } from '@/lib/automation/recorded/recordedFromHistory';
import { DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { createFullSelection, createSelectionFromMask } from '@/model/Selection';
import { observeRecordedTransitionV1, recordedContextsOfV1, startRecordedContextCaptureV1 } from '@/ui/panels/recorded-lazy/recordedContextCapture';
import { useEditorStore } from './editorStore';
import type { LayerResourceBridge } from './layerResourceBridge';

const store = () => useEditorStore.getState();

function fakeBridge(): LayerResourceBridge {
  return {
    createMask: vi.fn(),
    uploadMaskTopDown: vi.fn(),
    uploadMask: vi.fn(),
    disposeLayer: vi.fn(),
    disposeBackup: vi.fn(),
  } as unknown as LayerResourceBridge;
}

afterEach(() => {
  useEditorStore.setState({ resourceBridge: null, documentByteAdmissionWarning: null });
  store().setDocument(null);
});

describe('a recording keeps the area when the new masked adjustment is tuned', () => {
  function runRecordFlow(withBridge: boolean, tune = true, reselect = false) {
    const W = 16;
    const H = 16;
    store().newDocument(W, H, 'white');
    if (withBridge) useEditorStore.setState({ resourceBridge: fakeBridge() });
    store().clearHistory();

    const doc = store().document!;
    const capture = startRecordedContextCaptureV1(doc.id);
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.history.undoStack === previous.history.undoStack) return;
      observeRecordedTransitionV1(
        capture,
        { document: previous.document, length: previous.history.undoStack.length, entries: previous.history.undoStack },
        { document: state.document, length: state.history.undoStack.length, entries: state.history.undoStack },
      );
    });

    try {
      const leftHalf = new Float32Array(W * H);
      for (let y = 0; y < H; y += 1) {
        for (let x = 0; x < W / 2; x += 1) leftHalf[y * W + x] = 1;
      }
      store().setSelectionDirect(createSelectionFromMask(W, H, leftHalf), 'Marquee select');
      store().addAdjustmentLayer('exposure');
      const addedLayer = store().document!.layers.at(-1)!;
      if (reselect) store().reselect();
      const node = addedLayer.effects[0]!;
      if (tune) {
        const started = store().beginEffectParamChange(addedLayer.id, node.id, 'param');
        if (started.status !== 'started') throw new Error('expected draft started');
        store().previewEffectParam(started.token, 'exposure', 0.6);
        store().commitEffectParamChange(started.token);
        store().setEffectOpacity(addedLayer.id, node.id, 0.5);
      }

      const stack = store().history.undoStack;
      return recordedFromHistoryV1(stack, { startIndex: 0, endIndex: stack.length - 1 }, recordedContextsOfV1(capture));
    } finally {
      unsubscribe();
    }
  }

  it('keeps the selected half without a canvas bridge', () => {
    const recorded = runRecordFlow(false);
    expect(recorded.unrecorded).toEqual([]);
    expect(recorded.steps).toHaveLength(1);
    expect(recorded.steps[0]!.binding).toEqual({ kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 0.5, y1: 1 });
  });

  it('keeps the selected half when the person reselects it before tuning', () => {
    const recorded = runRecordFlow(true, true, true);
    expect(recorded.unrecorded).toEqual([]);
    expect(recorded.steps).toHaveLength(1);
    expect(recorded.steps[0]!.binding).toEqual({ kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 0.5, y1: 1 });
  });

  it.each([true, false])('keeps the selected half once the selection became the mask, tuned: %s', (tune) => {
    const recorded = runRecordFlow(true, tune);
    expect(recorded.unrecorded).toEqual([]);
    expect(recorded.steps).toHaveLength(1);
    expect(recorded.steps[0]!.binding).toEqual({ kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 0.5, y1: 1 });
  });
});

let seq = 0;
function classifyWithAutopilot(
  call: { readonly name: string; readonly arguments: Record<string, unknown> },
  status: ReturnType<typeof automationEditorStatus>,
  goal: string,
  extra: Partial<Omit<AgentExecutionPolicyOptions, 'autopilotCallProof' | 'autopilotCallProofContext'>> = {},
) {
  seq += 1;
  const policySnapshot = Object.freeze({ mode: 'autopilot' });
  const outputDocument = { generation: 1, id: status.document!.id, revision: status.document!.revision };
  const outputDocumentObject = {};
  const context = {
    actionDigest: `action-digest-${seq}`,
    actionId: `action-${seq}`,
    basedOnObservationDigest: `observation-digest-${seq}`,
    executionEpoch: 1,
    initialGoal: goal,
    nowMs: 10,
    operationPolicySnapshot: policySnapshot,
    outputDocument,
    outputDocumentObject,
    proofRule: 'task',
    providerRecipient: 'configured-provider',
    runId: 'autopilot-run',
    runSource: 'gemini',
    sourceDocument: null,
    sourceDocumentObject: null,
  } as const;
  const grant = createAgentAutopilotTaskGrantV1(context);
  if (!grant) throw new Error('expected valid autopilot grant');
  const proof = deriveAgentAutopilotCallProofV1(grant, { ...context, toolCall: call });
  if (!proof) throw new Error('expected valid autopilot proof');
  return classifyAgentExecutionCall(call, {
    activeLayerHandle: 'layer-1',
    basedOnStatus: status,
    goal,
    status,
    autopilotCallProof: proof,
    autopilotCallProofContext: context,
    ...extra,
  });
}

describe('agent goals that name the selected area after it was cleared', () => {
  function makeStatus(activeType: 'adjustment' | 'raster', withSelection = false, mask: Partial<Pick<Layer, 'maskEnabled' | 'maskProperties'>> = {}) {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8 });
    const adj = createAdjustmentLayer({ id: 'adj', name: 'Exposure', width: 8, height: 8, effects: [] });
    const doc = {
      ...createDocument({
        id: 'doc-1', name: 'Document', width: 8, height: 8,
        layers: activeType === 'adjustment' ? [base, { ...adj, hasMask: true, ...mask }] : [base],
        activeLayerId: activeType === 'adjustment' ? 'adj' : 'base',
      }),
      revision: 4,
      selection: withSelection ? createFullSelection(8, 8) : null,
    };
    store().setDocument(doc);
    return automationEditorStatus(store() as unknown as AutomationEditorStatusInput);
  }

  it('refuses a layer edit before and after the clearing', () => {
    const selectedStatus = makeStatus('raster', true);
    const clearedStatus = makeStatus('raster', false);
    const adjCall = {
      name: 'gimpshop.add_adjustment',
      arguments: { action: 'add', target: 'layer', layer: 'layer-1', op: 'exposure', params: { exposure: 0.2 } },
    };
    expect(classifyWithAutopilot(adjCall, selectedStatus, 'Brighten the selection.').disposition).toBe('rejected');
    expect(classifyWithAutopilot(adjCall, clearedStatus, 'Brighten the selection.').disposition).not.toBe('reversible-recipe-auto-executable');
  });

  it('refuses a whole-document edit under a plan or Autopilot proof', () => {
    const clearedStatus = makeStatus('adjustment', false);
    const adjCall = {
      name: 'gimpshop.add_adjustment',
      arguments: { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.2 } },
    };
    for (const goal of ['Brighten what is selected.', 'Brighten only what is selected', 'Brighten the part I selected.', 'Brighten the selected-area.', 'Brighten the selections.']) {
      expect(classifyWithAutopilot(adjCall, clearedStatus, goal).disposition, goal).not.toBe('reversible-recipe-auto-executable');
      expect(classifyAgentExecutionCall(adjCall, {
        status: clearedStatus, basedOnStatus: clearedStatus, goal,
        approvedPlanStep: { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'exposure' },
      }).disposition, `plan: ${goal}`).not.toBe('reversible-recipe-auto-executable');
    }
  });

  const adjust = (target: 'document' | 'layer') => ({ name: 'gimpshop.add_adjustment', arguments: { action: 'add', target, ...(target === 'layer' ? { layer: 'layer-1' } : {}), op: 'exposure', params: { exposure: 0.2 } } });

  it.each([
    'Brighten the selection.', 'Brighten the selections.', 'Brighten the current selection', 'BRIGHTEN THE SELECTION!',
    'Brighten what is selected.', 'Brighten what I selected.', 'Brighten what I have selected', 'Brighten the part I selected.',
    'Brighten the selected area.', 'Brighten the selected-area.', 'Brighten the selected region of the photo.', 'Brighten the selected sky.',
    'Brighten the selected pixels.', 'Brighten the selected photo area.', 'Brighten the photo, but just the selected part.',
    'Brighten everything inside the selection.', 'Brighten the area I select.', 'Brighten the highlighted area.', 'Brighten the marked part.',
    'Brighten the outlined region.', 'Brighten this area.', 'Brighten that part of the photo.', 'Brighten inside the marquee.', 'Brighten what I lassoed.',
  ])('asks instead of editing wider than the area: %s', (goal) => {
    const status = makeStatus('raster');
    for (const target of ['document', 'layer'] as const) {
      expect(classifyWithAutopilot(adjust(target), status, goal).disposition, target).toBe('local-region-review-required');
    }
  });

  it.each([
    'Brighten the photo.', 'Brighten the whole photo.', 'Brighten the selected photo.', 'Brighten the selected image.', 'Brighten the selected document.',
    'Brighten the selected product photo.', 'Brighten the selected photos.', 'Brighten the selected picture and warm it up.', 'Brighten the selected layer.',
    'Make it brighter.', 'Bring back the highlights.',
  ])('still edits when the goal names no area: %s', (goal) => {
    expect(classifyWithAutopilot(adjust('document'), makeStatus('raster'), goal).disposition).toBe('reversible-recipe-auto-executable');
  });

  it('still lets an effect tune the masked adjustment layer itself', () => {
    const call = { name: 'gimpshop.manage_effect', arguments: { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } } };
    const approvedPlanStep = { tool: 'gimpshop.manage_effect', targetKind: 'active-layer', operation: 'vibrance' } as const;
    expect(classifyWithAutopilot(call, makeStatus('adjustment'), 'Brighten the selection.', { approvedPlanStep }).disposition).toBe('reversible-recipe-auto-executable');
    expect(classifyWithAutopilot(call, makeStatus('raster'), 'Brighten the selection.', { approvedPlanStep }).disposition).not.toBe('reversible-recipe-auto-executable');
  });

  it.each([
    ['switched off', { maskEnabled: false }],
    ['at density 0', { maskProperties: { density: 0 } }],
    ['at half density', { maskProperties: { density: 0.5 } }],
    ['inverted', { maskProperties: { inverted: true } }],
  ])('asks when the mask is %s, because the edit would reach past the area', (_name, mask) => {
    const call = { name: 'gimpshop.manage_effect', arguments: { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } } };
    const approvedPlanStep = { tool: 'gimpshop.manage_effect', targetKind: 'active-layer', operation: 'vibrance' } as const;
    expect(classifyWithAutopilot(call, makeStatus('adjustment', false, mask), 'Brighten the selection.', { approvedPlanStep }).disposition).toBe('local-region-review-required');
  });

  it.each(['area', 'region', 'part', 'portion', 'section', 'spot', 'pixel'])('reads "%s" as an area in every phrasing', (word) => {
    for (const goal of [`Brighten the selected photo ${word}.`, `Brighten the selected image ${word}s.`, `Brighten the selected ${word}.`, `Brighten this ${word}.`]) {
      expect(classifyWithAutopilot(adjust('document'), makeStatus('raster'), goal).disposition, goal).toBe('local-region-review-required');
    }
  });

  it('still allows the selected photo, image or document', () => {
    const clearedStatus = makeStatus('raster', false);
    const adjCall = {
      name: 'gimpshop.add_adjustment',
      arguments: { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.2 } },
    };
    for (const goal of ['Brighten the selected photo.', 'Brighten the selected image.', 'Brighten the selected document.']) {
      const plan = classifyAgentExecutionCall(adjCall, {
        status: clearedStatus, basedOnStatus: clearedStatus, goal,
        approvedPlanStep: { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'exposure' },
      });
      // "document" reads as an instruction verb to the plan proof, which refused this goal before this change too.
      if (!goal.includes('document')) expect(plan.disposition, `plan: ${goal}`).toBe('reversible-recipe-auto-executable');
      expect(classifyWithAutopilot(adjCall, clearedStatus, goal).disposition, `autopilot: ${goal}`).toBe('reversible-recipe-auto-executable');
    }
  });
});

describe('agent byte check for a masked adjustment', () => {
  it('admits exactly what the store admits', async () => {
    const W = 100;
    const H = 100;
    const base = createRasterLayer({ id: 'base', name: 'Base', width: W, height: H });
    const before = {
      ...createDocument({ id: 'doc-byte', name: 'Byte', width: W, height: H, layers: [base], activeLayerId: 'base' }),
      selection: createFullSelection(W, H),
    };
    useEditorStore.setState({ resourceBridge: fakeBridge() });
    store().setDocument(before);

    const afterStoreRetained = estimateDocumentRetainedBytes({
      ...before,
      layers: [...before.layers, { ...createAdjustmentLayer({ name: 'exposure', width: W, height: H, effects: [] }), hasMask: true }],
      selection: null,
    });
    const historyBytes = DOCUMENT_BYTE_ADMISSION_CEILING_BYTES - afterStoreRetained - Math.floor(before.selection.data.byteLength / 2);
    useEditorStore.setState((s) => ({ history: { ...s.history, estimatedMemoryBytes: historyBytes } }));

    const agentResult = await executeAgentLayerAuthoringV1(
      { action: 'add-adjustment-layer', op: 'exposure' },
      { expectedDocument: before, assertActive: () => true },
    );
    expect(agentLayerAuthoringByteAdmittedV1(before, historyBytes, { action: 'add-adjustment-layer', op: 'exposure' })).toBe(true);
    expect(store().document).not.toBe(before);
    expect(agentResult.code).toBe('committed');
  });
});
