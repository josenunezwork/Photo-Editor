import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { getOpDefinition } from '@/engine/ops/registry';
import { classifyCreativePartnerExistingGraphV1, CREATIVE_PARTNER_EXISTING_PARAMS_V1 } from './existingGraphAdmission';
import { layeredBackdropFixture } from './layeredBackdrop.testFixture';

function source(count = 1) {
  return createDocument({ id: 'source', name: 'Edited photo', width: 5, height: 3,
    layers: Array.from({ length: count }, (_, index) => createRasterLayer({ id: `layer-${index}`, name: `Raster ${index}`, width: 5, height: 3 })),
  });
}
const exposure = (id: string): AdjustmentNode => ({ id, type: 'exposure', enabled: true, params: { exposure: 0.75, blackLevel: 0.02 } });

describe('existing graph structural admission', () => {
  it('admits all seven baseline layers without claiming their composite is opaque', () => {
    const doc = layeredBackdropFixture(), before = structuredClone(doc);
    expect(classifyCreativePartnerExistingGraphV1(doc)).toMatchObject({
      code: 'topology-supported', tier: 'S4', strategy: 'top-level-backdrop-adjustment',
      baselineLayerIds: doc.layers.map(layer => layer.id),
      requiredRasterLayerIds: ['base', 'screen', 'soft', 'text', 'masked', 'hidden'],
      requiredMaskLayerIds: ['masked'], opaqueRasterLayerIds: [], scopes: ['whole-photo'],
    });
    expect(doc).toEqual(before);
    doc.layers.forEach(layer => { layer.locked = true; });
    expect(classifyCreativePartnerExistingGraphV1(doc).code).toBe('refused');
  });

  it('never uses S4 to hide duplicate baseline identities or malformed metadata', () => {
    const duplicate = layeredBackdropFixture(); duplicate.layers[6]!.id = 'base';
    expect(classifyCreativePartnerExistingGraphV1(duplicate)).toMatchObject({ reason: 'duplicate-id' });
    const bad = layeredBackdropFixture(); bad.layers[4]!.opacity = Number.NaN;
    expect(classifyCreativePartnerExistingGraphV1(bad).code).toBe('refused');
  });
  it('classifies zero through eight existing nodes without claiming native opacity or size qualification', () => {
    for (const count of [0, 1, 8]) {
      const doc = source();
      doc.layers[0].effects = Array.from({ length: count }, (_, index) => exposure(`effect-${index}`));
      const before = structuredClone(doc);
      expect(classifyCreativePartnerExistingGraphV1(doc)).toEqual({
        code: 'topology-supported', tier: 'S2', strategy: 'append-base-effects', baselineLayerIds: ['layer-0'],
        requiredRasterLayerIds: ['layer-0'], requiredMaskLayerIds: [], opaqueRasterLayerIds: ['layer-0'],
        scopes: ['whole-photo', 'region'], existingEffectCount: count,
      });
      expect(doc).toEqual(before);
    }
  });

  it('preserves disabled, partial and zero opacity pointwise effects, native defaults and order', () => {
    const doc = source();
    doc.layers[0].effects = [
      { id: 'warm', type: 'color-temperature', params: { temperature: 0, tint: 0.8 }, opacity: 0, enabled: false },
      { id: 'contrast', type: 'brightness-contrast', params: { brightness: 0.9 }, opacity: 0.35, enabled: true },
      { id: 'vivid', type: 'vibrance', params: {}, enabled: true }, exposure('exp'),
    ];
    const before = structuredClone(doc);
    expect(classifyCreativePartnerExistingGraphV1(doc).code).toBe('topology-supported');
    expect(doc).toEqual(before);
  });

  it('requires all native resources and only whole-photo treatment for the exact S3 mask stack', () => {
    const doc = source(2);
    doc.layers[1].opacity = 0.37;
    doc.layers[1].hasMask = true;
    doc.layers[1].maskEnabled = false;
    doc.layers[1].maskLinked = false;
    doc.layers[0].effects = [exposure('bottom-effect')];
    expect(classifyCreativePartnerExistingGraphV1(doc)).toEqual({
      code: 'topology-supported', tier: 'S3', strategy: 'top-level-backdrop-adjustment', baselineLayerIds: ['layer-0', 'layer-1'],
      requiredRasterLayerIds: ['layer-0', 'layer-1'], requiredMaskLayerIds: ['layer-1'], opaqueRasterLayerIds: ['layer-0'],
      scopes: ['whole-photo'], existingEffectCount: 1,
    });
  });

  it.each([0])('rejects %i layers without flattening', (count) => {
    expect(classifyCreativePartnerExistingGraphV1(source(count))).toMatchObject({ code: 'refused', reason: 'layer-count' });
  });

  const invalidLayers: Array<[string, (layer: Layer) => void]> = [
    ['group', (layer) => { layer.type = 'group'; }],
    ['adjustment', (layer) => { layer.type = 'adjustment'; }],
    ['parent', (layer) => { layer.parentId = 'group'; }],
    ['clipping', (layer) => { layer.clipToBelow = true; }],
    ['blend', (layer) => { layer.blendMode = 'multiply'; }],
    ['hidden', (layer) => { layer.visible = false; }],
    ['smart object', (layer) => { layer.smartObject = { version: 1, name: 'Smart' }; }],
    ['quad', (layer) => { layer.quad = { corners: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 3 }, { x: 0, y: 3 }] }; }],
    ['style', (layer) => { layer.styles = [{ id: 'style', type: 'stroke', enabled: false, params: {} }]; }],
    ['offset', (layer) => { layer.offset.x = 1; }],
    ['rotation', (layer) => { layer.rotation = 360; }],
    ['display size', (layer) => { layer.size.w = 4; }],
    ['source size', (layer) => { layer.sourceSize.h = 2; }],
    ['bad opacity', (layer) => { layer.opacity = Number.NaN; }],
  ];
  it.each(invalidLayers)('keeps invalid %s refused or admits it only as an immutable S4 baseline', (name, alter) => {
    for (const index of [0, 1]) {
      const doc = source(2);
      alter(doc.layers[index]);
      const before = structuredClone(doc);
      expect(classifyCreativePartnerExistingGraphV1(doc).code).toBe((['bad opacity', 'parent'].includes(name) || name === 'clipping' && index === 0) ? 'refused' : 'topology-supported');
      if (!(['bad opacity', 'parent'].includes(name) || name === 'clipping' && index === 0)) expect(classifyCreativePartnerExistingGraphV1(doc)).toMatchObject({ tier: 'S4', scopes: ['whole-photo'] });
      expect(doc).toEqual(before);
    }
  });

  it('defers masked or partially opaque baselines to composite opacity proof', () => {
    for (const count of [1, 2]) {
      const doc = source(count);
      doc.layers[0].opacity = 0.99;
      expect(classifyCreativePartnerExistingGraphV1(doc)).toMatchObject({ code: 'topology-supported', tier: 'S4', opaqueRasterLayerIds: [] });
      doc.layers[0].opacity = 1;
      doc.layers[0].hasMask = true;
      doc.layers[0].maskEnabled = false;
      expect(classifyCreativePartnerExistingGraphV1(doc)).toMatchObject({ code: 'topology-supported', tier: 'S4', opaqueRasterLayerIds: [] });
    }
  });

  it('refuses an ordinary selection without clearing it', () => {
    const doc = source();
    doc.selection = { id: 'selection', width: 5, height: 3, data: new Float32Array(15), bounds: null, feather: 0 };
    const before = structuredClone(doc);
    expect(classifyCreativePartnerExistingGraphV1(doc)).toMatchObject({ code: 'refused', reason: 'selection' });
    expect(doc).toEqual(before);
  });

  it('bounds the entire existing stack, including disabled nodes, across both layers', () => {
    const doc = source(2);
    doc.layers[0].effects = Array.from({ length: 4 }, (_, index) => exposure(`bottom-${index}`));
    doc.layers[1].effects = Array.from({ length: 4 }, (_, index) => ({ ...exposure(`top-${index}`), enabled: false }));
    expect(classifyCreativePartnerExistingGraphV1(doc).code).toBe('topology-supported');
    doc.layers[1].effects.push(exposure('ninth'));
    expect(classifyCreativePartnerExistingGraphV1(doc)).toMatchObject({ code: 'topology-supported', tier: 'S4' });
  });

  it.each(['gaussian-blur', 'clarity', '3d-lut', 'curves'] as const)('preserves existing %s as an S4 baseline even when disabled', (type) => {
    const doc = source();
    doc.layers[0].effects = [{ id: 'foreign', type, params: {}, enabled: false }];
    expect(classifyCreativePartnerExistingGraphV1(doc)).toMatchObject({ code: 'topology-supported', tier: 'S4' });
  });

  it('rejects duplicate IDs, invalid parameter values, unknown parameter names and invalid effect opacity', () => {
    const doc = source(2);
    for (const bad of [
      { ...exposure('layer-1') }, { ...exposure('effect'), params: { exposure: Infinity } },
      { ...exposure('effect'), params: { exposure: 8.01 } }, { ...exposure('effect'), params: { warmth: 0.3 } },
      { ...exposure('effect'), opacity: -0.1 },
    ]) {
      doc.layers[0].effects = [bad];
      expect(classifyCreativePartnerExistingGraphV1(doc).code).toBe('refused');
    }
  });

  it('locks the enumerated existing parameter envelope to native registry definitions', () => {
    for (const [type, params] of Object.entries(CREATIVE_PARTNER_EXISTING_PARAMS_V1)) {
      const native = getOpDefinition(type as AdjustmentNode['type']);
      expect(native.params.map((param) => param.name).sort()).toEqual(Object.keys(params).sort());
      for (const [name, range] of Object.entries(params)) {
        const param = native.params.find((candidate) => candidate.name === name);
        expect(param).toMatchObject({ min: range[0], max: range[1] });
      }
    }
  });
});
