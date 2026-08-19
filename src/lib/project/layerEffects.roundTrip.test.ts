/**
 * IMP49 — Photoshop layer effects → editor layer styles.
 *
 * The renderer already draws all eight styles, so nothing here proves that drawing works. What it
 * proves is that the TRANSLATION is right, which is where the whole risk sits: three different
 * angle conventions, measurements that are `UnitsValue` rather than numbers, a seven-way colour
 * union, and a paint order that is Photoshop's rather than ag-psd's key order.
 */

import { initializeCanvas, readPsd, writePsdUint8Array, type Layer as PsdLayer, type Psd } from 'ag-psd';
import { beforeAll, describe, expect, it } from 'vitest';

import type { ReadbackPixels } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';

import {
  createPhotoshopDocument,
  parsePhotoshopBuffer,
  psdBevelAngleToEditor,
  psdGradientAngleToEditor,
  psdShadowAngleToEditor,
} from './photoshop';

beforeAll(() => {
  initializeCanvas(
    () => {
      throw new Error('Unexpected canvas request in layer-effects PSD test.');
    },
    (width, height) => ({
      colorSpace: 'srgb',
      data: new Uint8ClampedArray(width * height * 4),
      height,
      width,
    } as ImageData),
  );
});

function pixels(width: number, height: number): ReadbackPixels {
  const data = new Uint8Array(width * height * 4);
  data.fill(200);
  return { data, height, width };
}

const PX = (value: number) => ({ units: 'Pixels' as const, value });

function psdWith(effects: PsdLayer['effects'], extra: Partial<PsdLayer> = {}): Uint8Array {
  const psd: Psd = {
    children: [{
      effects,
      id: 1,
      imageData: pixels(2, 2) as unknown as ImageData,
      left: 0,
      name: 'Art',
      top: 0,
      ...extra,
    }],
    height: 2,
    width: 2,
  };
  return writePsdUint8Array(psd, { generateThumbnail: false });
}

function importStyles(effects: PsdLayer['effects']) {
  const parsed = parsePhotoshopBuffer(psdWith(effects), { sourceName: 'Art.psd' });
  return {
    codes: parsed.warnings.map((warning) => warning.code),
    styles: parsed.document.layers[0]?.styles ?? [],
  };
}

describe('angle conventions', () => {
  /**
   * Three params named `angle`, three different meanings in the renderer. Each of these was checked
   * on screen against a rendered layer, not only derived from the shader source.
   */
  it('mirrors a shadow angle, because this app measures where the shadow FALLS', () => {
    // Photoshop's 120° default is light from the upper left, so the shadow lands lower right.
    // 60° here is (cos 60, sin 60) on a y-down screen: right and down. Correct.
    expect(psdShadowAngleToEditor(120)).toBe(60);
    expect(psdShadowAngleToEditor(0)).toBe(180);
    expect(psdShadowAngleToEditor(90)).toBe(90);
    // Photoshop's 135° puts the shadow lower right; this app's own 135° puts it lower LEFT, which
    // is exactly why a straight copy would mirror every imported shadow.
    expect(psdShadowAngleToEditor(135)).toBe(45);
  });

  it('negates a bevel angle, because that param is a light vector rather than an offset', () => {
    // Photoshop 135° highlights top+left. This app highlights edges whose outward normal is
    // (cos a, sin a) with y down, so 225° is the top-left direction.
    expect(psdBevelAngleToEditor(135)).toBe(-135);
    expect(psdBevelAngleToEditor(120)).toBe(-120);
    expect(psdBevelAngleToEditor(0)).toBe(0);
  });

  it('passes a gradient angle through, because that shader is already counter-clockwise', () => {
    expect(psdGradientAngleToEditor(90)).toBe(90);
    expect(psdGradientAngleToEditor(0)).toBe(0);
    expect(psdGradientAngleToEditor(180)).toBe(180);
  });

  it('always lands inside the -180..180 the angle sliders can edit', () => {
    for (const angle of [0, 45, 90, 135, 180, 225, 270, 315, 360, -90, 720]) {
      for (const convert of [psdShadowAngleToEditor, psdBevelAngleToEditor, psdGradientAngleToEditor]) {
        const result = convert(angle);
        expect(result).toBeGreaterThanOrEqual(-180);
        expect(result).toBeLessThanOrEqual(180);
      }
    }
  });
});

describe('effect import', () => {
  it('reconstructs a drop shadow with converted angle and resolved units', () => {
    const { styles } = importStyles({
      dropShadow: [{
        angle: 120,
        color: { r: 10, g: 20, b: 30 },
        distance: PX(12),
        enabled: true,
        opacity: 0.4,
        present: true,
        size: PX(9),
      }],
    });

    expect(styles).toHaveLength(1);
    expect(styles[0]).toMatchObject({
      enabled: true,
      type: 'drop-shadow',
      params: { angle: 60, color: '#0a141e', distance: 12, opacity: 0.4, size: 9 },
    });
  });

  it('does not divide opacity again — ag-psd already returns a 0..1 fraction', () => {
    const { styles } = importStyles({
      solidFill: [{ color: { r: 255, g: 0, b: 0 }, enabled: true, opacity: 0.25, present: true }],
    });
    expect(styles[0]?.params.opacity).toBe(0.25);
  });

  it('imports several instances of one effect as several styles', () => {
    const shadow = (distance: number) => ({
      angle: 90, color: { r: 0, g: 0, b: 0 }, distance: PX(distance),
      enabled: true, opacity: 0.5, present: true, size: PX(4),
    });
    const { styles } = importStyles({ dropShadow: [shadow(4), shadow(8), shadow(12)] });

    expect(styles.map((style) => style.params.distance)).toEqual([4, 8, 12]);
    expect(new Set(styles.map((style) => style.id)).size).toBe(3);
  });

  it('emits Photoshop paint order, not ag-psd key order', () => {
    // The renderer composites its below/above passes in array order, so this ordering IS the render.
    const { styles } = importStyles({
      bevel: { angle: 90, enabled: true, present: true, size: PX(4), strength: 1 },
      dropShadow: [{ angle: 90, distance: PX(4), enabled: true, present: true, size: PX(4) }],
      gradientOverlay: [{ angle: 90, enabled: true, present: true }],
      innerShadow: [{ angle: 90, distance: PX(2), enabled: true, present: true, size: PX(2) }],
      outerGlow: { enabled: true, present: true, size: PX(6) },
      solidFill: [{ color: { r: 1, g: 2, b: 3 }, enabled: true, present: true }],
      stroke: [{ enabled: true, present: true, size: PX(2) }],
    });

    expect(styles.map((style) => style.type)).toEqual([
      'drop-shadow',
      'outer-glow',
      'gradient-overlay',
      'color-overlay',
      'inner-shadow',
      'stroke',
      'bevel-emboss',
    ]);
  });

  it('keeps a Photoshop-disabled effect as a disabled style rather than dropping it', () => {
    const { styles } = importStyles({
      dropShadow: [{ angle: 90, distance: PX(4), enabled: false, present: true, size: PX(4) }],
    });
    expect(styles[0]).toMatchObject({ enabled: false, type: 'drop-shadow' });
  });

  it('drops an effect Photoshop itself removed (present: false)', () => {
    const { styles } = importStyles({
      dropShadow: [{ angle: 90, distance: PX(4), enabled: true, present: false, size: PX(4) }],
    });
    expect(styles).toHaveLength(0);
  });

  it('turns every style off when the master effects switch is off', () => {
    const { styles } = importStyles({
      disabled: true,
      dropShadow: [{ angle: 90, distance: PX(4), enabled: true, present: true, size: PX(4) }],
    });
    // The effect still exists on the layer, which is what Photoshop shows — it is just switched off.
    expect(styles[0]).toMatchObject({ enabled: false, type: 'drop-shadow' });
  });

  it('maps stroke placement across all three Photoshop positions', () => {
    for (const position of ['inside', 'center', 'outside'] as const) {
      const { styles } = importStyles({
        stroke: [{ enabled: true, position, present: true, size: PX(5) }],
      });
      expect(styles[0]?.params.placement).toBe(position);
    }
  });

  it('takes the first and last gradient stops and reports the ones between', () => {
    const { codes, styles } = importStyles({
      gradientOverlay: [{
        angle: 45,
        enabled: true,
        gradient: {
          colorStops: [
            { color: { r: 255, g: 0, b: 0 }, location: 0, midpoint: 0.5 },
            { color: { r: 0, g: 255, b: 0 }, location: 0.5, midpoint: 0.5 },
            { color: { r: 0, g: 0, b: 255 }, location: 1, midpoint: 0.5 },
          ],
          name: 'Tri',
          opacityStops: [],
          type: 'solid',
        },
        present: true,
      }],
    });

    expect(styles[0]?.params).toMatchObject({ angle: 45, color1: '#ff0000', color2: '#0000ff' });
    expect(codes).toContain('effect-parameters-not-imported');
  });
});

describe('units, colour, and bounds', () => {
  it('converts a physical length through the document resolution', () => {
    // 0.5 inch at the PSD's 72 dpi default is 36 px.
    const { styles } = importStyles({
      dropShadow: [{
        angle: 90, distance: { units: 'Inches', value: 0.5 },
        enabled: true, present: true, size: PX(4),
      }],
    });
    expect(styles[0]?.params.distance).toBe(36);
  });

  it('refuses a measurement that is not a length instead of treating it as pixels', () => {
    const { codes, styles } = importStyles({
      dropShadow: [{
        angle: 90, distance: { units: 'Density', value: 7 },
        enabled: true, present: true, size: PX(4),
      }],
    });
    expect(styles[0]?.params.distance).toBe(8); // the style default, not 7
    expect(codes).toContain('effect-units-not-imported');
  });

  it('clamps a measurement the inspector could not otherwise edit back', () => {
    const { codes, styles } = importStyles({
      dropShadow: [{ angle: 90, distance: PX(5000), enabled: true, present: true, size: PX(4) }],
    });
    expect(styles[0]?.params.distance).toBe(100);
    expect(codes).toContain('effect-measurement-clamped');
  });

  it('converts float RGB as well as byte RGB', () => {
    const { styles } = importStyles({
      solidFill: [{ color: { fr: 1, fg: 0, fb: 0.5 }, enabled: true, present: true }],
    });
    expect(styles[0]?.params.color).toBe('#ff0080');
  });

  it('refuses an ambiguous colour space rather than rendering it wrong', () => {
    // CMYK also carries a `k`, which a naive grayscale test turns into near-black.
    const { codes, styles } = importStyles({
      solidFill: [{ color: { c: 0, m: 100, y: 100, k: 0 }, enabled: true, present: true }],
    });
    expect(styles[0]?.params.color).toBe('#3b82f6'); // the style default, not #000000
    expect(codes).toContain('effect-color-space-not-imported');
  });

  it('always produces a colour the renderer can parse', () => {
    // Anything that is not exactly #rrggbb renders as pure black inside styleColorLinear.
    const { styles } = importStyles({
      dropShadow: [{ angle: 90, color: { r: 5, g: 5, b: 5 }, distance: PX(1), enabled: true, present: true, size: PX(1) }],
      solidFill: [{ color: { fr: 0.2, fg: 0.4, fb: 0.6 }, enabled: true, present: true }],
    });
    for (const style of styles) {
      for (const [key, value] of Object.entries(style.params)) {
        if (typeof value === 'string' && key.toLowerCase().includes('color')) {
          expect(value).toMatch(/^#[0-9a-f]{6}$/);
        }
      }
    }
  });
});

describe('what is refused, loudly', () => {
  it('does not attach styles to a group, because they would render nothing', () => {
    const psd: Psd = {
      children: [{
        children: [{ id: 2, imageData: pixels(2, 2) as unknown as ImageData, left: 0, name: 'Child', top: 0 }],
        effects: { dropShadow: [{ angle: 90, distance: PX(4), enabled: true, present: true, size: PX(4) }] },
        id: 1,
        name: 'Folder',
      }],
      height: 2,
      width: 2,
    };
    const parsed = parsePhotoshopBuffer(writePsdUint8Array(psd, { generateThumbnail: false }), { sourceName: 'G.psd' });
    const group = parsed.document.layers.find((layer) => layer.type === 'group');

    expect(group?.styles).toEqual([]);
    expect(parsed.warnings.map((warning) => warning.code)).toContain('group-layer-effects-not-imported');
  });

  it('reports satin and pattern overlay, which have no counterpart at all', () => {
    const { codes } = importStyles({
      patternOverlay: { enabled: true, present: true },
      satin: { enabled: true, present: true },
    });
    expect(codes).toContain('effect-satin-not-imported');
    expect(codes).toContain('effect-pattern-overlay-not-imported');
  });

  it('reports a non-default per-effect blend mode, which the renderer cannot honour', () => {
    const { codes } = importStyles({
      dropShadow: [{ angle: 90, blendMode: 'normal', distance: PX(4), enabled: true, present: true, size: PX(4) }],
    });
    // A Photoshop shadow defaults to Multiply; this one was deliberately set to Normal, and the
    // renderer composites shadows with a fixed operator either way.
    expect(codes).toContain('effect-blend-mode-not-imported');
  });

  it('caps a hostile effect count and says so', () => {
    const fill = { color: { r: 1, g: 1, b: 1 }, enabled: true, present: true };
    const { codes, styles } = importStyles({ solidFill: Array.from({ length: 200 }, () => ({ ...fill })) });

    expect(styles.length).toBeLessThanOrEqual(32);
    expect(codes).toContain('effect-count-truncated');
  });

  it('leaves a layer with no effects completely untouched', () => {
    const { codes, styles } = importStyles(undefined);
    expect(styles).toEqual([]);
    expect(codes.filter((code) => code.startsWith('effect-'))).toEqual([]);
  });
});

describe('effect export', () => {
  function exportStyles(styles: Layer['styles']) {
    const layer = { ...createRasterLayer({ height: 2, id: 'art', name: 'Art', width: 2 }), styles };
    const document = createDocument({ height: 2, layers: [layer], name: 'Styles', width: 2 });
    const result = createPhotoshopDocument({
      document,
      readLayerPixels: () => pixels(2, 2),
      readMergedPixels: () => pixels(2, 2),
    });
    return {
      codes: result.warnings.map((warning) => warning.code),
      data: result.data,
      written: readPsd(result.data, { skipThumbnail: true, useImageData: true }).children?.[0]?.effects,
    };
  }

  const style = (type: Layer['styles'][number]['type'], params: Layer['styles'][number]['params']) => ({
    enabled: true, id: `s-${type}`, params, type,
  });

  it('writes a drop shadow Photoshop can read, with the angle converted back', () => {
    const { written } = exportStyles([
      style('drop-shadow', { angle: 60, color: '#0a141e', distance: 12, opacity: 0.4, size: 9 }),
    ]);

    expect(written?.dropShadow?.[0]).toMatchObject({
      angle: 120, // the inverse of the import conversion — Photoshop's default light direction
      color: { b: 30, g: 20, r: 10 },
      distance: { units: 'Pixels', value: 12 },
      opacity: 0.4,
      size: { units: 'Pixels', value: 9 },
    });
  });

  it('survives a full editor → PSD → editor cycle for every style type', () => {
    const original = [
      style('drop-shadow', { angle: 60, color: '#102030', distance: 12, opacity: 0.4, size: 9 }),
      style('outer-glow', { color: '#ffcc00', opacity: 0.6, size: 16 }),
      style('gradient-overlay', { angle: 45, color1: '#ff0000', color2: '#0000ff', opacity: 0.8 }),
      style('color-overlay', { color: '#3366cc', opacity: 0.5 }),
      style('inner-glow', { color: '#ffeeaa', opacity: 0.55, size: 14 }),
      style('inner-shadow', { angle: 30, color: '#000000', distance: 6, opacity: 0.5, size: 5 }),
      style('stroke', { color: '#ffffff', opacity: 1, placement: 'center', width: 4 }),
      style('bevel-emboss', { angle: -120, depth: 2, highlightColor: '#ffffff', opacity: 0.75, shadowColor: '#000000', size: 10 }),
    ];
    const { data } = exportStyles(original);
    const reimported = parsePhotoshopBuffer(data, { sourceName: 'Cycle.psd' }).document.layers[0]?.styles ?? [];

    // Paint order is re-derived on import, and it happens to be the order authored above.
    expect(reimported.map((entry) => entry.type)).toEqual(original.map((entry) => entry.type));

    for (const [index, before] of original.entries()) {
      // Every numeric and colour param must come back byte-identical: the angle conversions are
      // self-inverse, colours are 8-bit either way, and measurements are whole pixels.
      expect(reimported[index]?.params, before.type).toEqual(before.params);
    }
  });

  it('writes gradient stops as 0..1 fractions, which the PSD bytes scale by 4096', () => {
    // Regression: the stops were first written as the already-scaled 0..4096 / 0..100 numbers, so
    // the file carried Lctn = 16777216 — a stop 4096x past the end of the ramp, which Photoshop
    // renders as a flat first colour. ag-psd multiplies on write and divides on read, so this is
    // the assertion that catches it; comparing only the app's own params never could.
    const { written } = exportStyles([
      style('gradient-overlay', { angle: 0, color1: '#ff0000', color2: '#0000ff', opacity: 1 }),
    ]);
    const stops = written?.gradientOverlay?.[0]?.gradient;
    const colorStops = stops && 'colorStops' in stops ? stops.colorStops : [];

    expect(colorStops.map((stop) => stop.location)).toEqual([0, 1]);
    expect(colorStops.map((stop) => stop.midpoint)).toEqual([0.5, 0.5]);
  });

  it('drops a second outer glow, because Photoshop keeps one slot', () => {
    const { codes, written } = exportStyles([
      style('outer-glow', { color: '#ff0000', opacity: 1, size: 8 }),
      style('outer-glow', { color: '#00ff00', opacity: 1, size: 20 }),
    ]);

    expect(written?.outerGlow?.color).toEqual({ b: 0, g: 0, r: 255 });
    expect(codes).toContain('layer-style-singleton-dropped');
  });

  it('writes several drop shadows, because Photoshop allows those', () => {
    const { written } = exportStyles([
      style('drop-shadow', { angle: 0, color: '#000000', distance: 4, opacity: 1, size: 2 }),
      style('drop-shadow', { angle: 0, color: '#000000', distance: 8, opacity: 1, size: 2 }),
    ]);

    expect(written?.dropShadow?.map((entry) => entry.distance?.value)).toEqual([4, 8]);
  });

  it('omits a disabled style and says so', () => {
    const { codes, written } = exportStyles([
      { ...style('drop-shadow', { angle: 0, distance: 4, opacity: 1, size: 2 }), enabled: false },
      style('color-overlay', { color: '#123456', opacity: 1 }),
    ]);

    expect(written?.dropShadow).toBeUndefined();
    expect(written?.solidFill).toHaveLength(1);
    expect(codes).toContain('disabled-layer-styles-not-exported');
  });

  it('writes nothing at all for a layer with no styles', () => {
    const { codes, written } = exportStyles([]);
    expect(written).toBeUndefined();
    expect(codes).not.toContain('layer-style-blend-mode-normalized');
  });

  it('reports the blend-mode divergence rather than inventing Photoshop\'s convention', () => {
    // The renderer composites shadows src-over, so writing Multiply would make the file look
    // different in Photoshop than it looked here.
    const { codes, written } = exportStyles([
      style('drop-shadow', { angle: 0, color: '#000000', distance: 4, opacity: 1, size: 2 }),
    ]);

    expect(written?.dropShadow?.[0]?.blendMode).toBe('normal');
    expect(codes).toContain('layer-style-blend-mode-normalized');
  });
});
