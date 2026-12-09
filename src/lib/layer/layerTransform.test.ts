import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import {
  documentToLayerPoint,
  documentSelectionToSource,
  documentToSourcePoint,
  integerSourceToDocumentOffset,
  layerContainsDocumentPoint,
  layerDocumentBounds,
  layerDocumentCorners,
  layerHasVisibleAncestry,
  layerRectToSourceRect,
  layerSelectionToDocument,
  layerToSourcePoint,
  layerToDocumentPoint,
  nearestLayerGroup,
  sourceSelectionToDocument,
  sourceSelectionToDocumentOwned,
  sourceToDocumentPoint,
  sourceToLayerPoint,
  tryDocumentToLayerPoint,
  tryLayerToDocumentPoint,
  trySourceToDocumentPoint,
} from './layerTransform';

describe('layer coordinate transforms', () => {
  const layer = createRasterLayer({
    id: 'rotated',
    name: 'Rotated',
    width: 100,
    height: 40,
    offset: { x: 20, y: 30 },
    rotation: Math.PI / 2,
  });

  it('round-trips local points through a rotation around the layer center', () => {
    const documentPoint = layerToDocumentPoint(layer, { x: 0, y: 0 });

    expect(documentPoint.x).toBeCloseTo(90);
    expect(documentPoint.y).toBeCloseTo(0);
    const restoredOrigin = documentToLayerPoint(layer, documentPoint);
    expect(restoredOrigin.x).toBeCloseTo(0);
    expect(restoredOrigin.y).toBeCloseTo(0);

    const arbitrary = { x: 33.25, y: 14.75 };
    const restored = documentToLayerPoint(layer, layerToDocumentPoint(layer, arbitrary));
    expect(restored.x).toBeCloseTo(arbitrary.x);
    expect(restored.y).toBeCloseTo(arbitrary.y);
  });

  it('hit-tests the displayed rotated rectangle rather than its unrotated box', () => {
    expect(layerContainsDocumentPoint(layer, { x: 70, y: 50 })).toBe(true);
    expect(layerContainsDocumentPoint(layer, { x: 25, y: 35 })).toBe(false);
    expect(layerContainsDocumentPoint(layer, { x: 25, y: 35 }, 50)).toBe(true);
  });

  it('returns the displayed axis-aligned bounds', () => {
    const bounds = layerDocumentBounds(layer);
    expect(bounds.x).toBeCloseTo(50);
    expect(bounds.y).toBeCloseTo(0);
    expect(bounds.w).toBeCloseTo(40);
    expect(bounds.h).toBeCloseTo(100);
  });

  it('maps layer-local selection alpha through offset and rotation', () => {
    const local = createSelectionFromMask(2, 2, new Float32Array([
      1, 0,
      0, 0,
    ]));
    const transformed = layerSelectionToDocument(local, {
      offset: { x: 1, y: 1 },
      rotation: Math.PI / 2,
      size: { w: 2, h: 2 },
    }, { width: 5, height: 5 });

    expect(transformed.data[1 * 5 + 2]).toBeCloseTo(1);
    expect(transformed.data[1 * 5 + 1]).toBeCloseTo(0);
    expect(transformed.bounds).toEqual({ x: 2, y: 1, w: 1, h: 1 });
  });

  it('round-trips canonical source points without changing display-point APIs', () => {
    const scaled = createRasterLayer({
      name: 'Scaled source',
      width: 100,
      height: 40,
      sourceSize: { w: 200, h: 80 },
      offset: { x: 20, y: 30 },
      rotation: Math.PI / 2,
    });
    const sourcePoint = { x: 66.5, y: 29.5 };
    const displayPoint = sourceToLayerPoint(scaled, sourcePoint);

    expect(displayPoint).toEqual({ x: 33.25, y: 14.75 });
    expect(layerToSourcePoint(scaled, displayPoint)).toEqual(sourcePoint);
    const documentPoint = sourceToDocumentPoint(scaled, sourcePoint);
    const restored = documentToSourcePoint(scaled, documentPoint);
    expect(restored.x).toBeCloseTo(sourcePoint.x);
    expect(restored.y).toBeCloseTo(sourcePoint.y);
    expect(layerToDocumentPoint(scaled, displayPoint)).toEqual(documentPoint);
  });

  it('converts displayed crop geometry to the canonical source grid', () => {
    const scaled = createRasterLayer({
      name: 'Scaled source',
      width: 100,
      height: 40,
      sourceSize: { w: 200, h: 80 },
    });

    expect(layerRectToSourceRect(scaled, { x: 10, y: 5, w: 50, h: 20 })).toEqual({
      x: 20,
      y: 10,
      w: 100,
      h: 40,
    });
  });

  it('maps selections between document and source-pixel grids', () => {
    const scaled = createRasterLayer({
      name: 'Selection source',
      width: 2,
      height: 2,
      sourceSize: { w: 2, h: 2 },
      offset: { x: 1, y: 1 },
    });
    const local = createSelectionFromMask(2, 2, new Float32Array([
      1, 0,
      0, 0,
    ]));
    const documentSelection = sourceSelectionToDocument(local, scaled, { width: 5, height: 5 });

    expect(documentSelection.bounds).toEqual({ x: 1, y: 1, w: 1, h: 1 });
    const restored = documentSelectionToSource(documentSelection, scaled);
    expect(Array.from(restored.data)).toEqual([1, 0, 0, 0]);
  });
});

describe('layer coordinate transforms with a perspective quad', () => {
  const base = createRasterLayer({
    id: 'quad-layer',
    name: 'Quad',
    width: 100,
    height: 40,
    offset: { x: 20, y: 30 },
    rotation: Math.PI / 2,
  });

  /**
   * The equivalence pin from ADR 0012: a quad set to the layer's own rotated rect
   * must reproduce the rotation math it supersedes. Anything else means the two
   * mappings have silently diverged.
   */
  it('reproduces the rotation math when the quad IS the rotated rect', () => {
    const quadLayer = { ...base, quad: { corners: layerDocumentCorners(base) } };

    for (const point of [{ x: 0, y: 0 }, { x: 100, y: 40 }, { x: 33.25, y: 14.75 }, { x: 50, y: 20 }]) {
      const affine = layerToDocumentPoint(base, point);
      const projective = layerToDocumentPoint(quadLayer, point);
      expect(projective.x).toBeCloseTo(affine.x, 9);
      expect(projective.y).toBeCloseTo(affine.y, 9);

      const restored = documentToLayerPoint(quadLayer, projective);
      expect(restored.x).toBeCloseTo(point.x, 6);
      expect(restored.y).toBeCloseTo(point.y, 6);
    }

    expect(layerDocumentBounds(quadLayer)).toEqual(layerDocumentBounds(base));
    expect(layerContainsDocumentPoint(quadLayer, { x: 70, y: 50 })).toBe(true);
    expect(layerContainsDocumentPoint(quadLayer, { x: 25, y: 35 })).toBe(false);
  });

  it('maps a hand-computed keystone exactly', () => {
    // A 100×40 layer whose top edge is halved and centered: the classic keystone.
    const quadLayer = {
      ...base,
      quad: { corners: [{ x: 25, y: 0 }, { x: 75, y: 0 }, { x: 100, y: 40 }, { x: 0, y: 40 }] as const },
    };

    expect(layerToDocumentPoint(quadLayer, { x: 0, y: 0 })).toEqual({ x: 25, y: 0 });
    expect(layerToDocumentPoint(quadLayer, { x: 100, y: 40 })).toEqual({ x: 100, y: 40 });

    // The mid-height row is the projective mean, not the arithmetic one. With the
    // far (top) edge half the near (bottom) edge, w = 1 - v/2, so v = 0.5 divides
    // by 0.75 and lands at 40/3 — one third of the way down, i.e. perspective
    // compressing the far half. The horizontal midpoint stays on the axis of symmetry.
    const middle = layerToDocumentPoint(quadLayer, { x: 50, y: 20 });
    expect(middle.x).toBeCloseTo(50, 9);
    expect(middle.y).toBeCloseTo(40 / 3, 9);

    const restored = documentToLayerPoint(quadLayer, middle);
    expect(restored.x).toBeCloseTo(50, 6);
    expect(restored.y).toBeCloseTo(20, 6);
  });

  it('reports the quad corners verbatim, without re-projection drift', () => {
    const corners = [{ x: 25, y: 0 }, { x: 75, y: 1 }, { x: 100, y: 40 }, { x: 0, y: 41 }] as const;
    expect(layerDocumentCorners({ ...base, quad: { corners } })).toEqual([
      { x: 25, y: 0 }, { x: 75, y: 1 }, { x: 100, y: 40 }, { x: 0, y: 41 },
    ]);
  });

  it('falls back to the affine transform for a degenerate or unsupported quad', () => {
    const bowtie = { ...base, quad: { corners: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 40 }, { x: 100, y: 40 }] as const } };
    expect(layerToDocumentPoint(bowtie, { x: 0, y: 0 })).toEqual(layerToDocumentPoint(base, { x: 0, y: 0 }));
    expect(layerDocumentCorners(bowtie)).toEqual(layerDocumentCorners(base));

    const zeroSized = { ...base, size: { w: 0, h: 0 }, quad: { corners: layerDocumentCorners(base) } };
    expect(layerToDocumentPoint(zeroSized, { x: 5, y: 5 })).toEqual(layerToDocumentPoint({ ...base, size: { w: 0, h: 0 } }, { x: 5, y: 5 }));
  });

  it('returns a finite off-layer sentinel beyond the horizon instead of NaN', () => {
    const quadLayer = {
      ...base,
      quad: { corners: [{ x: 400, y: 0 }, { x: 600, y: 0 }, { x: 1000, y: 500 }, { x: 0, y: 500 }] as const },
    };
    // Well above the near edge, past where the converging sides meet.
    const beyond = documentToLayerPoint(quadLayer, { x: 500, y: -4000 });

    expect(Number.isFinite(beyond.x)).toBe(true);
    expect(Number.isFinite(beyond.y)).toBe(true);
    expect(layerContainsDocumentPoint(quadLayer, { x: 500, y: -4000 })).toBe(false);
  });

  it('exposes fallible projection while retaining affine and legacy-wrapper parity', () => {
    const quadLayer = {
      ...base,
      quad: { corners: [{ x: 400, y: 0 }, { x: 600, y: 0 }, { x: 1000, y: 500 }, { x: 0, y: 500 }] as const },
    };
    const keystone = { x: 50, y: 20 };

    expect(tryLayerToDocumentPoint(quadLayer, keystone)).toEqual(layerToDocumentPoint(quadLayer, keystone));
    expect(tryDocumentToLayerPoint(quadLayer, { x: 500, y: -4000 })).toBeNull();
    expect(trySourceToDocumentPoint({ ...quadLayer, sourceSize: base.size }, { x: 50, y: 125 })).toBeNull();
    expect(tryLayerToDocumentPoint(base, keystone)).toEqual(layerToDocumentPoint(base, keystone));
  });

  it('resamples selections through the quad in both directions', () => {
    const quadLayer = createRasterLayer({ name: 'Quad selection', width: 4, height: 4, sourceSize: { w: 4, h: 4 } });
    // Shift the layer two pixels right by moving all four corners: a pure translation
    // expressed as a quad must agree with the same translation expressed as an offset.
    const translated = { ...quadLayer, quad: { corners: [{ x: 2, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }, { x: 2, y: 4 }] as const } };
    const offsetOnly = { ...quadLayer, offset: { x: 2, y: 0 } };
    const local = createSelectionFromMask(4, 4, new Float32Array([
      1, 1, 0, 0,
      1, 1, 0, 0,
      0, 0, 0, 0,
      0, 0, 0, 0,
    ]));

    const viaQuad = layerSelectionToDocument(local, translated, { width: 8, height: 8 });
    const viaOffset = layerSelectionToDocument(local, offsetOnly, { width: 8, height: 8 });
    expect(viaQuad.bounds).toEqual(viaOffset.bounds);
    expect(Array.from(viaQuad.data)).toEqual(Array.from(viaOffset.data));

    const sourceViaQuad = sourceSelectionToDocument(local, translated, { width: 8, height: 8 });
    const sourceViaOffset = sourceSelectionToDocument(local, offsetOnly, { width: 8, height: 8 });
    expect(Array.from(sourceViaQuad.data)).toEqual(Array.from(sourceViaOffset.data));

    expect(Array.from(documentSelectionToSource(sourceViaQuad, translated).data))
      .toEqual(Array.from(documentSelectionToSource(sourceViaOffset, offsetOnly).data));
  });

  it('resamples a genuinely projective selection into the warped footprint', () => {
    const quadLayer = {
      ...createRasterLayer({ name: 'Keystone selection', width: 8, height: 8, sourceSize: { w: 8, h: 8 } }),
      quad: { corners: [{ x: 2, y: 0 }, { x: 6, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }] as const },
    };
    const local = createSelectionFromMask(8, 8, new Float32Array(64).fill(1));
    const documentSelection = layerSelectionToDocument(local, quadLayer, { width: 8, height: 8 });

    // The whole-layer selection lands inside the keystone: narrow at the top row,
    // full width at the bottom row.
    const topRow = Array.from(documentSelection.data.slice(0, 8));
    const bottomRow = Array.from(documentSelection.data.slice(7 * 8, 8 * 8));
    expect(topRow.filter((value) => value > 0.5).length).toBeLessThan(bottomRow.filter((value) => value > 0.5).length);
    expect(topRow[0]).toBe(0);
    expect(topRow[4]).toBeGreaterThan(0.5);
    expect(bottomRow.every((value) => value > 0.5)).toBe(true);
  });
});

describe('layer coordinate transforms without a quad stay byte-identical', () => {
  // The ADR 0012 fast-path pin: the projective branch must be entirely invisible
  // to quad-less layers, down to floating-point association order.
  const cases = [
    { id: 'identity', offset: { x: 0, y: 0 }, rotation: 0, size: { w: 100, h: 40 } },
    { id: 'offset', offset: { x: 17.25, y: -8.5 }, rotation: 0, size: { w: 100, h: 40 } },
    { id: 'rotated', offset: { x: 20, y: 30 }, rotation: 0.7853981633974483, size: { w: 100, h: 40 } },
    { id: 'right-angle', offset: { x: 20, y: 30 }, rotation: Math.PI / 2, size: { w: 100, h: 40 } },
  ] as const;
  const probes = [{ x: 0, y: 0 }, { x: 1 / 3, y: 2 / 7 }, { x: 99.75, y: 39.5 }, { x: -12.5, y: 61.25 }];

  for (const geometry of cases) {
    it(`matches the pre-quad affine result exactly for the ${geometry.id} case`, () => {
      const withUndefined = { offset: geometry.offset, rotation: geometry.rotation, size: geometry.size };
      const withNull = { ...withUndefined, quad: null };

      for (const point of probes) {
        const forward = layerToDocumentPoint(withUndefined, point);
        // Hand-rolled reference: the exact expression the affine branch evaluates.
        const centerX = geometry.offset.x + geometry.size.w * 0.5;
        const centerY = geometry.offset.y + geometry.size.h * 0.5;
        const unrotatedX = geometry.offset.x + point.x;
        const unrotatedY = geometry.offset.y + point.y;
        let expectedX = unrotatedX;
        let expectedY = unrotatedY;

        if (Math.abs(geometry.rotation) > 1e-12) {
          const cosine = Math.cos(geometry.rotation);
          const sine = Math.sin(geometry.rotation);
          expectedX = centerX + cosine * (unrotatedX - centerX) - sine * (unrotatedY - centerY);
          expectedY = centerY + sine * (unrotatedX - centerX) + cosine * (unrotatedY - centerY);
        }

        expect(forward).toEqual({ x: expectedX, y: expectedY });
        // An explicit null quad takes the same branch as an absent one.
        expect(layerToDocumentPoint(withNull, point)).toEqual(forward);
        expect(documentToLayerPoint(withNull, point)).toEqual(documentToLayerPoint(withUndefined, point));
      }

      expect(layerDocumentCorners(withNull)).toEqual(layerDocumentCorners(withUndefined));
      expect(layerDocumentBounds(withNull)).toEqual(layerDocumentBounds(withUndefined));
    });
  }

  it('resamples selections identically with an absent and an explicitly null quad', () => {
    const geometry = { offset: { x: 1, y: 1 }, rotation: Math.PI / 3, size: { w: 3, h: 3 }, sourceSize: { w: 3, h: 3 } };
    const local = createSelectionFromMask(3, 3, new Float32Array([1, 0.5, 0, 0.25, 1, 0, 0, 0, 0]));

    expect(Array.from(layerSelectionToDocument(local, { ...geometry, quad: null }, { width: 6, height: 6 }).data))
      .toEqual(Array.from(layerSelectionToDocument(local, geometry, { width: 6, height: 6 }).data));
    expect(Array.from(sourceSelectionToDocument(local, { ...geometry, quad: null }, { width: 6, height: 6 }).data))
      .toEqual(Array.from(sourceSelectionToDocument(local, geometry, { width: 6, height: 6 }).data));
    expect(Array.from(documentSelectionToSource(local, { ...geometry, quad: null }).data))
      .toEqual(Array.from(documentSelectionToSource(local, geometry).data));
  });
});

describe('layer ancestry helpers', () => {
  it('requires visible group ancestry and resolves the nearest group', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 100, height: 100 });
    const nested = createGroupLayer({ id: 'nested', name: 'Nested', width: 100, height: 100, parentId: group.id });
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 20, height: 20, parentId: nested.id });
    const document = createDocument({ name: 'Doc', width: 100, height: 100, layers: [group, nested, layer] });

    expect(layerHasVisibleAncestry(document, layer)).toBe(true);
    expect(nearestLayerGroup(document, layer)?.id).toBe(nested.id);

    nested.visible = false;
    expect(layerHasVisibleAncestry(document, layer)).toBe(false);
  });
});

describe('integer-translated and identity selection mapping fast paths', () => {
  it('returns the owned selection directly without copying on identity source-to-document geometry', () => {
    const layer = createRasterLayer({
      name: 'Identity',
      width: 7,
      height: 5,
      sourceSize: { w: 7, h: 5 },
      offset: { x: 0, y: 0 },
      rotation: 0,
    });
    const owned = createSelectionFromMask(7, 5, new Float32Array(35).map((_, i) => (i % 3 === 0 ? 0.75 : 0)));
    expect(sourceSelectionToDocumentOwned(owned, layer, { width: 7, height: 5 })).toBe(owned);

    const cloned = sourceSelectionToDocument(owned, layer, { width: 7, height: 5 });
    expect(cloned).not.toBe(owned);
    expect(cloned.data).not.toBe(owned.data);
    expect(Array.from(cloned.data)).toEqual(Array.from(owned.data));
    expect(cloned.bounds).toEqual(owned.bounds);
  });

  it('matches bilinear resampling across positive, negative, and partially clipped integer offsets', () => {
    const maskData = new Float32Array(9 * 7);
    for (let y = 1; y < 6; y += 1) {
      for (let x = 2; x < 8; x += 1) {
        maskData[y * 9 + x] = ((x + y * 3) % 5) / 4;
      }
    }
    const local = createSelectionFromMask(9, 7, maskData);

    for (const offset of [{ x: 0, y: 0 }, { x: 3, y: 2 }, { x: -4, y: -3 }, { x: 8, y: 6 }]) {
      const intLayer = createRasterLayer({
        name: 'Int',
        width: 9,
        height: 7,
        sourceSize: { w: 9, h: 7 },
        offset,
        rotation: 0,
      });
      // Compare against a tiny-angle equivalent via quad corners of the exact translated box
      const ox = offset.x;
      const oy = offset.y;
      const quadEquiv = {
        ...intLayer,
        quad: {
          corners: [
            { x: ox, y: oy },
            { x: ox + 9, y: oy },
            { x: ox + 9, y: oy + 7 },
            { x: ox, y: oy + 7 },
          ] as const,
        },
      };
      const viaFast = sourceSelectionToDocument(local, intLayer, { width: 13, height: 11 });
      const viaQuad = sourceSelectionToDocument(local, quadEquiv, { width: 13, height: 11 });
      expect(viaFast.bounds).toEqual(viaQuad.bounds);
      viaFast.data.forEach((v, idx) => {
        expect(v).toBeCloseTo(viaQuad.data[idx] ?? 0, 5);
      });

      const docBackFast = documentSelectionToSource(viaFast, intLayer);
      const docBackQuad = documentSelectionToSource(viaFast, quadEquiv);
      expect(docBackFast.bounds).toEqual(docBackQuad.bounds);
      docBackFast.data.forEach((v, idx) => {
        expect(v).toBeCloseTo(docBackQuad.data[idx] ?? 0, 5);
      });
    }
  });
});

describe('integerSourceToDocumentOffset', () => {
  it('returns a copy, so a caller cannot move the layer by editing it', () => {
    const layer = { offset: { x: 3, y: 4 }, rotation: 0, size: { w: 10, h: 10 }, sourceSize: { w: 10, h: 10 } };
    const offset = integerSourceToDocumentOffset(layer)!;

    expect(offset).toEqual({ x: 3, y: 4 });
    offset.x = 99;
    expect(layer.offset.x).toBe(3);
  });
});
