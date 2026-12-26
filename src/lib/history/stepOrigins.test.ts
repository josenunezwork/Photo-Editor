import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { mintHistoryRecipeV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import { lookStepWitness } from '@/lib/automation/recipe/lookStep';
import { putLookOn } from '@/lib/effect/putLookOn';
import { getPreset } from '@/engine/ops/presets';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { visitHistoryStep } from '@/state/visitHistoryStep';
import { takeOutStep } from '@/ui/panels/historyStepActions';
import { watchStepOrigins } from '@/ui/panels/watchStepOrigins';

import { stepOriginOf, takeOutRefusal } from './stepOrigins';

const store = () => useEditorStore.getState();
const steps = () => store().history.undoStack;
const effects = () => store().document!.layers.flatMap((layer) => layer.effects.map((effect) => effect.type));
const refusalOf = (index: number) => takeOutRefusal(store().document!, stepOriginOf(steps()[index]!));

let stop = () => undefined as void;
beforeEach(() => {
  store().setDocument(createBlankDocument(40, 30));
  stop = watchStepOrigins();
});
afterEach(() => { stop(); });

describe('taking a step out of the middle', () => {
  it('takes a live effect out, keeps what came after, and Undo brings it back', () => {
    store().addEffectToActiveLayer('gaussian-blur');
    store().addEffectToActiveLayer('brightness-contrast');
    expect(takeOutStep(steps()[0]!)).toBe('Gaussian Blur');
    expect(steps().at(-1)!.label).toBe('Take out Gaussian Blur');
    expect(effects()).toEqual(['brightness-contrast']);
    expect(steps()).toHaveLength(3);
    expect(refusalOf(0)).toBe('gone');
    store().undo();
    expect(effects()).toEqual(['gaussian-blur', 'brightness-contrast']);
    expect(refusalOf(0)).toBeNull();
  });

  it('takes an adjustment layer out', () => {
    store().addAdjustmentLayer('brightness-contrast');
    const layers = store().document!.layers.length;
    store().addEffectToActiveLayer('gaussian-blur');
    expect(refusalOf(0)).toBeNull();
    expect(takeOutStep(steps()[0]!)).not.toBeNull();
    expect(store().document!.layers).toHaveLength(layers - 1);
  });

  it('refuses a step that added nothing of its own, and one on a locked layer', () => {
    store().addEffectToActiveLayer('gaussian-blur');
    const before = store().document!;
    store().commitDocumentChange('Change layer opacity', before, { ...before, layers: before.layers.map((layer) => ({ ...layer, opacity: 0.5 })) });
    expect(refusalOf(steps().length - 1)).toBe('other');
    store().setLayerLocked(store().document!.activeLayerId!, true);
    expect(refusalOf(0)).toBe('locked');
    expect(takeOutStep(steps()[0]!)).toBeNull();
  });

  it('refuses a step on a layer in a locked group', () => {
    store().addEffectToActiveLayer('gaussian-blur');
    store().groupActiveLayer();
    const group = store().document!.layers.find((layer) => layer.type === 'group')!;
    store().setLayerLocked(group.id, true);
    expect(refusalOf(0)).toBe('group-locked');
    expect(takeOutStep(steps()[0]!)).toBeNull();
    expect(effects()).toEqual(['gaussian-blur']);
  });
});

describe('a visit to an earlier step', () => {
  it('leaves every step and the chosen layer as they were, and stays away once the photo was edited meanwhile', async () => {
    const photo = store().activeLayerId!;
    store().addEffectToActiveLayer('gaussian-blur');
    store().addAdjustmentLayer('brightness-contrast');
    store().setLayerSelection([photo], photo);
    const { history } = store();
    expect(await visitHistoryStep(0, ({ document }) => document!.layers.length)).toBe(1);
    expect(steps()).toEqual(history.undoStack);
    expect(store().history.redoStack).toEqual([]);
    expect(store().document!.layers).toHaveLength(2);
    expect(store().activeLayerId).toBe(photo);

    const visit = visitHistoryStep(0, () => 'looked');
    store().addEffectToActiveLayer('brightness-contrast');
    expect(await visit).toBeNull();
    expect(steps()).toHaveLength(3);
  });
});

describe('a Look among saved steps', () => {
  const minted = () => mintHistoryRecipeV1(steps(), { startIndex: 0, endIndex: steps().length - 1 }, { name: 'Look', description: '' });

  it('is saved by its name at full strength, and only the last of two', () => {
    putLookOn(getPreset('vivid')!, 1, undefined, undefined, lookStepWitness);
    putLookOn(getPreset('matte-fade')!, 1, undefined, undefined, lookStepWitness);
    expect(minted().recipe?.steps).toEqual([{ type: 'apply-look-preset', presetId: 'matte-fade' }]);
  });

  it('is not saved when weakened, since a saved step would put it on at full strength', () => {
    putLookOn(getPreset('vivid')!, 0.5, undefined, undefined, lookStepWitness);
    expect(minted().recipe).toBeNull();
  });
});
