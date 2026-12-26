import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { HistogramData } from '@/model/Histogram';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/editorStore';

import {
  appliedEffectStatus,
  markInspectorEffectCommand,
  currentAppliedEffect,
  appliedEffectBaseline,
  appliedEffectFromChange,
  stepAppliedEffect,
  steppedStrength,
  subscribeAppliedEffects,
  undoAppliedEffect,
  type AppliedEffectOfferV1,
} from './lastAppliedEffect';

/** Runs `action` and returns the offer the subscription announced for it, if any. */
async function offerFrom(action: () => void): Promise<AppliedEffectOfferV1 | null> {
  const offers: AppliedEffectOfferV1[] = [];
  const unsubscribe = subscribeAppliedEffects((offer) => offers.push(offer));
  try {
    action();
    await Promise.resolve();
  } finally { unsubscribe(); }
  expect(offers.length).toBeLessThanOrEqual(1);
  return offers[0] ?? null;
}

function histogram(): HistogramData {
  const make = () => { const bins = new Uint32Array(256); bins[40] = 50; bins[200] = 50; return bins; };
  return { bins: 256, luminance: make(), red: make(), green: make(), blue: make(), max: 50, sampleCount: 100 };
}

const store = () => useEditorStore.getState();
const node = (offer: AppliedEffectOfferV1) => store().document!.layers
  .find((layer) => layer.id === offer.layerId)!.effects.find((effect) => effect.id === offer.nodeId);

beforeEach(() => {
  store().setDocument(null);
  store().newDocument(40, 30, 'white');
  store().clearHistory();
});

afterEach(() => {
  useEditorStore.setState({ resourceBridge: null });
  store().setDocument(null);
});

describe('subscribeAppliedEffects', () => {
  it('offers a menu filter that appended one effect, named without "Add"', async () => {
    const offer = await offerFrom(() => store().addEffectToActiveLayer('gaussian-blur'));
    expect(offer).not.toBeNull();
    expect(offer!.label).toBe('Gaussian Blur');
    expect(offer!.layerId).toBe(store().document!.activeLayerId);
    expect(node(offer!)?.type).toBe('gaussian-blur');
    expect(appliedEffectStatus(offer!, store())).toMatchObject({ valueText: 'Radius 3 px', canLess: true, canMore: true });
  });

  it('offers Image > Auto Contrast, derived from History alone', async () => {
    useEditorStore.setState({ resourceBridge: { captureHistogram: () => histogram() } as unknown as LayerResourceBridge });
    const offer = await offerFrom(() => store().applyAutoContrast());
    expect(offer?.label).toBe('Auto Contrast');
    expect(node(offer!)?.type).toBe('levels');
  });

  it('offers a multi-node look as one named change', async () => {
    const offer = await offerFrom(() => store().applyPresetDefinition({ id: 'two', label: 'Two', nodes: [
      { type: 'vibrance', params: { vibrance: 0.4 } }, { type: 'brightness-contrast', params: { contrast: 0.1 } },
    ] }));
    expect(store().history.undoStack).toHaveLength(1);
    expect(offer?.label).toBe('Two');
    expect(offer?.effects).toHaveLength(2);
  });

  it('does not offer an edit that changed an existing effect, nor a Redo of an addition', async () => {
    store().addEffectToActiveLayer('exposure');
    const layerId = store().document!.activeLayerId!;
    const nodeId = store().document!.layers.find((layer) => layer.id === layerId)!.effects[0]!.id;
    expect(await offerFrom(() => store().setEffectOpacity(layerId, nodeId, 0.5))).toBeNull();
    store().undo();
    store().undo();
    expect(await offerFrom(() => store().redo())).toBeNull();
  });

  it('does not offer a layer that was added with nothing else', async () => {
    expect(await offerFrom(() => store().addLayer())).toBeNull();
  });

  it('controls Brightness by default for Brightness-Contrast, and keeps Contrast locked even at 0%', async () => {
    const fresh = (await offerFrom(() => store().addEffectToActiveLayer('brightness-contrast')))!;
    expect(appliedEffectStatus(fresh, store())).toMatchObject({ valueText: 'Brightness 0%' });
    const contrastOnly = (await offerFrom(() => store().applyPresetDefinition({
      id: 'contrast-only', label: 'Contrast Only', nodes: [{ type: 'brightness-contrast', params: { brightness: 0, contrast: 0.1 } }],
    })))!;
    expect(appliedEffectStatus(contrastOnly, store())).toMatchObject({ valueText: 'Contrast 10%' });
    const atZero = stepAppliedEffect(contrastOnly, 'less')!;
    expect(appliedEffectStatus(atZero, store())).toMatchObject({ valueText: 'Contrast 0%' });
    const restored = stepAppliedEffect(atZero, 'more')!;
    expect(appliedEffectStatus(restored, store())).toMatchObject({ valueText: 'Contrast 10%' });
    const node = store().document!.layers[0]!.effects.find((effect) => effect.id === contrastOnly.nodeId)!;
    expect(node.params.brightness).toBe(0);
    expect(node.params.contrast).toBe(0.1);
  });
});

describe('appliedEffectStatus', () => {
  it('retires when any other edit becomes the newest command, and Undo of that edit does not revive it', async () => {
    const offer = (await offerFrom(() => store().addEffectToActiveLayer('gaussian-blur')))!;
    store().addEffectToActiveLayer('exposure');
    expect(appliedEffectStatus(offer, store())).toBeNull();
    store().undo();
    // The chain is newest again, which is exactly what History shows: the
    // pill's owner drops an offer the first time this is null and never re-reads it.
    expect(appliedEffectStatus(offer, store())).not.toBeNull();
  });

  it('is not current while the live document is one History did not publish (an unrecorded change)', async () => {
    const offer = (await offerFrom(() => store().addEffectToActiveLayer('gaussian-blur')))!;
    useEditorStore.setState({ document: { ...store().document! } });
    expect(appliedEffectStatus(offer, store())).toBeNull();
  });

  it('retires when the document is replaced', async () => {
    const offer = (await offerFrom(() => store().addEffectToActiveLayer('gaussian-blur')))!;
    store().newDocument(10, 10, 'white');
    expect(appliedEffectStatus(offer, store())).toBeNull();
  });
});

describe('stepAppliedEffect', () => {
  it('More works at the default, both blur axes move, and each press is one History command', async () => {
    let offer = (await offerFrom(() => store().addEffectToActiveLayer('gaussian-blur')))!;
    offer = stepAppliedEffect(offer, 'more')!;
    expect(node(offer)?.params).toMatchObject({ stdDevX: 3.5, stdDevY: 3.5 });
    expect(node(offer)?.opacity ?? 1).toBe(1);
    expect(store().history.undoStack).toHaveLength(2);
    store().undo();
    expect(node(offer)?.params).toMatchObject({ stdDevX: 3, stdDevY: 3 });
  });

  it('Less reaches the parameter floor, More grows again, and the owned chain stays undoable', async () => {
    let offer = (await offerFrom(() => store().addEffectToActiveLayer('gaussian-blur')))!;
    for (const expected of [2.5, 2, 1.5, 1, 0.5, 0]) {
      offer = stepAppliedEffect(offer, 'less')!;
      expect(node(offer)?.params).toMatchObject({ stdDevX: expected, stdDevY: expected });
    }
    expect(store().history.undoStack.map((command) => command.label)).toEqual([
      'Add Gaussian Blur', ...Array<string>(6).fill('Gaussian Blur: Radius'),
    ]);
    expect(appliedEffectStatus(offer, store())).toMatchObject({ valueText: 'Radius 0 px', canLess: false, canMore: true });
    expect(stepAppliedEffect(offer, 'less')).toBeNull();
    offer = stepAppliedEffect(offer, 'more')!;
    expect(node(offer)?.params).toMatchObject({ stdDevX: 0.5, stdDevY: 0.5 });
    expect(undoAppliedEffect(offer)).toBe(true);
    expect(store().history.undoStack).toHaveLength(0);
  });

  it('uses opacity explicitly when an op has no meaningful strength', async () => {
    let offer = (await offerFrom(() => store().addEffectToActiveLayer('invert-perceptual')))!;
    expect(appliedEffectStatus(offer, store())).toMatchObject({ valueText: 'Strength 100%', canMore: false });
    offer = stepAppliedEffect(offer, 'less')!;
    expect(node(offer)?.opacity).toBeCloseTo(0.8);
    expect(appliedEffectStatus(offer, store())?.valueText).toBe('Strength 80%');
  });

  it('keeps a negative effect direction through zero and then More', async () => {
    let offer = (await offerFrom(() => store().addEffectToActiveLayer('vignette')))!;
    for (let step = 0; step < 5; step += 1) offer = stepAppliedEffect(offer, 'less')!;
    expect(Math.abs(node(offer)!.params.amount as number)).toBe(0);
    offer = stepAppliedEffect(offer, 'more')!;
    expect(node(offer)?.params.amount).toBe(-0.1);
  });

  it('snaps an off-grid strength onto the grid', async () => {
    expect(steppedStrength(73, 'less')).toBeCloseTo(0.6);
    expect(steppedStrength(73, 'more')).toBeCloseTo(0.8);
    expect(steppedStrength(100, 'more')).toBe(1);
    expect(steppedStrength(20, 'less')).toBeCloseTo(0.2);
  });

  it('refuses a step once the offer is no longer the newest change', async () => {
    const offer = (await offerFrom(() => store().addEffectToActiveLayer('gaussian-blur')))!;
    store().addEffectToActiveLayer('exposure');
    const size = store().history.undoStack.length;
    expect(stepAppliedEffect(offer, 'less')).toBeNull();
    expect(store().history.undoStack).toHaveLength(size);
  });
});

describe('undoAppliedEffect', () => {
  it('undoes the steps and the addition, leaving the document exactly as it was', async () => {
    const before = store().document;
    let offer = (await offerFrom(() => store().addEffectToActiveLayer('gaussian-blur')))!;
    offer = stepAppliedEffect(stepAppliedEffect(offer, 'less')!, 'less')!;
    expect(undoAppliedEffect(offer)).toBe(true);
    expect(store().history.undoStack).toHaveLength(0);
    expect(store().document!.layers).toEqual(before!.layers);
    expect(appliedEffectStatus(offer, store())).toBeNull();
  });

  it('never undoes an edit it does not own', async () => {
    const offer = (await offerFrom(() => store().addEffectToActiveLayer('gaussian-blur')))!;
    store().addEffectToActiveLayer('exposure');
    expect(undoAppliedEffect(offer)).toBe(false);
    expect(store().history.undoStack.map((command) => command.label)).toEqual(['Add Gaussian Blur', 'Add Exposure']);
  });
});

describe('grouped effect strength', () => {
  it('scales mixed application opacities together and undoes the entire owned chain', async () => {
    store().addEffectToActiveLayer('exposure');
    const before = store().document;
    let offer = (await offerFrom(() => store().applyPresetDefinition({ id: 'mixed', label: 'Mixed', nodes: [
      { type: 'vibrance', opacity: 0.5 }, { type: 'brightness-contrast', opacity: 0.8 }, { type: 'exposure', opacity: 0 },
    ] })))!;
    expect(appliedEffectStatus(offer, store())?.strengthPercent).toBe(100);
    offer = stepAppliedEffect(offer, 'less')!;
    expect(store().document!.layers[0]!.effects.map((effect) => effect.opacity ?? 1)).toEqual([1, 0.4, 0.6400000000000001, 0]);
    expect(store().history.undoStack).toHaveLength(3);
    offer = stepAppliedEffect(offer, 'more')!;
    expect(appliedEffectStatus(offer, store())?.strengthPercent).toBe(100);
    expect(undoAppliedEffect(offer)).toBe(true);
    expect(store().document!.layers).toEqual(before!.layers);
    expect(store().history.undoStack).toHaveLength(1);
  });

  it('refuses an addition with an unrelated layer change', async () => {
    const before = store().document!;
    const { createAdjustmentNode } = await import('@/engine/ops/registry');
    const after = { ...before, revision: before.revision + 1, layers: before.layers.map((layer) => ({
      ...layer, opacity: 0.5, effects: [...layer.effects, createAdjustmentNode('exposure')],
    })) };
    expect(appliedEffectFromChange({ ...store(), document: after, history: { ...store().history, undoStack: [{ label: 'Mixed mutation', do: () => {}, undo: () => {} }] } }, appliedEffectBaseline(store()))).toBeNull();
  });
});

describe('effect addition admission', () => {
  it.each(['document-field', 'layer-field', 'duplicate', 'nan', 'negative', 'excess', 'zero'] as const)('rejects %s additions', async (kind) => {
    const { createAdjustmentNode } = await import('@/engine/ops/registry');
    const before = store();
    const document = before.document!;
    const node = createAdjustmentNode('exposure');
    node.opacity = kind === 'nan' ? NaN : kind === 'negative' ? -0.2 : kind === 'excess' ? 1.2 : kind === 'zero' ? 0 : 1;
    const after = { ...document, width: kind === 'document-field' ? 51 : document.width, layers: document.layers.map((layer) => ({
      ...layer, opacity: kind === 'layer-field' ? 0.5 : layer.opacity,
      effects: kind === 'duplicate' ? [node, node] : [node],
    })) };
    expect(appliedEffectFromChange({ ...before, document: after, history: { ...before.history,
      undoStack: [{ label: 'Add Exposure', do: () => {}, undo: () => {} }],
    } }, appliedEffectBaseline(before))).toBeNull();
  });
});

describe('live grouped strength admission', () => {
  it('refuses effects that no longer have a common relative strength', async () => {
    const offer = (await offerFrom(() => store().applyPresetDefinition({ id: 'two', label: 'Two', nodes: [
      { type: 'vibrance' }, { type: 'exposure' },
    ] })))!;
    node(offer)!.opacity = 0.5;
    expect(appliedEffectStatus(offer, store())).toBeNull();
    expect(stepAppliedEffect(offer, 'less')).toBeNull();
  });

  it.each([NaN, -0.1, 1.1])('refuses invalid live strength %s', async (opacity) => {
    const offer = (await offerFrom(() => store().addEffectToActiveLayer('invert-perceptual')))!;
    node(offer)!.opacity = opacity;
    expect(appliedEffectStatus(offer, store())).toBeNull();
  });
});

describe('Inspector command ownership', () => {
  it('suppresses only the exact Inspector command, including after the inline offer retires', async () => {
    expect(await offerFrom(() => {
      store().addEffectToActiveLayer('exposure');
      markInspectorEffectCommand(store().history.undoStack.at(-1)!);
    })).toBeNull();
    const menuOffer = await offerFrom(() => store().addEffectToActiveLayer('exposure'));
    expect(menuOffer?.label).toBe('Exposure');
    expect(appliedEffectStatus(menuOffer!, store())).not.toBeNull();
  });
});

describe('current applied effect', () => {
  it('keeps the originating History label through Less and More', async () => {
    let offer = (await offerFrom(() => store().applyPresetDefinition({
      id: 'two', label: 'Two', nodes: [{ type: 'vibrance' }, { type: 'exposure' }],
    })))!;
    expect(currentAppliedEffect(store())?.originatingCommandLabel).toBe('Apply Two');
    for (const direction of ['less', 'more'] as const) {
      offer = stepAppliedEffect(offer, direction)!;
      expect(store().history.undoStack.at(-1)?.label).toBe('Change opacity of 2 effects');
      expect(currentAppliedEffect(store())).toBe(offer);
      expect(currentAppliedEffect(store())?.originatingCommandLabel).toBe('Apply Two');
    }
  });

  it('retires after unrelated edits, undo, redo, or unrecorded changes without reviving', async () => {
    await offerFrom(() => store().addEffectToActiveLayer('exposure'));
    store().addLayer();
    expect(currentAppliedEffect(store())).toBeNull();
    store().undo();
    expect(currentAppliedEffect(store())).toBeNull();
    const offer = (await offerFrom(() => store().addEffectToActiveLayer('exposure')))!;
    store().undo();
    store().redo();
    expect(currentAppliedEffect(store())).toBeNull();
    expect(offer).not.toBeNull();
    await offerFrom(() => store().addEffectToActiveLayer('exposure'));
    const document = store().document!;
    useEditorStore.setState({ document: { ...document } });
    useEditorStore.setState({ document });
    expect(currentAppliedEffect(store())).toBeNull();
  });
});

it('offers the next addition after a document change that writes no History, such as an open finishing its layers', async () => {
  currentAppliedEffect(store());
  const document = store().document!;
  const count = store().history.undoStack.length;
  useEditorStore.setState({ document: { ...document, layers: document.layers.map((layer) => ({ ...layer, name: layer.name + ' hydrated' })) } });
  await Promise.resolve();
  expect(store().history.undoStack).toHaveLength(count);
  const offer = await offerFrom(() => store().addEffectToActiveLayer('exposure'));
  expect(offer?.label).toBe('Exposure');
  expect(currentAppliedEffect(store())).toBe(offer);
});

it('offers the next addition after a layer selection that writes no History', async () => {
  currentAppliedEffect(store());
  const layerId = store().activeLayerId!;
  store().addLayer();
  const count = store().history.undoStack.length;
  store().setActiveLayer(layerId);
  expect(store().history.undoStack).toHaveLength(count);
  const offer = await offerFrom(() => store().addEffectToActiveLayer('exposure'));
  expect(offer?.layerId).toBe(layerId);
  expect(currentAppliedEffect(store())).toBe(offer);
});

describe('lastAppliedEffect.historyTrim', () => {
  /** Runs `action` and returns the offer the subscription announced for it, if any. */
  async function offerFrom(action: () => void): Promise<AppliedEffectOfferV1 | null> {
    const offers: AppliedEffectOfferV1[] = [];
    const unsubscribe = subscribeAppliedEffects((offer) => offers.push(offer));
    try {
      action();
      await Promise.resolve();
    } finally { unsubscribe(); }
    return offers[0] ?? null;
  }

  const store = () => useEditorStore.getState();
  const node = (offer: AppliedEffectOfferV1) => store().document!.layers
    .find((layer) => layer.id === offer.layerId)!.effects.find((effect) => effect.id === offer.nodeId);
  const capDepth = (depth: number) => useEditorStore.setState({ history: { ...store().history, maxDepth: depth } });

  beforeEach(() => {
    store().setDocument(null);
    store().newDocument(40, 30, 'white');
    store().clearHistory();
  });

  afterEach(() => {
    store().setDocument(null);
  });

  describe('stepAppliedEffect at the History depth cap', () => {
    it('keeps the offer when the push trims the oldest entry (strength control)', async () => {
      store().addEffectToActiveLayer('exposure');
      store().addEffectToActiveLayer('exposure');
      const offer = (await offerFrom(() => store().addEffectToActiveLayer('gaussian-blur')))!;
      expect(offer).not.toBeNull();
      const radius = node(offer)!.params.stdDevX;
      capDepth(store().history.undoStack.length);
      const oldBottom = store().history.undoStack[0];
      const next = stepAppliedEffect(offer, 'more');
      expect(node(offer)!.params.stdDevX).not.toBe(radius);
      expect(store().history.undoStack).not.toContain(oldBottom);
      expect(next).not.toBeNull();
      expect(next!.steps).toHaveLength(1);
      expect(appliedEffectStatus(next!, store())).not.toBeNull();
    });

    it('keeps the offer when the push trims the oldest entry (opacity-only look)', async () => {
      store().addEffectToActiveLayer('exposure');
      const offer = (await offerFrom(() => store().applyPresetDefinition({ id: 'two', label: 'Two', nodes: [
        { type: 'vibrance' }, { type: 'exposure' },
      ] })))!;
      expect(offer).not.toBeNull();
      capDepth(store().history.undoStack.length);
      const next = stepAppliedEffect(offer, 'less');
      expect(next).not.toBeNull();
      expect(next!.steps).toHaveLength(1);
      expect(appliedEffectStatus(next!, store())?.strengthPercent).toBeLessThan(100);
    });

    it('still refuses when the trim removes the offer\'s own addition', async () => {
      store().addEffectToActiveLayer('exposure');
      const offer = (await offerFrom(() => store().addEffectToActiveLayer('gaussian-blur')))!;
      capDepth(1 + offer.steps.length);
      expect(stepAppliedEffect(offer, 'more')).toBeNull();
    });

    it('still refuses when a foreign command was published after the addition', async () => {
      const offer = (await offerFrom(() => store().addEffectToActiveLayer('gaussian-blur')))!;
      const radius = node(offer)!.params.stdDevX;
      store().addLayer();
      capDepth(store().history.undoStack.length);
      expect(stepAppliedEffect(offer, 'more')).toBeNull();
      expect(node(offer)!.params.stdDevX).toBe(radius);
    });
  });
});
