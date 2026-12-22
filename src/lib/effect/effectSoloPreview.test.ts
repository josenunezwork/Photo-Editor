import { describe, expect, it } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';
import { passThroughGroupEligibility } from '@/engine/groupCompositing';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';

import {
  createEffectSoloPreview,
  documentForEffectSoloPreview,
  effectSoloOwnsEscape,
  effectSoloPreviewMatches,
  effectSoloPreviewSummary,
  type EffectSoloTarget,
  effectSoloTargetAvailable,
} from './effectSoloPreview';
import { effectSoloControlMeta } from './effectSoloControlMeta';

function effect(id: string, type: 'brightness-contrast' | 'film-grain' | 'vignette', enabled: boolean) {
  return { ...createAdjustmentNode(type), enabled, id };
}

function rasterSoloDocument() {
  const background = createRasterLayer({ id: 'background', name: 'Background', width: 320, height: 180 });
  const subject = {
    ...createRasterLayer({
      id: 'subject',
      name: 'Portrait',
      width: 320,
      height: 180,
    }),
    effects: [
      effect('tone', 'brightness-contrast', true),
      { ...effect('grain', 'film-grain', false), opacity: 0.42 },
      effect('vignette', 'vignette', false),
    ],
  };
  const document = createDocument({
    id: 'solo-document',
    name: 'Solo preview',
    width: 320,
    height: 180,
    layers: [background, subject],
    activeLayerId: subject.id,
  });
  const target: EffectSoloTarget = { documentId: document.id, layerId: subject.id, nodeId: 'grain' };

  return { background, document, subject, target };
}

describe('effect solo preview', () => {
  it('forces a disabled target on and every sibling off without changing canonical nodes', () => {
    const { document, target } = rasterSoloDocument();
    const canonicalJson = JSON.stringify(document);
    const preview = createEffectSoloPreview(document, target, -2);
    const derived = documentForEffectSoloPreview(document, preview);
    const canonicalLayer = document.layers[1]!;
    const derivedLayer = derived.layers[1]!;

    expect(preview).toMatchObject({ bypassedEnabledCount: 1, targetWasEnabled: false, totalNodeCount: 3 });
    expect(derivedLayer.effects.map((node) => node.enabled)).toEqual([false, true, false]);
    expect(derivedLayer.effects.map((node) => node.id)).toEqual(['tone', 'grain', 'vignette']);
    expect(derivedLayer.effects[1]?.opacity).toBe(0.42);
    expect(derivedLayer.effects[2]).toBe(canonicalLayer.effects[2]);
    expect(JSON.stringify(document)).toBe(canonicalJson);
  });

  it('clones only the render boundary and preserves unrelated layers and layer styles', () => {
    const { background, document, target } = rasterSoloDocument();
    const preview = createEffectSoloPreview(document, target, -2);
    const derived = documentForEffectSoloPreview(document, preview);

    expect(derived).not.toBe(document);
    expect(derived.revision).toBe(-2);
    expect(derived.layers).not.toBe(document.layers);
    expect(derived.layers[0]).toBe(background);
    expect(derived.layers[1]).not.toBe(document.layers[1]);
    expect(derived.layers[1]?.styles).toBe(document.layers[1]?.styles);
    expect(derived.guides).toBe(document.guides);
    expect(derived.selection).toBe(document.selection);
  });

  it('returns the exact canonical reference for null, stale, forged, and no-op previews', () => {
    const { document, target } = rasterSoloDocument();
    const preview = createEffectSoloPreview(document, target, -2);
    const revised = { ...document, revision: document.revision + 1 };
    const onlyTarget = {
      ...document,
      layers: document.layers.map((layer) => layer.id === target.layerId
        ? { ...layer, effects: layer.effects.map((node) => ({ ...node, enabled: node.id === target.nodeId })) }
        : layer),
    };

    expect(documentForEffectSoloPreview(document, null)).toBe(document);
    expect(documentForEffectSoloPreview(revised, preview)).toBe(revised);
    expect(documentForEffectSoloPreview(document, preview ? { ...preview, renderRevision: -1 } : null)).toBe(document);
    expect(createEffectSoloPreview(onlyTarget, target, -3)).toBeNull();
  });

  it('rejects inactive, missing, duplicate, unsupported, and invalid-revision targets', () => {
    const { document, target } = rasterSoloDocument();
    const inactive = { ...document, activeLayerId: 'background' };
    const duplicated = {
      ...document,
      layers: document.layers.map((layer) => layer.id === target.layerId
        ? { ...layer, effects: [...layer.effects, { ...layer.effects[1]!, enabled: true }] }
        : layer),
    };
    const unsupported = {
      ...document,
      layers: document.layers.map((layer) => layer.id === target.layerId
        ? { ...layer, effects: layer.effects.map((node) => node.id === target.nodeId
          ? { ...node, type: 'removed-op' as typeof node.type }
          : node) }
        : layer),
    };

    expect(createEffectSoloPreview(inactive, target, -2)).toBeNull();
    expect(createEffectSoloPreview(document, { ...target, nodeId: 'missing' }, -2)).toBeNull();
    expect(createEffectSoloPreview(duplicated, target, -2)).toBeNull();
    expect(createEffectSoloPreview(unsupported, target, -2)).toBeNull();
    expect(effectSoloControlMeta(duplicated.layers[1]!, target.nodeId, false)).toMatchObject({
      disabled: true,
      ariaLabel: 'Solo preview unavailable because this adjustment is duplicated',
    });
    expect(effectSoloControlMeta(unsupported.layers[1]!, target.nodeId, false)).toMatchObject({
      disabled: true,
      ariaLabel: 'Solo preview unavailable for this unsupported adjustment',
    });
    expect(createEffectSoloPreview(document, target, -1)).toBeNull();
    expect(createEffectSoloPreview(document, target, -2.5)).toBeNull();
  });

  it('supports an adjustment-layer stack without changing its layer semantics', () => {
    const layer = createAdjustmentLayer({
      id: 'grade',
      name: 'Grade',
      width: 200,
      height: 100,
      opacity: 0.7,
      effects: [effect('tone', 'brightness-contrast', true), effect('grain', 'film-grain', false)],
    });
    const document = createDocument({
      id: 'adjustment-solo',
      name: 'Adjustment solo',
      width: 200,
      height: 100,
      layers: [layer],
      activeLayerId: layer.id,
    });
    const target = { documentId: document.id, layerId: layer.id, nodeId: 'grain' };
    const derived = documentForEffectSoloPreview(document, createEffectSoloPreview(document, target, -2));

    expect(derived.layers[0]).toMatchObject({ id: 'grade', opacity: 0.7, type: 'adjustment' });
    expect(derived.layers[0]?.effects.map((node) => node.enabled)).toEqual([false, true]);
  });

  it('temporarily isolates a pass-through group only while its disabled target is soloed', () => {
    const group = {
      ...createGroupLayer({
        id: 'group',
        name: 'Group',
        width: 200,
        height: 100,
      }),
      effects: [effect('grain', 'film-grain', false)],
    };
    const document = createDocument({
      id: 'group-solo',
      name: 'Group solo',
      width: 200,
      height: 100,
      layers: [group],
      activeLayerId: group.id,
    });
    const target = { documentId: document.id, layerId: group.id, nodeId: 'grain' };
    const derived = documentForEffectSoloPreview(document, createEffectSoloPreview(document, target, -2));

    expect(passThroughGroupEligibility(group).reason).toBe('pass-through');
    expect(passThroughGroupEligibility(derived.layers[0]!).reason).toBe('has-effects');
    expect(passThroughGroupEligibility(document.layers[0]!).reason).toBe('pass-through');
  });

  it('matches only the current canonical target and summarizes the visible contract', () => {
    const { document, target } = rasterSoloDocument();
    const preview = createEffectSoloPreview(document, target, -2);

    expect(effectSoloPreviewMatches(preview, document, target)).toBe(true);
    expect(effectSoloPreviewMatches(preview, document, { ...target, nodeId: 'vignette' })).toBe(false);
    expect(effectSoloPreviewMatches(preview, { ...document, revision: 9 }, target)).toBe(false);
    expect(preview && effectSoloPreviewSummary(preview)).toMatchObject({
      bypassedEnabledCount: 1,
      nodeId: 'grain',
      nodeLabel: 'Film Grain',
      targetWasEnabled: false,
      totalNodeCount: 3,
    });
  });

  it('reports honest control availability and shares the transient revision sequence', () => {
    const { document, subject, target } = rasterSoloDocument();
    const blendRevision = nextTransientRenderRevision(-1);
    const lookRevision = nextTransientRenderRevision(blendRevision);
    const soloRevision = nextTransientRenderRevision(lookRevision);
    const activeMeta = effectSoloControlMeta(subject, target.nodeId, true);

    expect([blendRevision, lookRevision, soloRevision]).toEqual([-2, -3, -4]);
    expect(effectSoloTargetAvailable(document, target)).toBe(true);
    expect(effectSoloControlMeta(subject, target.nodeId, false)).toMatchObject({ disabled: false });
    expect(activeMeta).toMatchObject({ disabled: false, ariaLabel: 'Exit Film Grain solo preview' });
    expect(effectSoloControlMeta(subject, 'vignette', false)).toMatchObject({ disabled: false });
    expect(effectSoloOwnsEscape('Escape', target)).toBe(true);
    expect(effectSoloOwnsEscape('Escape', null)).toBe(false);
    expect(effectSoloOwnsEscape('Enter', target)).toBe(false);
  });
});
