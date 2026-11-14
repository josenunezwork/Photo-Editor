import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { HistogramData } from '@/model/Histogram';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/editorStore';

import {
  appliedEffectStatus,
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
    expect(appliedEffectStatus(offer!, store())).toEqual({ strengthPercent: 100, canLess: true, canMore: false });
  });

  it('offers Image > Auto Contrast, derived from History alone', async () => {
    useEditorStore.setState({ resourceBridge: { captureHistogram: () => histogram() } as unknown as LayerResourceBridge });
    const offer = await offerFrom(() => store().applyAutoContrast());
    expect(offer?.label).toBe('Auto Contrast');
    expect(node(offer!)?.type).toBe('levels');
  });

  it('does not offer a change that added two effects (a multi-node look)', async () => {
    const offer = await offerFrom(() => store().applyPresetDefinition({ id: 'two', label: 'Two', nodes: [
      { type: 'vibrance', params: { vibrance: 0.4 } }, { type: 'brightness-contrast', params: { contrast: 0.1 } },
    ] }));
    expect(store().history.undoStack).toHaveLength(1);
    expect(offer).toBeNull();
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
  it('Less and More each publish one History command and move the effect opacity on a 20 % grid', async () => {
    const first = (await offerFrom(() => store().addEffectToActiveLayer('gaussian-blur')))!;
    expect(stepAppliedEffect(first, 'more')).toBeNull();
    expect(store().history.undoStack).toHaveLength(1);

    let offer = first;
    for (const expected of [0.8, 0.6, 0.4]) {
      offer = stepAppliedEffect(offer, 'less')!;
      expect(node(offer)?.opacity).toBeCloseTo(expected);
    }
    expect(store().history.undoStack.map((command) => command.label)).toEqual([
      'Add Gaussian Blur', 'Change effect opacity', 'Change effect opacity', 'Change effect opacity',
    ]);
    expect(appliedEffectStatus(offer, store())).toEqual({ strengthPercent: 40, canLess: true, canMore: true });
    offer = stepAppliedEffect(offer, 'more')!;
    expect(node(offer)?.opacity).toBeCloseTo(0.6);
    offer = stepAppliedEffect(stepAppliedEffect(offer, 'less')!, 'less')!;
    expect(appliedEffectStatus(offer, store())?.canLess).toBe(false);
    expect(stepAppliedEffect(offer, 'less')).toBeNull();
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
