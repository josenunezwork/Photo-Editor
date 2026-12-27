import { describe, expect, it, vi } from 'vitest';

import { AUTOMATION_MINTED_RECIPE_TAG } from './recipeValidation';
import { HISTORY_RECIPE_MINT_TAG, mintHistoryRecipeV1 } from './historyRecipeRecorder';
import { bindHistoryRecipeMintWitnessPlanV1, consumeHistoryRecipeMintWitnessV1, createExactHistoryRecipeMintWitnessV1, readHistoryRecipeMintTransitionV1 } from './historyRecipeMintWitness';
import { createBlankDocument } from '@/model/Document';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { executeAgentAddAdjustmentV1 } from '@/lib/automation/agent/layer/agentAdjustmentExecution';
import { AutomationExecutionGate } from './executionGate';
import { loadCustomAutomationRecipes, persistCustomAutomationRecipesChecked } from './recipeStorage';
import { runAutomationRecipe } from './runtime';
import type { Command } from '@/state/history';

function command(label: string, step?: unknown): Command {
  const command: Command = {
    label,
    do: () => undefined,
    undo: () => undefined,
  };
  if (step !== undefined) {
    const before = createBlankDocument(2, 2);
    const producer = (step as { type?: string }).type === 'minted-adjustment-add' ? 'agent-add-adjustment' : (step as { type?: string }).type === 'minted-layer-property' ? 'agent-layer-properties' : (step as { type?: string }).type === 'minted-effect-add' ? 'agent-add-effect' : 'agent-resize-canvas';
    const witness = createExactHistoryRecipeMintWitnessV1(step as never, { parentRecipeDigest: null, parentRecipeId: null, producer, stepIndex: null }, before);
    const raw = step as { type?: string; opacityBps?: number; width?: number; height?: number; op?: string; params?: Record<string, unknown> };
    const after = raw.type === 'minted-layer-property'
      ? { ...before, revision: before.revision + 1, layers: before.layers.map((layer, index) => index === 0 ? { ...layer, opacity: (raw.opacityBps ?? 8_000) / 10_000 } : layer) }
      : raw.type === 'resize-canvas'
        ? { ...before, revision: before.revision + 1, width: raw.width!, height: raw.height! }
        : { ...before, revision: before.revision + 1, layers: before.layers.map((layer, index) => index === 0 ? { ...layer, effects: [...layer.effects, { id: 'recorded', type: raw.op!, params: raw.params ?? {}, opacity: 1, enabled: true }] as never } : layer) };
    bindHistoryRecipeMintWitnessPlanV1(witness, before, after);
    command.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(witness, before, after, command) ?? undefined;
  }
  return command;
}

function installOperatorDocument() {
  const layer = createRasterLayer({ id: 'operator-layer', name: 'Photo', width: 16, height: 16 });
  const document = createDocument({
    id: 'operator-document',
    name: 'Photo',
    width: 16,
    height: 16,
    layers: [layer],
    activeLayerId: layer.id,
  });
  document.revision = 11;
  useEditorStore.getState().setDocument(document);
  return layer;
}

function mintWholeOperatorHistory(name: string) {
  const commands = useEditorStore.getState().history.undoStack;
  return mintHistoryRecipeV1(
    commands,
    { startIndex: 0, endIndex: commands.length - 1 },
    { name, description: 'Recorded from an exact operator gesture.' },
  );
}

function recipeRuntimeOptions() {
  return {
    actions: null,
    editor: {
      addTextLayer: () => undefined,
      applyLayerStylePreset: () => undefined,
      applyLookPreset: () => undefined,
      applyTextStylePreset: () => undefined,
      getDocumentName: () => useEditorStore.getState().document?.name ?? null,
      getDocumentWitness: () => {
        const current = useEditorStore.getState().document;
        return current ? { documentId: current.id, revision: current.revision } : null;
      },
      hasDocument: () => useEditorStore.getState().document !== null,
      setBackgroundColor: () => undefined,
      setForegroundColor: () => undefined,
    },
  };
}

describe('mintHistoryRecipeV1', () => {
  it('rejects an unrelated +1 successor and copied command witness', () => {
    const before = createBlankDocument(2, 2);
    const step = { type: 'minted-layer-property' as const, opacityBps: 8_000 };
    const witness = createExactHistoryRecipeMintWitnessV1(step, { parentRecipeDigest: null, parentRecipeId: null, producer: 'agent-layer-properties', stepIndex: null }, before);
    const command: Command = { label: 'Opacity', do: () => undefined, undo: () => undefined };
    const unrelated = { ...before, revision: before.revision + 1, layers: before.layers.map((layer) => ({ ...layer, opacity: .7 })) };
    expect(consumeHistoryRecipeMintWitnessV1(witness, before, unrelated, command)).toBeNull();
    const planned = { ...before, revision: before.revision + 1, layers: before.layers.map((layer) => ({ ...layer, opacity: .8 })) };
    bindHistoryRecipeMintWitnessPlanV1(witness, before, planned);
    command.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(witness, before, planned, command) ?? undefined;
    const copied: Command = { label: command.label, do: command.do, undo: command.undo, recipeMintWitness: command.recipeMintWitness };
    expect(mintHistoryRecipeV1([copied], { startIndex: 0, endIndex: 0 }, { name: 'Copied', description: 'No.' }).recipe).toBeNull();
    expect(mintHistoryRecipeV1([command, command], { startIndex: 0, endIndex: 1 }, { name: 'Duplicate', description: 'No.' }).recipe).toBeNull();
  });

  it('rejects a compound successor when the executor planned only a resize', () => {
    const before = createBlankDocument(2, 2);
    const witness = createExactHistoryRecipeMintWitnessV1({ type: 'resize-canvas', width: 12, height: 8, anchor: 'center' }, { parentRecipeDigest: null, parentRecipeId: null, producer: 'agent-resize-canvas', stepIndex: null }, before);
    const plan = { ...before, width: 12, height: 8 };
    bindHistoryRecipeMintWitnessPlanV1(witness, before, plan);
    const command: Command = { label: 'Resize', do: () => undefined, undo: () => undefined };
    const compound = { ...plan, revision: before.revision + 1, layers: plan.layers.map((layer) => ({ ...layer, opacity: .5 })) };
    expect(consumeHistoryRecipeMintWitnessV1(witness, before, compound, command)).toBeNull();
  });
  it('preserves exact local step order and applies both required local provenance tags', () => {
    const result = mintHistoryRecipeV1([
      command('Warmth', { type: 'minted-adjustment-add', op: 'brightness-contrast', scope: 'layer', params: { brightness: 0.1 } }),
      command('Opacity', { type: 'minted-layer-property', opacityBps: 8200 }),
    ], { startIndex: 0, endIndex: 1 }, { name: 'Warm Product', description: 'Approved local sequence.' });

    expect(result.blockers).toEqual([]);
    expect(result.stepCount).toBe(2);
    expect(result.recipe).toMatchObject({
      name: 'Warm Product',
      steps: [
        { type: 'minted-adjustment-add', op: 'brightness-contrast' },
        { type: 'minted-layer-property', opacityBps: 8200 },
      ],
    });
    expect(result.recipe?.tags).toEqual(expect.arrayContaining([HISTORY_RECIPE_MINT_TAG, AUTOMATION_MINTED_RECIPE_TAG]));
  });

  it('names every unmappable command and never silently produces a partial recipe', () => {
    const result = mintHistoryRecipeV1([
      command('Add Exact Adjustment', { type: 'minted-adjustment-add', op: 'brightness-contrast', scope: 'layer' }),
      command('Paint Stroke'),
      command('Broken Effect', { type: 'minted-effect-add', scope: 'layer' }),
    ], { startIndex: 0, endIndex: 2 }, { name: 'Should not save', description: '' });

    expect(result.recipe).toBeNull();
    expect(result.stepCount).toBe(1);
    expect(result.blockers).toEqual([
      { historyIndex: 1, label: 'Paint Stroke', reason: 'missing-exact-step' },
      { historyIndex: 2, label: 'Broken Effect', reason: 'invalid-exact-step' },
    ]);
  });

  it('supports an exact selected subrange rather than inferring from labels', () => {
    const result = mintHistoryRecipeV1([
      command('Paint Stroke'),
      command('Resize', { type: 'resize-canvas', width: 1200, height: 628, anchor: 'center' }),
    ], { startIndex: 1, endIndex: 1 }, { name: 'Social Size', description: '' });

    expect(result.recipe?.steps).toEqual([{ type: 'resize-canvas', width: 1200, height: 628, anchor: 'center' }]);
  });

  it('carries a real agent commit through history, local persistence, parse, and a second-generation replay', async () => {
    const raster = createRasterLayer({ id: 'raster-1', name: 'Photo', width: 16, height: 16 });
    const document = createDocument({ id: 'document-1', name: 'Photo', width: 16, height: 16, layers: [raster], activeLayerId: raster.id });
    document.revision = 7;
    useEditorStore.getState().setDocument(document);
    const gate = new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'history-recorder-e2e' });
    await expect(executeAgentAddAdjustmentV1(
      { documentId: document.id, revision: document.revision },
      { documentId: document.id, revision: document.revision, handle: 'layer-1' },
      { action: 'add', target: 'layer', layer: 'layer-1', op: 'brightness-contrast', params: { brightness: .2 } },
      { expectedDocument: document, gate },
    )).resolves.toMatchObject({ code: 'committed' });
    const recorded = mintHistoryRecipeV1(useEditorStore.getState().history.undoStack, { startIndex: 0, endIndex: 0 }, { name: 'Real adjustment', description: 'A durable exact edit.' });
    expect(recorded.recipe?.steps[0]).toMatchObject({ type: 'minted-adjustment-add', params: expect.objectContaining({ brightness: .2 }) });
    const originalStorage = globalThis.localStorage;
    const storage = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) } });
    try {
      expect(persistCustomAutomationRecipesChecked([recorded.recipe!])).toBe(true);
      const loaded = loadCustomAutomationRecipes()[0]!;
      expect(loaded.steps).toEqual(recorded.recipe!.steps);
      const beforeReplay = useEditorStore.getState().document!;
      await runAutomationRecipe(loaded, {
        actions: null,
        editor: {
          addTextLayer: () => undefined,
          applyLayerStylePreset: () => undefined,
          applyLookPreset: () => undefined,
          applyTextStylePreset: () => undefined,
          getDocumentName: () => useEditorStore.getState().document?.name ?? null,
          getDocumentWitness: () => {
            const current = useEditorStore.getState().document;
            return current ? { documentId: current.id, revision: current.revision } : null;
          },
          hasDocument: () => useEditorStore.getState().document !== null,
          setBackgroundColor: () => undefined,
          setForegroundColor: () => undefined,
        },
      });
      const replayCommand = useEditorStore.getState().history.undoStack[useEditorStore.getState().history.undoStack.length - 1]!;
      expect(mintHistoryRecipeV1([replayCommand], { startIndex: 0, endIndex: 0 }, { name: 'Second generation', description: 'Preserves parent.' }).receipt?.lineage[0]).toMatchObject({ parentRecipeId: loaded.id, parentRecipeDigest: expect.stringMatching(/^[a-f0-9]{64}$/), stepIndex: 0 });
      expect(useEditorStore.getState().document?.revision).toBe(beforeReplay.revision + 1);
    } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalStorage }); }
  });

  it('collapses an operator adjustment add and settled tune to the exact final-valued step', async () => {
    const source = installOperatorDocument();
    useEditorStore.getState().addAdjustmentLayer('brightness-contrast');
    const adjustment = useEditorStore.getState().document?.layers.find((layer) => layer.type === 'adjustment');
    const node = adjustment?.effects[0];
    expect(adjustment).toBeDefined();
    expect(node).toBeDefined();

    const draft = useEditorStore.getState().beginEffectParamChange(adjustment!.id, node!.id);
    expect(draft.status).toBe('started');
    if (draft.status !== 'started') throw new Error('Expected an effect parameter draft.');
    useEditorStore.getState().previewEffectParam(draft.token, 'brightness', 0.37);
    expect(useEditorStore.getState().commitEffectParamChange(draft.token).status).toBe('committed');

    const result = mintWholeOperatorHistory('Tuned brightness');
    expect(result.blockers).toEqual([]);
    expect(result.stepCount).toBe(1);
    expect(result.recipe?.steps).toEqual([expect.objectContaining({
      type: 'minted-adjustment-add',
      op: 'brightness-contrast',
      scope: 'document',
      params: expect.objectContaining({ brightness: 0.37 }),
    })]);
    const serialized = JSON.stringify(result.recipe);
    expect(serialized).not.toContain(node!.id);
    expect(serialized).not.toContain(adjustment!.id);
    expect(serialized).not.toContain(source.id);
    expect(result.recipe?.tags).toEqual([
      HISTORY_RECIPE_MINT_TAG,
      AUTOMATION_MINTED_RECIPE_TAG,
      'history-parent:local',
    ]);

    installOperatorDocument();
    const replayRevision = useEditorStore.getState().document!.revision;
    await runAutomationRecipe(result.recipe!, recipeRuntimeOptions());
    const replayedAdjustment = useEditorStore.getState().document?.layers.find((layer) => layer.type === 'adjustment');
    expect(replayedAdjustment?.effects[0]?.params).toMatchObject({ brightness: 0.37 });
    expect(useEditorStore.getState().document?.revision).toBe(replayRevision + 1);
  });

  it('keeps every direct effect tune recordable while retaining only the final full node', async () => {
    installOperatorDocument();
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const layer = useEditorStore.getState().document?.layers[0];
    const node = layer?.effects[0];
    expect(layer).toBeDefined();
    expect(node).toBeDefined();

    useEditorStore.getState().setEffectParam(layer!.id, node!.id, 'brightness', 0.28);
    useEditorStore.getState().setEffectOpacity(layer!.id, node!.id, 0.65);
    useEditorStore.getState().resetEffectParams(layer!.id, node!.id);
    useEditorStore.getState().setEffectOpacity(layer!.id, node!.id, 0.7);

    const result = mintWholeOperatorHistory('Final effect');
    expect(result.blockers).toEqual([]);
    expect(result.stepCount).toBe(1);
    expect(result.recipe?.steps).toEqual([expect.objectContaining({
      type: 'minted-effect-add',
      op: 'brightness-contrast',
      scope: 'layer',
      opacityBps: 7_000,
      params: expect.objectContaining({ brightness: 0 }),
    })]);

    installOperatorDocument();
    await runAutomationRecipe(result.recipe!, recipeRuntimeOptions());
    expect(useEditorStore.getState().document?.layers[0]?.effects[0]).toMatchObject({
      type: 'brightness-contrast',
      opacity: 0.7,
      params: expect.objectContaining({ brightness: 0 }),
    });
  });

  it('records single-layer blend, direct opacity, and the real settled opacity gesture', () => {
    const layer = installOperatorDocument();
    // Hiding a layer is not a History step, so there is nothing to record for it.
    useEditorStore.getState().setLayerVisibility(layer.id, false, false);
    useEditorStore.getState().setLayerOpacity(layer.id, 0.42);
    useEditorStore.getState().setLayerBlendMode(layer.id, 'multiply', false);
    const beforeGestureRevision = useEditorStore.getState().document!.revision;
    const opacity = useEditorStore.getState().beginLayerOpacityChange(layer.id);
    if (opacity.status !== 'started') throw new Error('Expected an opacity token.');
    useEditorStore.getState().previewLayerOpacity(opacity.token, 0.55);
    useEditorStore.getState().previewLayerOpacity(opacity.token, 0.63);
    useEditorStore.getState().commitLayerOpacityChange(opacity.token);

    expect(useEditorStore.getState().document?.revision).toBe(beforeGestureRevision + 1);
    const result = mintWholeOperatorHistory('Layer properties');
    expect(result.blockers).toEqual([]);
    expect(result.recipe?.steps).toEqual([
      { type: 'minted-layer-property', opacityBps: 4_200 },
      { type: 'minted-layer-property', blendMode: 'multiply' },
      { type: 'minted-layer-property', opacityBps: 6_300 },
    ]);
  });

  it('mints every operator commit on a selected document without serializing the document', () => {
    const layer = installOperatorDocument();
    useEditorStore.getState().selectAll();
    const selection = useEditorStore.getState().document!.selection;
    expect(selection?.data).toBeInstanceOf(Float32Array);
    const serialize = vi.spyOn(JSON, 'stringify');
    let previousHistoryLength = useEditorStore.getState().history.undoStack.length;
    const expectWitnessedCommit = (label: string) => {
      const { document, history } = useEditorStore.getState();
      expect(history.undoStack, label).toHaveLength(++previousHistoryLength);
      const command = history.undoStack.at(-1)!;
      const transition = readHistoryRecipeMintTransitionV1(command.recipeMintWitness, command);
      expect(transition?.successor, label).toBe(document);
      expect(document!.selection, label).toBe(selection);
    };
    try {
      // Digit keys: the direct opacity command.
      useEditorStore.getState().setLayerOpacity(layer.id, 0.5);
      expectWitnessedCommit('opacity digit');
      // Opacity slider: a settled gesture.
      const opacity = useEditorStore.getState().beginLayerOpacityChange(layer.id);
      if (opacity.status !== 'started') throw new Error('Expected an opacity token.');
      useEditorStore.getState().previewLayerOpacity(opacity.token, 0.3);
      useEditorStore.getState().commitLayerOpacityChange(opacity.token);
      expectWitnessedCommit('opacity gesture');
      // Filter menu / Inspector: add an effect node.
      useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
      expectWitnessedCommit('add effect');
      // Cmd+U: an adjustment layer.
      useEditorStore.getState().addAdjustmentLayer('hue-saturation');
      expectWitnessedCommit('add adjustment');
      // Effect slider release.
      const adjustment = useEditorStore.getState().document!.layers.find(candidate => candidate.type === 'adjustment')!;
      const draft = useEditorStore.getState().beginEffectParamChange(adjustment.id, adjustment.effects[0]!.id);
      if (draft.status !== 'started') throw new Error('Expected an effect parameter draft.');
      useEditorStore.getState().previewEffectParam(draft.token, 'saturation', [0.4, 0, 0, 0, 0, 0, 0]);
      expect(useEditorStore.getState().commitEffectParamChange(draft.token).status).toBe('committed');
      expectWitnessedCommit('effect slider release');
      const serializedDocuments = serialize.mock.calls.filter(([value]) => value instanceof Float32Array
        || (typeof value === 'object' && value !== null && 'layers' in value && 'selection' in value));
      expect(serializedDocuments.length, 'JSON.stringify calls that received a document or pixel buffer').toBe(0);
    } finally {
      serialize.mockRestore();
    }
  });

  it('keeps a genuine duplicate command blocked after supersession support', () => {
    installOperatorDocument();
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const recorded = useEditorStore.getState().history.undoStack[0]!;
    const result = mintHistoryRecipeV1(
      [recorded, recorded],
      { startIndex: 0, endIndex: 1 },
      { name: 'Duplicate', description: 'Must refuse.' },
    );

    expect(result.recipe).toBeNull();
    expect(result.blockers).toEqual([
      { historyIndex: 1, label: recorded.label, reason: 'duplicate-exact-step' },
    ]);
  });

  it('still refuses an all-or-nothing range containing an unwitnessed operator command', () => {
    const layer = installOperatorDocument();
    useEditorStore.getState().setLayerBlendMode(layer.id, 'multiply', false);
    useEditorStore.getState().setLayerLocked(layer.id, true, false);

    const result = mintWholeOperatorHistory('Mixed range');
    expect(result.recipe).toBeNull();
    expect(result.stepCount).toBe(1);
    expect(result.blockers).toEqual([
      { historyIndex: 1, label: 'Lock layer', reason: 'missing-exact-step' },
    ]);
  });

  it('refuses a compound multi-layer property gesture that one portable step cannot express', () => {
    const bottom = createRasterLayer({ id: 'operator-bottom', name: 'Bottom', width: 16, height: 16 });
    const top = createRasterLayer({ id: 'operator-top', name: 'Top', width: 16, height: 16 });
    useEditorStore.getState().setDocument(createDocument({
      id: 'operator-multi-document',
      name: 'Multi-layer',
      width: 16,
      height: 16,
      layers: [bottom, top],
      activeLayerId: top.id,
    }));
    useEditorStore.getState().setLayerSelection([bottom.id, top.id], top.id);
    useEditorStore.getState().setLayerOpacity(top.id, 0.4);

    const result = mintWholeOperatorHistory('Compound property');
    expect(result.recipe).toBeNull();
    expect(result.blockers).toEqual([
      { historyIndex: 0, label: 'Change layer opacity', reason: 'missing-exact-step' },
    ]);
  });

  it('refuses a local 3D LUT node instead of minting a non-portable asset reference', () => {
    installOperatorDocument();
    useEditorStore.getState().addEffectToActiveLayer('3d-lut');

    const result = mintWholeOperatorHistory('Local LUT');
    expect(result.recipe).toBeNull();
    expect(result.stepCount).toBe(0);
    expect(result.blockers).toEqual([
      { historyIndex: 0, label: 'Add LUT File', reason: 'missing-exact-step' },
    ]);
  });
});
