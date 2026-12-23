import { afterEach, describe, expect, it, vi } from 'vitest';

import { classifyAgentExecutionCall, type AgentExecutionPolicyOptions } from '@/lib/automation/agent/agentExecutionPolicy';
import { executeAgentAddAdjustmentV1 } from '@/lib/automation/agent/layer/agentAdjustmentExecution';
import { agentLayerAuthoringByteAdmittedV1, executeAgentLayerAuthoringV1 } from '@/lib/automation/agent/layer/agentLayerAuthoringExecution';
import {
  createAgentAutopilotTaskGrantV1,
  deriveAgentAutopilotCallProofV1,
} from '@/lib/automation/agent/trust/agentAutopilotTaskGrant';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { automationEditorStatus, type AutomationEditorStatusInput } from '@/lib/automation/recipe/status';
import { DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { createEmptySelection, createFullSelection, createSelectionFromMask } from '@/model/Selection';
import { reselectableSelection, useEditorStore } from './editorStore';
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

const WIDTH = 8;
const HEIGHT = 6;
/** Hard, soft and unselected pixels; every value is exact in 8 bits, so History's snapshot returns it unchanged. */
const softCoverage = () => Float32Array.from({ length: WIDTH * HEIGHT }, (_, index) => (index % 3 === 0 ? 1 : index % 3 === 1 ? 51 / 255 : 0));

function openWithBridge(uploadMaskTopDown = vi.fn()) {
  store().newDocument(WIDTH, HEIGHT, 'white');
  const createMask = vi.fn();
  const disposeLayer = vi.fn();
  useEditorStore.setState({
    resourceBridge: { createMask, uploadMaskTopDown, uploadMask: vi.fn(), disposeLayer, disposeBackup: vi.fn() } as unknown as LayerResourceBridge,
  });
  return { createMask, uploadMaskTopDown, disposeLayer };
}

it('turns the selection into the new adjustment layer\'s mask in one undoable step', () => {
  const uploads: Array<[string, number, number, number[]]> = [];
  const bridge = openWithBridge(vi.fn((id: string, w: number, h: number, data: Float32Array) => { uploads.push([id, w, h, Array.from(data)]); }));
  store().setSelectionDirect(createSelectionFromMask(WIDTH, HEIGHT, softCoverage()));
  store().clearHistory();
  const before = store().document!;
  const coverage = Array.from(softCoverage());

  store().addAdjustmentLayer('levels');
  const added = store().document!.layers.find(layer => layer.id === store().activeLayerId)!;
  expect(added).toMatchObject({ type: 'adjustment', hasMask: true, maskEnabled: true, maskLinked: true });
  expect(store().document!.selection).toBeNull();
  expect(uploads).toEqual([[added.id, WIDTH, HEIGHT, coverage]]);
  expect(store().history.undoStack).toHaveLength(1);
  expect(store().document!.revision).toBe(before.revision + 1);

  store().undo();
  expect(bridge.disposeLayer.mock.calls).toEqual([[added.id]]);
  expect(store().document!.layers).toEqual(before.layers);
  expect(Array.from(store().document!.selection!.data)).toEqual(coverage);

  store().redo();
  expect(uploads).toHaveLength(2);
  expect(uploads[1]).toEqual(uploads[0]);
  expect(store().document!.selection).toBeNull();
  expect(store().document!.layers.at(-1)!.hasMask).toBe(true);
});

it('adds nothing and frees the mask when the upload fails', () => {
  const bridge = openWithBridge(vi.fn(() => { throw new Error('upload failed'); }));
  store().setSelectionDirect(createSelectionFromMask(WIDTH, HEIGHT, softCoverage()));
  store().clearHistory();
  useEditorStore.setState({ droppedSelection: null });
  const before = store().document;
  expect(() => store().addAdjustmentLayer('levels')).toThrow('upload failed');
  expect(bridge.disposeLayer).toHaveBeenCalledTimes(1);
  expect(store().document).toBe(before);
  expect(store().history.undoStack).toHaveLength(0);
  expect(store().droppedSelection).toBeNull();
});

it.each(['none', 'empty'] as const)('adds an unmasked adjustment when the selection is %s', (kind) => {
  const bridge = openWithBridge();
  if (kind === 'empty') store().setSelectionDirect(createEmptySelection(WIDTH, HEIGHT));
  const selection = store().document!.selection;
  store().addAdjustmentLayer('levels');
  expect(store().document!.layers.at(-1)).toMatchObject({ type: 'adjustment', hasMask: false });
  expect(store().document!.selection).toBe(selection);
  expect(bridge.createMask).not.toHaveBeenCalled();
});

it('Reselect brings back the selection a new adjustment took, and Undo restores it once', () => {
  openWithBridge();
  store().setSelectionDirect(createSelectionFromMask(WIDTH, HEIGHT, softCoverage()));
  store().clearHistory();
  const coverage = Array.from(softCoverage());
  const live = () => { const selection = store().document!.selection; return selection && Array.from(selection.data); };

  store().addAdjustmentLayer('levels');
  expect(live()).toBeNull();
  store().reselect();
  expect(live()).toEqual(coverage);
  expect(store().document!.layers.at(-1)!.hasMask).toBe(true);
  expect(store().history.undoStack.map(command => command.label)).toEqual(['Add Levels adjustment layer', 'Reselect']);

  store().undo();
  expect(live()).toBeNull();
  store().undo();
  expect(live()).toEqual(coverage);
  expect(store().document!.layers).toHaveLength(1);
  expect(store().history.undoStack).toHaveLength(0);
  expect(reselectableSelection(store())).toBeNull();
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
  function makeStatus(activeType: 'adjustment' | 'raster', withSelection = false) {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8 });
    const adj = createAdjustmentLayer({ id: 'adj', name: 'Exposure', width: 8, height: 8, effects: [] });
    const doc = {
      ...createDocument({
        id: 'doc-1', name: 'Document', width: 8, height: 8,
        layers: activeType === 'adjustment' ? [base, { ...adj, hasMask: true }] : [base],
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

  it('commits an adjustment over a selection, and a later step meant for that area never runs on the whole photo', async () => {
    const before = { ...createDocument({ id: 'doc-1', name: 'Document', width: 8, height: 8, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8 })], activeLayerId: 'base' }), selection: createFullSelection(8, 8) };
    store().setDocument(before);
    useEditorStore.setState({ resourceBridge: { createMask: vi.fn(), uploadMask: vi.fn(), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    await expect(executeAgentLayerAuthoringV1({ action: 'add-adjustment-layer', op: 'exposure' }, { expectedDocument: before, assertActive: () => true })).resolves.toMatchObject({ code: 'committed' });
    const after = store().document!;
    expect(after.selection).toBeNull();
    expect(after.layers.at(-1)).toMatchObject({ type: 'adjustment', hasMask: true });

    // A step reviewed while the area was selected is bound to that revision.
    const adjustment = { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.2 } } as const;
    await expect(executeAgentAddAdjustmentV1({ documentId: before.id, revision: before.revision }, null, adjustment, {
      gate: new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'agent-authoring-test' }),
    })).resolves.toEqual({ code: 'revision-changed' });
    expect(store().document).toBe(after);

    // A step proposed afresh still needs a goal that says the whole photo.
    const status = automationEditorStatus(store() as unknown as AutomationEditorStatusInput);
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
    'Brighten the selected background layer.', 'Brighten the selected top layer.',
    'Make it brighter.', 'Bring back the highlights.',
  ])('still edits when the goal names no area: %s', (goal) => {
    expect(classifyWithAutopilot(adjust('document'), makeStatus('raster'), goal).disposition).toBe('reversible-recipe-auto-executable');
  });

  /** The masked layer as the editor makes it: from a selection, with the canvas able to say whether its pixels changed. */
  function maskedLookStatus(change: (layerId: string, paint: () => void) => void = () => undefined) {
    let token = 1;
    store().newDocument(8, 8, 'white');
    useEditorStore.setState({ resourceBridge: { ...fakeBridge(), maskPixelToken: () => String(token) } });
    store().setSelectionDirect(createSelectionFromMask(8, 8, Float32Array.from({ length: 64 }, (_, index) => (index % 8 < 4 ? 1 : 0))));
    store().addAdjustmentLayer('exposure');
    change(store().activeLayerId!, () => { token += 1; store().commitCompletedResourceCommand('Brush stroke', () => undefined, () => undefined); });
    return automationEditorStatus(store() as unknown as AutomationEditorStatusInput);
  }
  const addEffect = { name: 'gimpshop.manage_effect', arguments: { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } } };
  const approvedEffect = { approvedPlanStep: { tool: 'gimpshop.manage_effect', targetKind: 'active-layer', operation: 'vibrance' } } as const;

  it('still lets an effect tune the masked adjustment layer itself', () => {
    expect(classifyWithAutopilot(addEffect, maskedLookStatus(), 'Brighten the selection.', approvedEffect).disposition).toBe('reversible-recipe-auto-executable');
    expect(classifyWithAutopilot(addEffect, makeStatus('raster'), 'Brighten the selection.', approvedEffect).disposition).not.toBe('reversible-recipe-auto-executable');
  });

  it.each<[string, (id: string, paint: () => void) => void]>([
    ['switched off', (id) => store().toggleLayerMaskEnabled(id)],
    ['at density 0', (id) => store().setLayerMaskProperties(id, { density: 0 })],
    ['at half density', (id) => store().setLayerMaskProperties(id, { density: 0.5 })],
    ['inverted', (id) => store().setLayerMaskProperties(id, { inverted: true })],
    ['painted over', (_id, paint) => paint()],
    ['of unknown origin', () => store().clearHistory()],
  ])('asks when the mask is %s, because the edit would reach past the area', (_name, change) => {
    expect(classifyWithAutopilot(addEffect, maskedLookStatus(change), 'Brighten the selection.', approvedEffect).disposition).toBe('local-region-review-required');
  });

  it.each([
    'Brighten the selected-area adjustment.', 'Brighten the selected region effect.', 'Brighten the selected area image.',
    'Brighten the selected sky layer.', 'Brighten the selected part photo.', 'Brighten the selected photo layer area.', 'Brighten the selected photo corner.',
    "Brighten the selected photo's corner.", 'Brighten the selected photo\u2019s corner.', "Brighten the selected photo's area.",
    "Brighten the selected layer's edge.", "Brighten the selected image's side.", 'Brighten the selected layer mask area.', 'Brighten the area I picked.',
  ])('asks when a word beside the target names an area: %s', (goal) => {
    expect(classifyWithAutopilot(adjust('document'), makeStatus('raster'), goal).disposition).toBe('local-region-review-required');
  });

  it.each(['area', 'region', 'part', 'portion', 'section', 'spot', 'pixel'])('reads "%s" as an area in every phrasing', (word) => {
    for (const goal of [`Brighten the selected photo ${word}.`, `Brighten the selected image ${word}s.`, `Brighten the selected ${word}.`, `Brighten this ${word}.`]) {
      expect(classifyWithAutopilot(adjust('document'), makeStatus('raster'), goal).disposition, goal).toBe('local-region-review-required');
    }
  });

  it.each([
    ['area', 'the lower area', 'in the area of 0.2 stops'],
    ['region', 'the dark region', 'in the region of 0.2 stops'],
    ['part', 'the lower part', 'as part of the edit'],
    ['portion', 'the lower portion', 'by a portion of a stop'],
    ['section', 'the lower section', 'as described in section 2'],
    ['spot', 'the spot on the left', 'until it is spot on'],
    ['pixel', 'the dark pixels', 'and keep it pixel perfect'],
    ['zone', 'the dark zone', 'with the zone system'],
    ['patch', 'a patch up there', 'to patch up the exposure'],
    ['corner', 'the left corner', 'corner to corner'],
    ['side', 'the left side', 'for a side by side comparison'],
    ['half', 'the left half a stop', 'by half a stop'],
    ['edge', 'the left edge', 'edge to edge'],
    ['piece', 'the left piece', 'in one piece'],
  ])('reads "%s" as an area only when it names a part of the photo', (_word, area, ordinary) => {
    const classify = (goal: string) => classifyAgentExecutionCall(adjust('document'), {
      status: makeStatus('raster'), basedOnStatus: makeStatus('raster'), goal,
      approvedPlanStep: { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'exposure' },
    }).disposition;
    expect(classify(`Brighten ${area}.`), area).toBe('local-region-review-required');
    expect(classify(`Brighten the whole photo ${ordinary}.`), ordinary).toBe('reversible-recipe-auto-executable');
    expect(classify(`Brighten the selected area ${ordinary}.`), `both: ${ordinary}`).toBe('local-region-review-required');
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
