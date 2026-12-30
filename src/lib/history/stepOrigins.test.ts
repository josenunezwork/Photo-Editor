import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { mintHistoryRecipeV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import { lookStepWitness } from '@/lib/automation/recipe/lookStep';
import { followPixelMoves } from '@/lib/document/layerPixelRecord';
import { putLookOn } from '@/lib/effect/putLookOn';
import { getPreset } from '@/engine/ops/presets';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useHistoryBrushStore } from '@/state/historyBrushStore';
import { visitHistoryStep } from '@/state/visitHistoryStep';
import { keepHistoryBrushPixels } from '@/ui/canvas/hooks/historyBrushPixels';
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

  it('does not touch History when visiting the current step', async () => {
    store().addEffectToActiveLayer('gaussian-blur');
    const before = store().history;
    let changed = 0;
    const unsub = useEditorStore.subscribe((state, previous) => {
      if (state.history !== previous.history) changed += 1;
    });
    expect(await visitHistoryStep(0, ({ history }) => history.undoStack.length)).toBe(1);
    unsub();
    expect(changed).toBe(0);
    expect(store().history).toBe(before);
  });

  it('History Brush resolves a new empty layer on an unopened document without traversing History, and drops stale layer reads', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    const flushFrames = async () => {
      for (let pass = 0; pass < 3; pass += 1) {
        while (frames.length > 0) frames.shift()!(0);
        await new Promise((resolve) => { setTimeout(resolve, 0); });
      }
    };
    const copied: string[] = [];
    const compositor = {
      isContextLost: () => false,
      copyLayerTexture: (sourceId: string) => { copied.push(sourceId); return true; },
      captureLayerResourceWitness: () => ({ id: 'w' }),
      isLayerResourceOpaqueGpu: async () => true,
      disposeLayerResource: () => undefined,
      stageCloneMergedSource: () => undefined,
      resources: { getTexture: () => ({}) },
    } as unknown as Compositor;
    let historyChanges = 0;
    const unsub = useEditorStore.subscribe((state, previous) => {
      if (state.history !== previous.history) historyChanges += 1;
    });
    const stopBrush = keepHistoryBrushPixels({ current: compositor });
    try {
      // Starting on the initial layer queues a frame-delayed read, then adding an empty layer makes it stale.
      store().addLayer({ name: 'Empty' });
      const emptyId = store().document!.activeLayerId!;
      const beforeHistory = store().history;
      historyChanges = 0;
      await flushFrames();

      expect(useHistoryBrushStore.getState().refusal).toBeNull();
      expect(useHistoryBrushStore.getState().pixels).toEqual({ layerId: emptyId, document: null, seeThrough: true });
      expect(historyChanges).toBe(0);
      expect(store().history).toBe(beforeHistory);
      expect(copied).toEqual([]);

      // Once History starts later than opening, the layer existed at the new start and is copied instead of treated as empty.
      const prevHistory = store().history;
      store().clearHistory();
      followPixelMoves(store().document!.id, prevHistory, store().history, true);
      await flushFrames();
      expect(copied).toEqual([emptyId]);
    } finally {
      stopBrush();
      unsub();
      useHistoryBrushStore.setState({ refusal: null, pixels: null, marked: null });
      vi.unstubAllGlobals();
    }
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
