import { describe, expect, it } from 'vitest';

import { LAYER_EFFECT_CACHE_BUDGET_BYTES } from '@/engine/ops/layerEffectCacheBudget';
import { createDocument } from '@/model/Document';
import { ALL_CHANNELS_TARGETED } from '@/model/EditorValueTypes';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createHistoryState } from '@/state/history';
import type { EditorDocumentSession } from '@/state/editorStore';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

import { estimateDocumentSessionBytes, estimateLayerEffectCacheBytes } from './documentTabs';

function effect(enabled: boolean): AdjustmentNode {
  return { id: 'effect-' + String(enabled), type: 'brightness-contrast', enabled, params: {} } as AdjustmentNode;
}

function sessionFor(document: ReturnType<typeof createDocument>): EditorDocumentSession {
  return {
    document,
    dirty: true,
    savedProjectName: null,
    viewport: { zoom: 1, panX: 0, panY: 0 },
    activeLayerId: document.activeLayerId,
    selectedLayerIds: document.activeLayerId ? [document.activeLayerId] : [],
    history: createHistoryState(),
    layerThumbnails: {},
    pendingInitialFit: false,
    opacityDraft: null,
    effectDraft: null,
    selectedEffectId: null,
    activeEditTarget: null,
    quickMaskActive: false,
    channelTarget: ALL_CHANNELS_TARGETED,
    lastPickedColor: null,
    lastPickedColorContext: null,
    compareEffectsEnabled: false,
    compareEffectsSplit: 0.5,
    compareEffectsPeek: false,
    effectSoloTarget: null,
    documentStartContext: null,
  };
}

describe('effected-layer cache units in the session estimate', () => {
  it('counts nothing while no layer has an enabled effect', () => {
    const layer = createRasterLayer({ name: 'Pixels', width: 100, height: 50 });
    const document = createDocument({ name: 'Plain', width: 100, height: 50, layers: [layer] });

    expect(estimateLayerEffectCacheBytes(document)).toBe(0);
    expect(estimateDocumentSessionBytes(sessionFor(document))).toBe(100 * 50 * 8);
  });

  it('counts one full-size framebuffer per effected raster layer and group', () => {
    const effected = { ...createRasterLayer({ name: 'Effected', width: 100, height: 50 }), effects: [effect(true)] };
    const disabled = { ...createRasterLayer({ name: 'Disabled', width: 100, height: 50 }), effects: [effect(false)] };
    const group = { ...createGroupLayer({ name: 'Group', width: 100, height: 50 }), effects: [effect(true)] };
    const document = createDocument({ name: 'Stacked', width: 100, height: 50, layers: [effected, disabled, group] });

    // The effected raster layer caches at its source size; the group caches at
    // document size. The disabled stack never reaches the cache.
    expect(estimateLayerEffectCacheBytes(document)).toBe(100 * 50 * 8 * 2);
    // Two raster sources (8 B/px each) plus the two cache units.
    expect(estimateDocumentSessionBytes(sessionFor(document))).toBe(100 * 50 * 8 * 2 + 100 * 50 * 8 * 2);
  });

  it('never reports more than the cache budget the executor enforces', () => {
    const layers = Array.from({ length: 12 }, (_unused, index) => ({
      ...createRasterLayer({ name: 'Big ' + String(index), width: 4000, height: 3000 }),
      effects: [effect(true)],
    }));
    const document = createDocument({ name: 'Heavy', width: 4000, height: 3000, layers });

    expect(estimateLayerEffectCacheBytes(document)).toBe(LAYER_EFFECT_CACHE_BUDGET_BYTES);
  });
});
