import { describe, expect, it } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createRasterLayer,
} from '@/model/Layer';
import type { BlendMode } from '@/model/types';

import {
  createLayerBlendPreview,
  documentForLayerBlendPreview,
  INITIAL_LAYER_BLEND_PREVIEW_REVISION,
  layerBlendPreviewMatches,
  nextLayerBlendPreviewRevision,
  type LayerBlendPreview,
} from './layerBlendPreview';

function makeDocument(): Document {
  const background = createRasterLayer({
    id: 'background',
    name: 'Background',
    width: 100,
    height: 80,
  });
  const subject = createRasterLayer({
    id: 'subject',
    name: 'Subject',
    width: 100,
    height: 80,
  });

  return createDocument({
    id: 'document',
    name: 'Blend preview',
    width: 100,
    height: 80,
    layers: [background, subject],
    activeLayerId: subject.id,
  });
}

function previewFor(
  document: Document,
  blendMode: BlendMode = 'multiply',
  renderRevision = -2,
): LayerBlendPreview {
  const preview = createLayerBlendPreview(
    document,
    document.activeLayerId ?? '',
    blendMode,
    renderRevision,
  );
  expect(preview).not.toBeNull();
  return preview as LayerBlendPreview;
}

describe('layer blend preview revisions', () => {
  it('starts at -2, decreases monotonically, and never emits the reserved -1 revision', () => {
    const first = nextLayerBlendPreviewRevision(INITIAL_LAYER_BLEND_PREVIEW_REVISION);
    const second = nextLayerBlendPreviewRevision(first);
    const third = nextLayerBlendPreviewRevision(second);

    expect([first, second, third]).toEqual([-2, -3, -4]);
    expect(first).toBeLessThan(INITIAL_LAYER_BLEND_PREVIEW_REVISION);
    expect(second).toBeLessThan(first);
    expect(third).toBeLessThan(second);
    expect([first, second, third]).not.toContain(-1);
    expect([first, second, third].every(Number.isSafeInteger)).toBe(true);
  });

  it('recovers invalid or exhausted counters at the first safe transient revision', () => {
    expect(nextLayerBlendPreviewRevision(Number.NaN)).toBe(-2);
    expect(nextLayerBlendPreviewRevision(0)).toBe(-2);
    expect(nextLayerBlendPreviewRevision(Number.MIN_SAFE_INTEGER)).toBe(-2);
  });
});

describe('createLayerBlendPreview', () => {
  it('keys valid metadata to the canonical document revision and active target', () => {
    const document = makeDocument();

    expect(createLayerBlendPreview(document, 'subject', 'screen', -7)).toEqual({
      documentId: 'document',
      baseRevision: document.revision,
      layerId: 'subject',
      blendMode: 'screen',
      renderRevision: -7,
    });
  });

  it('rejects missing, inactive, same-mode, and invalid-revision requests', () => {
    const document = makeDocument();

    expect(createLayerBlendPreview(document, 'missing', 'multiply', -2)).toBeNull();
    expect(createLayerBlendPreview(document, 'background', 'multiply', -2)).toBeNull();
    expect(createLayerBlendPreview(document, 'subject', 'normal', -2)).toBeNull();
    expect(createLayerBlendPreview(document, 'subject', 'multiply', -1)).toBeNull();
    expect(createLayerBlendPreview(document, 'subject', 'multiply', 2)).toBeNull();
    expect(createLayerBlendPreview(document, 'subject', 'multiply', Number.NaN)).toBeNull();
  });

  it('rejects adjustment layers and pass-through on raster layers', () => {
    const adjustment = createAdjustmentLayer({
      id: 'grade',
      name: 'Grade',
      width: 100,
      height: 80,
      effects: [],
    });
    const adjustmentDocument = createDocument({
      id: 'adjustment-document',
      name: 'Adjustment',
      width: 100,
      height: 80,
      layers: [adjustment],
      activeLayerId: adjustment.id,
    });
    const rasterDocument = makeDocument();

    expect(createLayerBlendPreview(adjustmentDocument, adjustment.id, 'multiply', -2)).toBeNull();
    expect(createLayerBlendPreview(rasterDocument, 'subject', 'pass-through', -2)).toBeNull();
  });

  it('accepts pass-through for an active group', () => {
    const group = createGroupLayer({
      id: 'group',
      name: 'Group',
      width: 100,
      height: 80,
      blendMode: 'normal',
    });
    const document = createDocument({
      id: 'group-document',
      name: 'Group',
      width: 100,
      height: 80,
      layers: [group],
      activeLayerId: group.id,
    });

    expect(createLayerBlendPreview(document, group.id, 'pass-through', -2)?.blendMode).toBe('pass-through');
  });
});

describe('documentForLayerBlendPreview', () => {
  it('clones only the document, layers array, and target layer without mutating canonical state', () => {
    const document = makeDocument();
    const canonicalLayers = document.layers;
    const background = document.layers[0];
    const subject = document.layers[1];
    const subjectEffects = subject.effects;
    const derived = documentForLayerBlendPreview(document, previewFor(document));

    expect(derived).not.toBe(document);
    expect(derived.layers).not.toBe(canonicalLayers);
    expect(derived.layers[0]).toBe(background);
    expect(derived.layers[1]).not.toBe(subject);
    expect(derived.layers[1]).toEqual({ ...subject, blendMode: 'multiply' });
    expect(derived.layers[1].effects).toBe(subjectEffects);
    expect(derived.guides).toBe(document.guides);
    expect(derived.revision).toBe(-2);

    expect(document.layers).toBe(canonicalLayers);
    expect(document.layers[0]).toBe(background);
    expect(document.layers[1]).toBe(subject);
    expect(document.layers[1].blendMode).toBe('normal');
    expect(document.revision).toBe(1);
  });

  it('is a referential no-op for absent, stale, missing, inactive, or same-mode previews', () => {
    const document = makeDocument();
    const valid = previewFor(document);
    const cases: Array<LayerBlendPreview | null> = [
      null,
      { ...valid, documentId: 'other-document' },
      { ...valid, baseRevision: document.revision + 1 },
      { ...valid, layerId: 'missing' },
      { ...valid, blendMode: 'normal' },
      { ...valid, renderRevision: -1 },
    ];

    for (const preview of cases) {
      expect(documentForLayerBlendPreview(document, preview)).toBe(document);
    }

    const inactiveDocument = { ...document, activeLayerId: 'background' };
    expect(documentForLayerBlendPreview(inactiveDocument, valid)).toBe(inactiveDocument);
  });

  it('rejects forged adjustment and raster pass-through metadata at render time', () => {
    const adjustment = createAdjustmentLayer({
      id: 'grade',
      name: 'Grade',
      width: 100,
      height: 80,
      effects: [],
    });
    const adjustmentDocument = createDocument({
      id: 'adjustment-document',
      name: 'Adjustment',
      width: 100,
      height: 80,
      layers: [adjustment],
      activeLayerId: adjustment.id,
    });
    const forgedAdjustment: LayerBlendPreview = {
      documentId: adjustmentDocument.id,
      baseRevision: adjustmentDocument.revision,
      layerId: adjustment.id,
      blendMode: 'multiply',
      renderRevision: -2,
    };
    const rasterDocument = makeDocument();
    const forgedPassThrough: LayerBlendPreview = {
      documentId: rasterDocument.id,
      baseRevision: rasterDocument.revision,
      layerId: 'subject',
      blendMode: 'pass-through',
      renderRevision: -2,
    };

    expect(documentForLayerBlendPreview(adjustmentDocument, forgedAdjustment)).toBe(adjustmentDocument);
    expect(documentForLayerBlendPreview(rasterDocument, forgedPassThrough)).toBe(rasterDocument);
  });
});

describe('layerBlendPreviewMatches', () => {
  it('deduplicates only a valid preview for the current canonical target', () => {
    const document = makeDocument();
    const preview = previewFor(document, 'screen', -8);

    expect(layerBlendPreviewMatches(preview, document, 'subject', 'screen')).toBe(true);
    expect(layerBlendPreviewMatches(preview, document, 'subject', 'multiply')).toBe(false);
    expect(layerBlendPreviewMatches(preview, { ...document, revision: 2 }, 'subject', 'screen')).toBe(false);
    expect(layerBlendPreviewMatches(preview, { ...document, activeLayerId: 'background' }, 'subject', 'screen')).toBe(false);
    expect(layerBlendPreviewMatches({ ...preview, renderRevision: -1 }, document, 'subject', 'screen')).toBe(false);
    expect(layerBlendPreviewMatches(null, document, 'subject', 'screen')).toBe(false);
  });
});
