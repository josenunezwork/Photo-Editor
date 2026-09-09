import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';

import { materializeDocumentGeometryPlan, planDocumentGeometry } from './documentGeometry';

function documentWithLayer() {
  const layer = createRasterLayer({ id: 'raster', name: 'Raster', width: 100, height: 50 });
  layer.sourceSize = { w: 10, h: 20 };
  layer.size = { w: 100, h: 50 };
  layer.hasMask = true;
  return createDocument({ id: 'doc', name: 'Geometry', width: 100, height: 50, layers: [layer], guides: [{ id: 'vertical', orientation: 'vertical', position: 25 }], layoutFrames: [{ id: 'frame', name: 'Frame', x: 10, y: 5, width: 40, height: 20, columns: 1, gutter: 0, margin: { top: 1, right: 2, bottom: 3, left: 4 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true }] });
}

describe('document geometry planning', () => {
  it('keeps a true identity as an identity', () => {
    const document = documentWithLayer();
    expect(planDocumentGeometry(document, { kind: 'resize-canvas', width: 100, height: 50, anchor: 'center' })).toEqual({ kind: 'no-op' });
  });

  it('plans canvas resize metadata and a document-grid mask without allocating selection output', () => {
    const document = documentWithLayer();
    const result = planDocumentGeometry(document, { kind: 'resize-canvas', width: 120, height: 70, anchor: 'center' });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(result.after.revision).toBe(document.revision);
    expect(result.after.layers[0]?.offset).toEqual({ x: 10, y: 10 });
    expect(result.after.guides).toEqual([{ id: 'vertical', orientation: 'vertical', position: 35 }]);
    expect(result.after.layoutFrames[0]).toMatchObject({ x: 20, y: 15, width: 40, height: 20 });
    expect(result.selectionPlan).toBeNull();
    expect(result.resourceEntries[0]).toMatchObject({ source: null, mask: { from: { w: 100, h: 50 }, to: { w: 120, h: 70 }, documentGrid: true } });
  });

  it('scales physical raster bytes from source dimensions rather than display literals', () => {
    const document = documentWithLayer();
    const result = planDocumentGeometry(document, { kind: 'scale-image', width: 200, height: 25, sampling: 'nearest' });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(result.after.layers[0]).toMatchObject({ sourceSize: { w: 20, h: 10 }, size: { w: 200, h: 25 } });
    expect(result.resourceEntries[0]).toMatchObject({ source: { from: { w: 10, h: 20 }, to: { w: 20, h: 10 } }, mask: { from: { w: 10, h: 20 }, to: { w: 20, h: 10 }, documentGrid: false } });
  });

  it('permutes source corners when a physical raster flip reorients bytes', () => {
    const document = documentWithLayer();
    const result = planDocumentGeometry(document, { kind: 'flip-horizontal' });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(result.after.layers[0]?.quad?.corners).toEqual([
      { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 },
    ]);
    expect(result.resourceEntries[0]).toMatchObject({ source: { from: { w: 10, h: 20 }, to: { w: 10, h: 20 } } });
  });

  it('uses a quad for a reflected editable text layer while retaining its sidecar, source, and mask', () => {
    const document = documentWithLayer();
    const source = document.layers[0];
    if (!source) throw new Error('Missing layer.');
    const text = createTextContent(100, 50);
    const textLayer = { ...source, text, rotation: Math.PI / 6 };
    const before = { ...document, layers: [textLayer] };
    const result = planDocumentGeometry(before, { kind: 'flip-horizontal' });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    const after = result.after.layers[0];
    expect(after).toMatchObject({ sourceSize: { w: 10, h: 20 }, size: { w: 100, h: 50 }, text });
    expect(after?.quad).toBeDefined();
    expect(result.resourceEntries[0]).toMatchObject({ source: null, mask: null });
  });

  it('refuses malformed quads before planning any partial after-state', () => {
    const document = documentWithLayer();
    const layer = document.layers[0];
    if (!layer) throw new Error('Missing layer.');
    const malformed = { ...document, layers: [{ ...layer, quad: { corners: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 0 }] as const } }] };
    expect(planDocumentGeometry(malformed, { kind: 'rotate-90-cw' })).toEqual({ kind: 'refused', reason: 'invalid-quad' });
  });

  it('binds materialization to the exact document identity, id, and revision without bumping it', () => {
    const document = documentWithLayer();
    const selection = createSelectionFromMask(100, 50, new Float32Array(5000).fill(1));
    const before = { ...document, selection };
    const result = planDocumentGeometry(before, { kind: 'crop', x: 10, y: 5, width: 80, height: 40 });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(result.selectionPlan?.outputBytes).toBe(80 * 40 * Float32Array.BYTES_PER_ELEMENT);
    const materialized = materializeDocumentGeometryPlan(result, before, null);
    expect(materialized).toMatchObject({ width: 80, height: 40, revision: before.revision, selection: null });
    expect(materializeDocumentGeometryPlan(result, { ...before }, null)).toBeNull();
    expect(materializeDocumentGeometryPlan(result, { ...before, revision: before.revision + 1 }, null)).toBeNull();
  });
});
