import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdjustmentNode, EDGE_SAFE_DETAIL_PARAM } from '@/engine/ops/registry';
import { editorCommandAutomationMeta, type EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { executePreparedEditorCommand, listAutomationEditorCommands, prepareEditorCommandExecution } from '@/lib/automation/recipe/editorCommandExecution';
import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';
import { automationEditorStatus } from '@/lib/automation/recipe/status';
import { MATCH_COLOR_LUT_ID } from '@/lib/effect/effectName';
import { agentWorkspaceLeavesDockShown, useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, createSmartObjectContent, createTextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { AutomationMutationExecutor } from '@/ui/automation/shared/automationMutationExecutor';
import { chooseLayerValueCommand } from '@/ui/layout/menuBar/layerValueCommand';

const initial = useEditorStore.getState();

function makeStatus() {
  const s = useEditorStore.getState();
  return automationEditorStatus({
    activeTool: s.activeTool,
    backgroundColor: s.backgroundColor,
    builtInRecipeCount: 0,
    compareEffectsEnabled: false,
    compareEffectsPeek: false,
    compareEffectsSplit: 0.5,
    customRecipeCount: 0,
    dirty: s.dirty,
    document: s.document,
    experienceMode: s.experienceMode,
    foregroundColor: s.foregroundColor,
    history: s.history,
    savedProjectName: s.savedProjectName,
    selectedLayerIds: s.selectedLayerIds,
    viewport: s.viewport,
  });
}

function chooseSources(): EditorCommandSource[] {
  return [
    {
      automation: editorCommandAutomationMeta('Layer', 'Choose Layer', { id: 'editor.layer.choose-layer', requiresInput: true, sideEffect: 'view' }),
      enabled: useEditorStore.getState().document !== null,
      group: 'Layer',
      id: 'choose-layer',
      run: chooseLayerValueCommand('chooseLayer'),
      title: 'Choose Layer',
    },
    {
      automation: editorCommandAutomationMeta('Layer', 'Choose Layers', { id: 'editor.layer.choose-layers', requiresInput: true, sideEffect: 'view' }),
      enabled: useEditorStore.getState().document !== null,
      group: 'Layer',
      id: 'choose-layers',
      run: chooseLayerValueCommand('chooseLayers'),
      title: 'Choose Layers',
    },
  ];
}

function makeExecutor() {
  return new AutomationMutationExecutor({
    assertDocumentTransitionIdle: vi.fn(),
    createBlankDocument: vi.fn(() => makeStatus()),
    getEditorCommands: chooseSources,
    getRecipeById: () => undefined,
    getStatus: makeStatus,
    openImageDataUrl: vi.fn(async () => makeStatus()),
    openProjectDocument: vi.fn(async () => makeStatus()),
    publishReport: vi.fn(),
    runtime: { actions: {} as AutomationRuntime['actions'], editor: {} as AutomationRuntime['editor'] },
    runTaskPack: vi.fn(async () => { throw new Error('unused'); }),
  });
}

beforeEach(() => {
  const base = createRasterLayer({ id: 'photo', name: 'Photo', width: 100, height: 80 });
  const text1 = {
    ...createRasterLayer({ id: 't1', name: 'Sale', width: 100, height: 80 }),
    text: { ...createTextContent(100, 80), content: 'Sale' },
  };
  const text2 = {
    ...createRasterLayer({ id: 't2', name: 'From 39', width: 100, height: 80 }),
    text: { ...createTextContent(100, 80), content: 'From 39' },
  };
  useEditorStore.setState({
    ...initial,
    activeLayerId: 't2',
    document: createDocument({ name: 'Card', width: 100, height: 80, activeLayerId: 't2', layers: [base, text1, text2] }),
    history: createHistoryState(),
    hubOpen: false,
    selectedLayerIds: ['t2'],
  });
});

afterEach(() => {
  useEditorStore.setState(initial, true);
});

describe('choose-layer and choose-layers commands', () => {
  it('chooses a layer or range top-down without History and completes through the executor', async () => {
    const executor = makeExecutor();
    const beforeRevision = useEditorStore.getState().document!.revision;

    const picked = await executor.runEditorCommand({ id: 'editor.layer.choose-layer', parameters: { number: 2 } });
    expect(picked.outcome).toBe('completed');
    expect(useEditorStore.getState().activeLayerId).toBe('t1');
    expect(useEditorStore.getState().selectedLayerIds).toEqual(['t1']);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document!.revision).toBe(beforeRevision);

    const range = await executor.runEditorCommand({ id: 'editor.layer.choose-layers', parameters: { from: 1, to: 2 } });
    expect(range.outcome).toBe('completed');
    expect(useEditorStore.getState().activeLayerId).toBe('t2');
    expect(useEditorStore.getState().selectedLayerIds).toEqual(['t1', 't2']);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(range.status.layers?.map((layer) => ({ chosen: layer.chosen, name: layer.name, number: layer.number, words: layer.words }))).toEqual([
      { chosen: true, name: 'From 39', number: 1, words: 'From 39' },
      { chosen: true, name: 'Sale', number: 2, words: 'Sale' },
      { chosen: false, name: 'Photo', number: 3, words: undefined },
    ]);
  });

  it('refuses out-of-range numbers, inverted ranges, and invalid parameters without changing selection', async () => {
    const executor = makeExecutor();
    await expect(executor.runEditorCommand({ id: 'editor.layer.choose-layer', parameters: { number: 4 } }))
      .rejects.toThrow(/this photo has 3/i);
    await expect(executor.runEditorCommand({ id: 'editor.layer.choose-layers', parameters: { from: 2, to: 1 } }))
      .rejects.toThrow(/must not be below/i);
    await expect(executor.runEditorCommand({ id: 'editor.layer.choose-layers', parameters: { from: 1, to: 5 } }))
      .rejects.toThrow(/this photo has 3/i);
    await expect(executor.runEditorCommand({ id: 'editor.layer.choose-layer', parameters: { number: 0 } }))
      .rejects.toMatchObject({ code: 'params-out-of-bounds' });
    await expect(executor.runEditorCommand({ id: 'editor.layer.choose-layer' }))
      .rejects.toMatchObject({ code: 'input-required' });

    expect(useEditorStore.getState().activeLayerId).toBe('t2');
    expect(useEditorStore.getState().selectedLayerIds).toEqual(['t2']);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('names choose-layer on layer-kind refusals and choose-layers on multi-layer refusals', async () => {
    const singleReasons = [
      'Select a pixel layer first',
      'Select a raster or text layer first',
      'Select a raster or text layer before aligning it',
      'Select a shape or path layer first',
      'Select a photo layer first',
      'The selected layer is not a Smart Object',
      'Use Fit Text commands for editable text',
      'Use pixel layers for fill commands',
      'Use pixel layers for crop commands',
    ];
    for (const disabledReason of singleReasons) {
      const cmd: EditorCommandSource = {
        automation: editorCommandAutomationMeta('Layer', 'Fit Layer to Canvas', { id: 'editor.layer.fit-layer-to-canvas' }),
        disabledReason,
        enabled: false,
        group: 'Layer',
        id: 'fit-layer-to-canvas',
        run: vi.fn(),
        title: 'Fit Layer to Canvas',
      };
      const error = prepareEditorCommandExecution([cmd], { id: 'editor.layer.fit-layer-to-canvas' }).errors[0]!;
      expect(error).toContain('editor.layer.choose-layer');
      expect(error).not.toContain('getStatus().layers');
    }

    const multiReasons = ['Select multiple layers first', 'Select two or more layers, or a group, first', 'Select a layer with pixels too'];
    for (const disabledReason of multiReasons) {
      const cmd: EditorCommandSource = {
        automation: editorCommandAutomationMeta('Layer', 'Group Selected Layers', { id: 'editor.layer.group-selected-layers' }),
        disabledReason,
        enabled: false,
        group: 'Layer',
        id: 'group-selected-layers',
        run: vi.fn(),
        title: 'Group Selected Layers',
      };
      const error = prepareEditorCommandExecution([cmd], { id: 'editor.layer.group-selected-layers' }).errors[0]!;
      expect(error).toContain('editor.layer.choose-layers');
      expect(error).not.toContain('getStatus().layers');
    }

    const pixelCmd: EditorCommandSource = {
      automation: editorCommandAutomationMeta('Layer', 'Fit Layer to Canvas', { id: 'editor.layer.fit-layer-to-canvas' }),
      disabledReason: 'Select a pixel layer first',
      enabled: false,
      group: 'Layer',
      id: 'fit-layer-to-canvas',
      run: vi.fn(),
      title: 'Fit Layer to Canvas',
    };
    await expect(executePreparedEditorCommand(prepareEditorCommandExecution([pixelCmd], { id: 'editor.layer.fit-layer-to-canvas' })))
      .rejects.toThrow(/editor\.layer\.choose-layer/);
  });

  it('ranks Choose Layer near the top for "select layer" even among many Layer+Selection commands', () => {
    const distractors: EditorCommandSource[] = Array.from({ length: 25 }, (_, i) => ({
      automation: editorCommandAutomationMeta('Layer', `Align Layer to Selection ${i}`, { id: `editor.layer.align-sel-${i}` }),
      enabled: true,
      group: 'Layer',
      id: `align-sel-${i}`,
      run: vi.fn(),
      title: `Align Layer to Selection ${i}`,
    }));
    const choose: EditorCommandSource = {
      automation: editorCommandAutomationMeta('Layer', 'Choose Layer', { id: 'editor.layer.choose-layer', requiresInput: true, sideEffect: 'view' }),
      enabled: true,
      group: 'Layer',
      id: 'choose-layer',
      keywords: 'select layer active layer activate layer switch layer pick layer',
      run: vi.fn(),
      title: 'Choose Layer',
    };
    const listed = listAutomationEditorCommands([...distractors, choose], { limit: 20, query: 'select layer' });
    expect(listed.commands[0]?.id).toBe('editor.layer.choose-layer');
  });

  it('reveals and focuses the Layers panel when a person runs Choose Layer without parameters', () => {
    const prevWorkspace = useAgentWorkspaceStore.getState();
    try {
      useAgentWorkspaceStore.setState({ ...prevWorkspace, open: true, surface: 'ask', editorPanelsVisible: false, sharedRowAvailable: true, askDockExpanded: false });
      useEditorStore.setState({ experienceMode: 'essentials', showPanels: false, hiddenPanels: ['layers'], panelDockFocusRequest: null });
      chooseLayerValueCommand('chooseLayer')();
      expect(useEditorStore.getState().showPanels).toBe(true);
      expect(useEditorStore.getState().hiddenPanels).not.toContain('layers');
      expect(useEditorStore.getState().panelDockFocusRequest?.panel).toBe('layers');
      expect(agentWorkspaceLeavesDockShown(useAgentWorkspaceStore.getState())).toBe(true);
    } finally {
      useAgentWorkspaceStore.setState(prevWorkspace, true);
    }
  });
});

describe('automationEditorStatus layers and activeLayer.adjustments', () => {
  it('lists adjustments newest-first with numeric slider arrays, Match Color name, Smart Object type, and 100-layer cap', () => {
    const sepia = { ...createAdjustmentNode('sepia'), opacity: 0.6, enabled: true };
    const hueSat = {
      ...createAdjustmentNode('hue-saturation'),
      params: { hue: [0.1, 0, 0, 0, 0, 0, 0], lightness: [0, 0, 0, 0, 0, 0, 0], overlap: 0, saturation: [0.25, 0, 0, 0, 0, 0, 0] },
    };
    const colorBalance = {
      ...createAdjustmentNode('color-balance'),
      params: { cyanRed: [0.1, -0.2, 0.3], magentaGreen: [0, 0, 0], preserveLuminosity: true, yellowBlue: [0, 0.15, 0] },
    };
    const matchColor = {
      ...createAdjustmentNode('3d-lut'),
      params: { assetId: `${MATCH_COLOR_LUT_ID}-1`, digest: 'sha256-internal' },
    };
    const sharpen = {
      ...createAdjustmentNode('sharpen'),
      area: { id: 'selected', map: [1, 0, 0, 0, 1, 0, 0, 0, 1] as const },
      enabled: false,
      opacity: 0.4,
      params: { amount: 0.8, [EDGE_SAFE_DETAIL_PARAM]: 1 },
    };
    const curves = createAdjustmentNode('curves');
    const photo = {
      ...createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 }),
      effects: [curves, sepia, hueSat, colorBalance, matchColor, sharpen],
    };
    const smart = {
      ...createRasterLayer({ id: 'smart', name: 'Logo.png', width: 64, height: 64 }),
      smartObject: createSmartObjectContent('Logo.png'),
    };
    const group = createGroupLayer({ id: 'g', name: 'Group', width: 64, height: 64, collapsed: true });
    const extras = Array.from({ length: 105 }, (_, i) => createRasterLayer({ id: `extra-${i}`, name: `Extra ${i}`, width: 64, height: 64, parentId: 'g' }));
    useEditorStore.setState({
      activeLayerId: 'photo',
      document: createDocument({ name: 'Many', width: 64, height: 64, activeLayerId: 'photo', layers: [photo, smart, group, ...extras] }),
      selectedLayerIds: ['photo'],
    });

    const status = makeStatus();
    expect(status.layers).toHaveLength(100);
    expect(status.layers?.[0]).toMatchObject({ name: 'Group', number: 1, type: 'group', chosen: false });
    expect(status.layers?.[1]).toMatchObject({ name: 'Extra 104', number: 2, type: 'raster' });

    useEditorStore.setState({
      activeLayerId: 'photo',
      document: createDocument({ name: 'Small', width: 64, height: 64, activeLayerId: 'photo', layers: [photo, smart] }),
      selectedLayerIds: ['photo'],
    });
    const smallStatus = makeStatus();
    expect(smallStatus.layers?.[0]).toMatchObject({ name: 'Logo.png', number: 1, type: 'smart-object' });
    expect(smallStatus.activeLayer?.adjustments).toEqual([
      { changes: 'selected area', name: 'Sharpen', number: 1, on: false, strength: 0.4, values: { amount: 0.8 } },
      { changes: 'whole layer', name: 'Match Color', number: 2, on: true, strength: 1, values: {} },
      { changes: 'whole layer', name: 'Color Balance', number: 3, on: true, strength: 1, values: { cyanRed: [0.1, -0.2, 0.3], magentaGreen: [0, 0, 0], preserveLuminosity: true, yellowBlue: [0, 0.15, 0] } },
      { changes: 'whole layer', name: 'Hue-Saturation', number: 4, on: true, strength: 1, values: { hue: [0.1, 0, 0, 0, 0, 0, 0], lightness: [0, 0, 0, 0, 0, 0, 0], overlap: 0, saturation: [0.25, 0, 0, 0, 0, 0, 0] } },
      { changes: 'whole layer', name: 'Sepia', number: 5, on: true, strength: 0.6, values: { amount: 1 } },
      { changes: 'whole layer', name: 'Curves', number: 6, on: true, strength: 1, values: { space: 'perceptual' } },
    ]);
  });
});
