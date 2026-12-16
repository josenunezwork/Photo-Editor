import { describe, expect, it } from 'vitest';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import {
  matchesCreativePartnerExistingGraphSourceV1, preservesCreativePartnerExistingGraphV1,
  snapshotCreativePartnerExistingGraphV1,
} from './existingGraphSnapshot';

const effect = (id: string, value = 0.5): AdjustmentNode => ({ id, type: 'exposure', params: { exposure: value }, enabled: true });
const noAppend = { baseEffectIds: [], layerIds: [] };
function source(count = 1): Document {
  const doc = createDocument({ id: 'photo', name: 'Edited original', width: 5, height: 3,
    layers: Array.from({ length: count }, (_, index) => createRasterLayer({ id: `source-${index}`, name: `Source ${index}`, width: 5, height: 3 })),
    embeddedColorProfile: new Uint8Array([3, 17, 29]),
  });
  doc.layers[0].effects = [
    { ...effect('user-exposure'), opacity: 0.37 },
    { id: 'user-temperature', type: 'color-temperature', params: { temperature: 0 }, enabled: false, opacity: 0 },
  ];
  return doc;
}
function snapshot(doc: Document) {
  const result = snapshotCreativePartnerExistingGraphV1(doc);
  if (result.code !== 'snapshotted') throw new Error(`Fixture not admitted: ${result.reason}`);
  return result;
}

describe('existing graph structural preservation', () => {
  it('detaches all snapshot values from mutable model, params and profile aliases', () => {
    const doc = source();
    const receipt = snapshot(doc);
    const retained = structuredClone(receipt);
    expect(matchesCreativePartnerExistingGraphSourceV1(receipt, structuredClone(doc))).toBe(true);
    doc.layers[0].effects[0].params.exposure = 0.8;
    doc.layers[0].offset.x = 2;
    doc.embeddedColorProfile![1] = 255;
    expect(receipt).toEqual(retained);
    expect(Object.isFrozen(receipt.layers[0].effects)).toBe(true);
    expect(Object.isFrozen(receipt.topology.requiredRasterLayerIds)).toBe(true);
    expect(matchesCreativePartnerExistingGraphSourceV1(receipt, doc)).toBe(false);
  });

  it('permits precisely named appended CP suffixes without absorbing the existing zero/disabled effects', () => {
    const original = source();
    const receipt = snapshot(original);
    const candidate = structuredClone(original);
    candidate.layers[0].effects.push(effect('cp-exposure'));
    candidate.revision += 1;
    expect(preservesCreativePartnerExistingGraphV1(receipt, candidate, { baseEffectIds: ['cp-exposure'], layerIds: [] })).toBe(true);
    expect(preservesCreativePartnerExistingGraphV1(receipt, candidate, noAppend)).toBe(false);
    expect(preservesCreativePartnerExistingGraphV1(receipt, candidate, { baseEffectIds: ['user-temperature'], layerIds: [] })).toBe(false);
    expect(matchesCreativePartnerExistingGraphSourceV1(receipt, candidate)).toBe(false);
    expect(original.layers[0].effects).toHaveLength(2);
  });

  const mutations: Array<[string, (doc: Document) => void]> = [
    ['order', (doc) => { doc.layers[0].effects.reverse(); }],
    ['removed neutral', (doc) => { doc.layers[0].effects.pop(); }],
    ['enabled', (doc) => { doc.layers[0].effects[1].enabled = true; }],
    ['partial opacity', (doc) => { doc.layers[0].effects[0].opacity = 1; }],
    ['absent opacity', (doc) => { delete doc.layers[0].effects[1].opacity; }],
    ['parameter', (doc) => { doc.layers[0].effects[0].params.exposure = 0.6; }],
    ['native node ID', (doc) => { doc.layers[0].effects[0].id = 'cp-adopted'; }],
    ['layer ID', (doc) => { doc.layers[0].id = 'flattened'; }],
    ['name', (doc) => { doc.layers[0].name = 'Replaced'; }],
    ['lock', (doc) => { doc.layers[0].locked = true; }],
    ['document geometry', (doc) => { doc.width = 6; }],
    ['document profile', (doc) => { doc.embeddedColorProfile![0] = 0; }],
  ];
  it.each(mutations)('rejects foreign %s changes instead of adopting them as owned edits', (_, change) => {
    const original = source();
    const receipt = snapshot(original);
    const candidate = structuredClone(original);
    change(candidate);
    expect(preservesCreativePartnerExistingGraphV1(receipt, candidate, noAppend)).toBe(false);
  });

  it('preserves S3 source layers, alpha metadata and disabled mask under one named new top adjustment', () => {
    const original = source(2);
    original.layers[1].opacity = 0.47;
    original.layers[1].hasMask = true;
    original.layers[1].maskEnabled = false;
    const receipt = snapshot(original);
    const candidate = structuredClone(original);
    candidate.layers.push(createAdjustmentLayer({ id: 'cp-top', name: 'Owned treatment', width: 5, height: 3,
      effects: [effect('cp-effect')], adjustmentScope: 'backdrop' }));
    candidate.activeLayerId = 'cp-top';
    candidate.revision += 1;
    const appended = { baseEffectIds: [], layerIds: ['cp-top'] };
    expect(preservesCreativePartnerExistingGraphV1(receipt, candidate, appended)).toBe(true);
    for (const mutate of [
      (doc: Document) => { doc.layers[1].maskEnabled = true; },
      (doc: Document) => { doc.layers[1].opacity = 1; },
      (doc: Document) => { [doc.layers[0], doc.layers[1]] = [doc.layers[1], doc.layers[0]]; },
      (doc: Document) => { doc.layers[0].effects.push(effect('illicit-base')); },
    ]) {
      const altered = structuredClone(candidate);
      mutate(altered);
      expect(preservesCreativePartnerExistingGraphV1(receipt, altered, appended)).toBe(false);
    }
    candidate.layers[0].effects.push(effect('cp-base'));
    expect(preservesCreativePartnerExistingGraphV1(receipt, candidate, { baseEffectIds: ['cp-base'], layerIds: ['cp-top'] })).toBe(false);
  });

  it('rejects flattening, undeclared extra layers and ID collisions across layer/effect namespaces', () => {
    const original = source(2);
    const receipt = snapshot(original);
    const candidate = structuredClone(original);
    candidate.layers = [candidate.layers[0]];
    expect(preservesCreativePartnerExistingGraphV1(receipt, candidate, noAppend)).toBe(false);
    for (const id of ['source-1', 'user-exposure', 'fresh-layer']) {
      const extra = structuredClone(original);
      extra.layers.push(createRasterLayer({ id, name: 'Additional', width: 5, height: 3 }));
      expect(preservesCreativePartnerExistingGraphV1(receipt, extra, noAppend)).toBe(false);
      if (id !== 'fresh-layer') expect(preservesCreativePartnerExistingGraphV1(receipt, extra, { baseEffectIds: [], layerIds: [id] })).toBe(false);
    }
  });

  const cleared: Array<[string, Partial<Layer>, Partial<Layer>]> = [
    ['a mask added by hand', { hasMask: true, maskProperties: undefined }, { maskProperties: { density: 0.5 } }],
    ['a pasted mask', { hasMask: true, maskProperties: { density: 0.5, offset: undefined } }, { maskProperties: { density: 0.5, offset: { x: 1, y: 0 } } }],
    ['rasterized text and shapes, or an opened project', { text: undefined, vector: undefined }, { text: createTextContent(5, 3) }],
  ];
  it.each(cleared)('reads a field cleared by %s as absent, and still rejects one that is set or lost', (_, unset, set) => {
    const original = source();
    original.layers[0] = { ...original.layers[0], ...unset };
    const receipt = snapshot(original);
    const candidate = structuredClone(original);
    expect(preservesCreativePartnerExistingGraphV1(receipt, candidate, noAppend)).toBe(true);
    const absent = structuredClone(original);
    absent.layers[0] = JSON.parse(JSON.stringify(original.layers[0])) as Layer;
    expect(preservesCreativePartnerExistingGraphV1(receipt, absent, noAppend)).toBe(true);
    candidate.layers[0] = { ...candidate.layers[0], ...set };
    expect(preservesCreativePartnerExistingGraphV1(receipt, candidate, noAppend)).toBe(false);
    expect(preservesCreativePartnerExistingGraphV1(snapshot(candidate), original, noAppend)).toBe(false);
  });

  it.each([NaN, null, Infinity])('does not take a mask density of %s for one left out', value => {
    const original = source();
    original.layers[0] = { ...original.layers[0], hasMask: true, maskProperties: {} };
    const receipt = snapshot(original);
    original.layers[0].maskProperties = { density: value as number };
    expect(preservesCreativePartnerExistingGraphV1(receipt, original, noAppend)).toBe(false);
  });

  it('tracks source revision independently from structural baseline preservation', () => {
    const doc = source();
    const receipt = snapshot(doc);
    doc.revision += 1;
    expect(matchesCreativePartnerExistingGraphSourceV1(receipt, doc)).toBe(false);
    expect(preservesCreativePartnerExistingGraphV1(receipt, doc, noAppend)).toBe(true);
  });

  it('refuses unsupported snapshots and malformed or over-budget comparisons', () => {
    const doc = source();
    doc.layers[0].effects.push({ id: 'blur', type: 'gaussian-blur', enabled: false, params: {} });
    expect(snapshotCreativePartnerExistingGraphV1(doc)).toMatchObject({ code: 'snapshotted' });
    const good = source();
    const receipt = snapshot(good);
    good.name = 'x'.repeat(1_048_577);
    expect(snapshotCreativePartnerExistingGraphV1(good)).toMatchObject({ code: 'refused', reason: 'invalid-source' });
    expect(preservesCreativePartnerExistingGraphV1(receipt, good, noAppend)).toBe(false);
    good.name = 'Photo';
    good.embeddedColorProfile = new Uint8Array(100_001);
    expect(snapshotCreativePartnerExistingGraphV1(good)).toMatchObject({ code: 'refused', reason: 'invalid-source' });
  });
});
