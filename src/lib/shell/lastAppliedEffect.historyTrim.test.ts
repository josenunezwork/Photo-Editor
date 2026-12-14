import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useEditorStore } from '@/state/editorStore';

import {
  appliedEffectStatus,
  stepAppliedEffect,
  subscribeAppliedEffects,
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
