import { describe, expect, it } from 'vitest';
import { flattenVectorPath } from '@/lib/vector/vector';
import {
  designColorBytesV2,
  designCornerRadiusPixelsV2,
  designShapeVectorContentV2,
  mixDesignColorsInLinearV2,
} from './shapeGeometryV2';

const solid = { color: '#245fc7', alpha: 1 };

const shape = (overrides: Partial<Parameters<typeof designShapeVectorContentV2>[0]> = {}) =>
  designShapeVectorContentV2({
    id: 'panel', geometry: 'rect', sides: null, width: 40, height: 24, radiusPx: 0,
    fill: solid, stroke: null, ...overrides,
  });

describe('Design Spec V2 corner radius', () => {
  it('is permille of HALF the short edge, so the grammar maximum is exactly a stadium', () => {
    // Half rather than whole is what makes 10000 the largest corner the geometry
    // can carry. Any other reference would admit radii the builder has to clamp,
    // and a clamp is a repair.
    expect(designCornerRadiusPixelsV2(10_000, 40, 24)).toBe(12);
    expect(designCornerRadiusPixelsV2(10_000, 24, 24)).toBe(12);
    expect(designCornerRadiusPixelsV2(5_000, 40, 24)).toBe(6);
    expect(designCornerRadiusPixelsV2(0, 40, 24)).toBe(0);
  });
});

describe('Design Spec V2 shape geometry', () => {
  it('builds a plain rectangle at radius zero through the shipped path builder', () => {
    const content = shape();
    expect(content.shapes).toHaveLength(1);
    expect(content.shapes[0]!.id).toBe('panel-path');
    const subpath = content.shapes[0]!.path.subpaths[0]!;
    expect(subpath.closed).toBe(true);
    expect(subpath.anchors).toHaveLength(4);
    expect(subpath.anchors.every((anchor) => !anchor.hIn && !anchor.hOut)).toBe(true);
  });

  it('builds a rounded rectangle as four straight edges and four cubic quarter-arcs', () => {
    const content = shape({ radiusPx: 6 });
    const subpath = content.shapes[0]!.path.subpaths[0]!;
    expect(subpath.anchors).toHaveLength(8);
    // A segment is an arc exactly when its start has an outgoing handle and its
    // end an incoming one; alternating means edge, arc, edge, arc all the way
    // round, which is what a rounded rectangle is.
    const arc = subpath.anchors.map((anchor, index) => {
      const next = subpath.anchors[(index + 1) % subpath.anchors.length]!;
      return Boolean(anchor.hOut) && Boolean(next.hIn);
    });
    expect(arc).toEqual([false, true, false, true, false, true, false, true]);
    // Flattening must stay inside the frame; a handle with the wrong sign
    // bulges the corner outward and the layer clips it.
    for (const point of flattenVectorPath(content.shapes[0]!.path).flatMap((sub) => sub.points)) {
      expect(point.x).toBeGreaterThanOrEqual(-0.001);
      expect(point.x).toBeLessThanOrEqual(40.001);
      expect(point.y).toBeGreaterThanOrEqual(-0.001);
      expect(point.y).toBeLessThanOrEqual(24.001);
    }
  });

  it('keeps a fully-rounded square inside its box, where the arcs meet edge to edge', () => {
    const content = designShapeVectorContentV2({
      id: 'disc', geometry: 'rect', sides: null, width: 24, height: 24,
      radiusPx: designCornerRadiusPixelsV2(10_000, 24, 24), fill: solid, stroke: null,
    });
    const anchors = content.shapes[0]!.path.subpaths[0]!.anchors;
    expect(anchors).toHaveLength(8);
    // Straight edges of zero length: every anchor sits on the inscribed circle.
    for (const anchor of anchors) {
      expect(Math.hypot(anchor.x - 12, anchor.y - 12)).toBeCloseTo(12, 6);
    }
  });

  it('routes ellipse, polygon and line through the shipped builder rather than a private one', () => {
    expect(shape({ geometry: 'ellipse' }).shapes[0]!.path.subpaths[0]!.anchors).toHaveLength(4);
    expect(shape({ geometry: 'polygon', sides: 6 }).shapes[0]!.path.subpaths[0]!.anchors).toHaveLength(6);
    const line = shape({ geometry: 'line', stroke: { color: '#000000', alpha: 1, widthPx: 2 } });
    expect(line.shapes[0]!.path.subpaths[0]!.closed).toBe(false);
    expect(line.shapes[0]!.path.subpaths[0]!.anchors).toHaveLength(2);
  });

  it('declares a line fill disabled instead of relying on an open path to come out empty', () => {
    const line = shape({ geometry: 'line', stroke: { color: '#000000', alpha: 1, widthPx: 2 } });
    expect(line.shapes[0]!.fill.enabled).toBe(false);
    expect(line.shapes[0]!.stroke).toMatchObject({ enabled: true, width: 2 });
  });

  it('disables a stroke that would paint nothing rather than emitting a zero-width one', () => {
    const hairline = shape({ stroke: { color: '#000000', alpha: 1, widthPx: 0 } });
    expect(hairline.shapes[0]!.stroke.enabled).toBe(false);
    const invisible = shape({ stroke: { color: '#000000', alpha: 0, widthPx: 3 } });
    expect(invisible.shapes[0]!.stroke.enabled).toBe(false);
  });
});

describe('Design Spec V2 gradient fallback', () => {
  it('mixes in linear light, so the stand-in is the gradient mean and not a darker third colour', () => {
    // Mixing sRGB bytes gives 0x80; the honest mean of black and white in light
    // is far brighter, and a contrast measurement taken over the fallback has to
    // land where the real gradient's mean would.
    const mixed = mixDesignColorsInLinearV2('#000000', '#ffffff');
    const byte = Number.parseInt(mixed.slice(1, 3), 16);
    expect(byte).toBeGreaterThan(180);
    expect(byte).toBeLessThan(195);
    expect(mixed.slice(1, 3)).toBe(mixed.slice(3, 5));
    expect(mixed.slice(3, 5)).toBe(mixed.slice(5, 7));
  });

  it('is symmetric and idempotent on equal endpoints', () => {
    expect(mixDesignColorsInLinearV2('#245fc7', '#d8c3a2')).toBe(mixDesignColorsInLinearV2('#d8c3a2', '#245fc7'));
    expect(mixDesignColorsInLinearV2('#245fc7', '#245fc7')).toBe('#245fc7');
  });
});

describe('Design Spec V2 colour bytes', () => {
  it('emits straight sRGB RGBA, which is what every raster layer here carries', () => {
    expect(designColorBytesV2('#245fc7', 10_000)).toEqual([0x24, 0x5f, 0xc7, 255]);
    expect(designColorBytesV2('#245fc7', 5_000)).toEqual([0x24, 0x5f, 0xc7, 128]);
    expect(designColorBytesV2('#ffffff', 0)).toEqual([255, 255, 255, 0]);
  });
});
