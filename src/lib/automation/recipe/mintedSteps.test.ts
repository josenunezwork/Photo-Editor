import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import {
  assertMintedStepReplayAuthority,
  executeMintedRecipeStep,
} from './mintedSteps';
import { type AutomationMintedRecipeStep } from './recipeTypes';
import { AUTOMATION_MINTED_RECIPE_TAG } from './recipeValidation';
import { mintHistoryRecipeV1 } from './historyRecipeRecorder';
import { readHistoryRecipeMintWitnessV1 } from './historyRecipeMintWitness';

function fixture(revision = 5, options: { locked?: boolean } = {}) {
  const raster = createRasterLayer({
    id: 'raster-private-id',
    name: 'Confidential raster',
    width: 16,
    height: 16,
    locked: options.locked ?? false,
  });
  const document = createDocument({
    id: 'document-private-id',
    name: 'Sensitive document',
    width: 16,
    height: 16,
    layers: [raster],
    activeLayerId: raster.id,
  });
  document.revision = revision;
  return document;
}

function seed(document = fixture()) {
  useEditorStore.getState().setDocument(document);
  return document;
}

describe('executeMintedRecipeStep (ADR 0030)', () => {
  beforeEach(() => {
    seed();
  });

  it('adds a layer-scoped minted effect with the frozen reviewed values, one exact +1 revision', async () => {
    const before = useEditorStore.getState().document!;
    const outcome = await executeMintedRecipeStep({
      type: 'minted-effect-add',
      op: 'gaussian-blur',
      scope: 'layer',
      params: { stdDevX: 2, stdDevY: 2 },
      opacityBps: 9_000,
    });
    expect(outcome.status).toBe('applied');
    expect(outcome.documentRevisionBefore).toBe(before.revision);
    expect(outcome.documentRevisionAfter).toBe(before.revision + 1);
    const after = useEditorStore.getState().document!;
    expect(after.revision).toBe(before.revision + 1);
    const layer = after.layers.find((candidate) => candidate.id === after.activeLayerId)!;
    expect(layer.effects).toHaveLength(1);
    expect(layer.effects[0]!.type).toBe('gaussian-blur');
    expect(layer.effects[0]!.params.stdDevX).toBe(2);
    expect(layer.effects[0]!.params.stdDevY).toBe(2);
    expect(layer.effects[0]!.opacity).toBeCloseTo(0.9);
    const command = useEditorStore.getState().history.undoStack[useEditorStore.getState().history.undoStack.length - 1];
    expect(command?.recipeMintWitness).toBeDefined();
  });

  it('propagates immutable parent recipe lineage into the committed history witness', async () => {
    await executeMintedRecipeStep({
      type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer', params: { stdDevX: 2, stdDevY: 2 },
    }, { recipeLineage: { parentRecipeId: 'recorded-1', parentRecipeDigest: 'a'.repeat(64), stepIndex: 0 } });
    const history = useEditorStore.getState().history.undoStack;
    const command = history[history.length - 1]!;
    expect(readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command)?.lineage).toEqual({
      parentRecipeId: 'recorded-1', parentRecipeDigest: 'a'.repeat(64), producer: 'minted-recipe-replay', stepIndex: 0,
    });
    expect(mintHistoryRecipeV1([command], { startIndex: 0, endIndex: 0 }, { name: 'Second generation', description: 'Keeps ancestry.' }).receipt?.lineage).toEqual([
      { parentRecipeId: 'recorded-1', parentRecipeDigest: 'a'.repeat(64), producer: 'minted-recipe-replay', stepIndex: 0 },
    ]);
  });

  it('adds a document-scoped minted effect as a new adjustment layer', async () => {
    const before = useEditorStore.getState().document!;
    const outcome = await executeMintedRecipeStep({
      type: 'minted-effect-add',
      op: 'sharpen',
      scope: 'document',
    });
    expect(outcome.status).toBe('applied');
    const after = useEditorStore.getState().document!;
    expect(after.layers).toHaveLength(before.layers.length + 1);
    const added = after.layers[after.layers.length - 1]!;
    expect(added.type).toBe('adjustment');
    expect(added.effects[0]!.type).toBe('sharpen');
  });

  it('adds a minted adjustment through the same closed grammar', async () => {
    const outcome = await executeMintedRecipeStep({
      type: 'minted-adjustment-add',
      op: 'brightness-contrast',
      scope: 'layer',
      params: { brightness: 0.2, contrast: 0.1 },
    });
    expect(outcome.status).toBe('applied');
    const after = useEditorStore.getState().document!;
    const layer = after.layers.find((candidate) => candidate.id === after.activeLayerId)!;
    expect(layer.effects[0]!.type).toBe('brightness-contrast');
    expect(layer.effects[0]!.params.brightness).toBe(0.2);
  });

  it('replays minted layer properties on the active layer', async () => {
    const outcome = await executeMintedRecipeStep({
      type: 'minted-layer-property',
      visible: true,
      opacityBps: 8_000,
      blendMode: 'multiply',
    });
    expect(outcome.status).toBe('applied');
    const after = useEditorStore.getState().document!;
    const layer = after.layers.find((candidate) => candidate.id === after.activeLayerId)!;
    expect(layer.opacity).toBeCloseTo(0.8);
    expect(layer.blendMode).toBe('multiply');
    expect(layer.visible).toBe(true);
  });

  it('replays a saved step that hides a layer as one step, whose Undo shows that layer again', async () => {
    const id = useEditorStore.getState().document!.activeLayerId!;
    const visible = () => useEditorStore.getState().document!.layers.find((candidate) => candidate.id === id)!.visible;
    const depth = useEditorStore.getState().history.undoStack.length;
    expect(visible()).toBe(true);
    const outcome = await executeMintedRecipeStep({ type: 'minted-layer-property', visible: false });
    expect(outcome.status).toBe('applied');
    expect([visible(), useEditorStore.getState().history.undoStack.length]).toEqual([false, depth + 1]);
    useEditorStore.getState().undo();
    expect(visible()).toBe(true);
    useEditorStore.getState().redo();
    expect(visible()).toBe(false);
  });

  it('reports a no-op, never an unearned revision, when the desired state already holds', async () => {
    const before = useEditorStore.getState().document!;
    const outcome = await executeMintedRecipeStep({
      type: 'minted-layer-property',
      visible: true,
    });
    expect(outcome.status).toBe('no-op');
    expect(useEditorStore.getState().document!.revision).toBe(before.revision);
  });

  it('refuses an op outside the closed reviewed-edit grammar', async () => {
    await expect(
      executeMintedRecipeStep({
        type: 'minted-effect-add',
        op: 'not-a-real-op',
        scope: 'layer',
      }),
    ).rejects.toThrow(/closed reviewed-edit grammar/);
  });

  it('refuses a locked target layer', async () => {
    seed(fixture(5, { locked: true }));
    await expect(
      executeMintedRecipeStep({
        type: 'minted-layer-property',
        opacityBps: 4_000,
      }),
    ).rejects.toThrow(/locked, missing, or incompatible/);
  });
});

describe('assertMintedStepReplayAuthority (ADR 0030 belt)', () => {
  const steps: AutomationMintedRecipeStep[] = [
    { type: 'minted-layer-property', visible: false },
  ];

  it('throws when minted steps replay without the mint provenance tag', () => {
    expect(() => assertMintedStepReplayAuthority({ steps, tags: ['agent-run'] }))
      .toThrow(AUTOMATION_MINTED_RECIPE_TAG);
    expect(() => assertMintedStepReplayAuthority({ steps, tags: ['agent-run', AUTOMATION_MINTED_RECIPE_TAG] }))
      .not.toThrow();
    expect(() => assertMintedStepReplayAuthority({ steps: [{ type: 'fit-to-window' }], tags: [] }))
      .not.toThrow();
  });
});
