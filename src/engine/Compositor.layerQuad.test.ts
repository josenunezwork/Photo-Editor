import { describe, expect, it, vi } from 'vitest';

import { homographyFromRect, invertHomography, type QuadCorners } from '@/lib/homography';
import {
  createGroupLayer,
  createRasterLayer,
  DEFAULT_BLEND_IF,
  OPEN_BLEND_IF_RANGE,
  type Layer,
  type LayerQuad,
} from '@/model/Layer';

import { Compositor } from './Compositor';
import type { Texture } from './gl/texture';

const GL_NEAREST = 0x2600;
const GL_LINEAR = 0x2601;

const KEYSTONE = {
  corners: [{ x: 60, y: 0 }, { x: 140, y: 0 }, { x: 200, y: 80 }, { x: 0, y: 80 }],
} as unknown as LayerQuad;

function texture(width: number, height: number) {
  return {
    bind: vi.fn(),
    setFilter: vi.fn(),
    width,
    height,
  } as unknown as Texture & { setFilter: ReturnType<typeof vi.fn> };
}

interface DrawHarness {
  gl: { LINEAR: number; NEAREST: number };
  compositeProgram: { setUniform: ReturnType<typeof vi.fn>; use: ReturnType<typeof vi.fn> };
  quad: { drawFullscreen: ReturnType<typeof vi.fn> };
  resources: { getMask: ReturnType<typeof vi.fn> };
  homographyScratch: Float32Array;
  drawTextureLayer: (
    base: unknown,
    target: unknown,
    layerTexture: Texture,
    layer: Layer,
    document: unknown,
    layerIsDocument: boolean,
    clipBase: Texture | null,
  ) => boolean;
}

function drawHarness(): DrawHarness {
  const compositor = Object.create(Compositor.prototype) as DrawHarness;
  Reflect.set(compositor, 'gl', { LINEAR: GL_LINEAR, NEAREST: GL_NEAREST });
  compositor.compositeProgram = { setUniform: vi.fn(), use: vi.fn() };
  compositor.quad = { drawFullscreen: vi.fn() };
  compositor.resources = { getMask: vi.fn(() => null) };
  compositor.homographyScratch = new Float32Array(9);
  Reflect.set(compositor, 'resizingLayerIds', []);
  return compositor;
}

function draw(compositor: DrawHarness, layer: Layer, layerTexture: Texture, layerIsDocument = false): void {
  const base = { texture: { bind: vi.fn() }, bind: vi.fn() };
  const target = { bind: vi.fn() };
  compositor.drawTextureLayer(base, target, layerTexture, layer, { width: 200, height: 120 }, layerIsDocument, null);
}

function uniform(compositor: DrawHarness, name: string): unknown {
  const call = compositor.compositeProgram.setUniform.mock.calls.filter(([key]) => key === name).pop();
  return call ? call[1] : undefined;
}

function uniformNames(compositor: DrawHarness): string[] {
  return compositor.compositeProgram.setUniform.mock.calls.map(([name]) => name as string);
}

describe('Compositor.drawTextureLayer without a quad', () => {
  /**
   * The ADR 0012 fast-path pin. A quad-less layer must reach the GPU through the
   * pre-quad branch: the flag off, no matrix uploaded, and the filtering choice
   * decided by rotation/scale exactly as before. This is the unit-level stand-in
   * for the visual byte-identity check.
   */
  it('leaves the homography off and uploads no matrix', () => {
    const compositor = drawHarness();
    const layer = createRasterLayer({ name: 'Plain', width: 200, height: 80 });

    draw(compositor, layer, texture(200, 80));

    expect(uniform(compositor, 'uUseHomography')).toEqual({ kind: 'int', value: 0 });
    expect(uniformNames(compositor)).not.toContain('uInverseHomography');
    expect(uniform(compositor, 'uLayerOffset')).toEqual([0, 0]);
    expect(uniform(compositor, 'uLayerSize')).toEqual([200, 80]);
    expect(uniform(compositor, 'uLayerRotation')).toBe(0);
  });

  it('keeps the quad-free uniform sequence explicit, including inactive sampler bindings', () => {
    const compositor = drawHarness();
    draw(compositor, createRasterLayer({ name: 'Plain', width: 200, height: 80 }), texture(200, 80));

    expect(uniformNames(compositor)).toEqual([
      'uBase', 'uLayer', 'uDocumentSize', 'uLayerOffset', 'uLayerSize', 'uLayerRotation',
      'uUseHomography', 'uPremultiplied',
      'uOpacity', 'uLayerIsDocument', 'uFIndex', 'uBlendSpace', 'uCompositeAtop',
      'uLegacyComposite', 'uClampBlend', 'uHasBlendIf', 'uMask', 'uHasMask', 'uClipBase', 'uHasClipBase',
    ]);
  });

  it('sets only the Blend If enable flag for a layer with no Blend If, and the stops when it has one', () => {
    const off = drawHarness();
    draw(off, createRasterLayer({ name: 'Plain', width: 200, height: 80 }), texture(200, 80));
    expect(uniform(off, 'uHasBlendIf')).toEqual({ kind: 'int', value: 0 });
    expect(uniformNames(off)).not.toContain('uBlendIfThis');
    expect(uniformNames(off)).not.toContain('uBlendIfUnder');
    expect(uniformNames(off)).not.toContain('uBlendIfChannel');

    // An open range is the same as no Blend If: it must stay on the cheap branch.
    const open = drawHarness();
    draw(
      open,
      { ...createRasterLayer({ name: 'Open', width: 200, height: 80 }), blendIf: DEFAULT_BLEND_IF },
      texture(200, 80),
    );
    expect(uniform(open, 'uHasBlendIf')).toEqual({ kind: 'int', value: 0 });
    expect(uniformNames(open)).not.toContain('uBlendIfThis');

    const on = drawHarness();
    draw(
      on,
      {
        ...createRasterLayer({ name: 'Blend If', width: 200, height: 80 }),
        blendIf: {
          channel: 'blue',
          thisLayer: { blackFull: 0, blackFade: 0, whiteFade: 128, whiteFull: 255 },
          underlying: OPEN_BLEND_IF_RANGE,
        },
      },
      texture(200, 80),
    );
    expect(uniform(on, 'uHasBlendIf')).toEqual({ kind: 'int', value: 1 });
    expect(uniform(on, 'uBlendIfChannel')).toEqual({ kind: 'int', value: 3 });
    expect(uniform(on, 'uBlendIfThis')).toEqual([0, 0, 128 / 255, 1]);
    expect(uniform(on, 'uBlendIfUnder')).toEqual([0, 0, 1, 1]);
  });

  it('keeps the filtering switch driven by rotation and scale alone', () => {
    const untransformed = drawHarness();
    const nearest = texture(200, 80);
    draw(untransformed, createRasterLayer({ name: 'Plain', width: 200, height: 80 }), nearest);
    expect(nearest.setFilter).toHaveBeenCalledWith(GL_NEAREST);

    const rotated = drawHarness();
    const linear = texture(200, 80);
    draw(rotated, createRasterLayer({ name: 'Rotated', width: 200, height: 80, rotation: 0.4 }), linear);
    expect(linear.setFilter).toHaveBeenCalledWith(GL_LINEAR);

    const scaled = drawHarness();
    const scaledTexture = texture(400, 160);
    draw(scaled, createRasterLayer({ name: 'Scaled', width: 200, height: 80 }), scaledTexture);
    expect(scaledTexture.setFilter).toHaveBeenCalledWith(GL_LINEAR);
  });
});

describe('Compositor.drawTextureLayer with a quad', () => {
  it('finishes mask filter mutations before binding the final sampler units', () => {
    const compositor = drawHarness();
    const calls: string[] = [];
    const base = {
      texture: { bind: vi.fn((unit: number) => calls.push(`base-bind-${unit.toString()}`)) },
    };
    const target = { bind: vi.fn() };
    const layerTexture = {
      bind: vi.fn((unit: number) => calls.push(`layer-bind-${unit.toString()}`)),
      setFilter: vi.fn(() => calls.push('layer-filter')),
      width: 200,
      height: 80,
    } as unknown as Texture;
    const mask = {
      bind: vi.fn((unit: number) => calls.push(`mask-bind-${unit.toString()}`)),
      setFilter: vi.fn(() => calls.push('mask-filter')),
    } as unknown as Texture;
    const layer = {
      ...createRasterLayer({ name: 'Masked warp', width: 200, height: 80, hasMask: true, maskEnabled: true }),
      quad: KEYSTONE,
    };
    compositor.resources.getMask.mockReturnValue(mask);

    compositor.drawTextureLayer(
      base,
      target,
      layerTexture,
      layer,
      { width: 200, height: 120 },
      false,
      null,
    );

    expect(calls).toEqual([
      'layer-filter',
      'mask-filter',
      'base-bind-0',
      'layer-bind-1',
      'mask-bind-2',
      // After the draw both textures return to NEAREST so later paint passes read exact texels.
      'layer-filter',
      'mask-filter',
    ]);
  });

  it('uploads the inverse homography in column-major order and takes the projective branch', () => {
    const compositor = drawHarness();
    const layer = { ...createRasterLayer({ name: 'Warped', width: 200, height: 80 }), quad: KEYSTONE };
    const layerTexture = texture(200, 80);

    draw(compositor, layer, layerTexture);

    expect(uniform(compositor, 'uUseHomography')).toEqual({ kind: 'int', value: 1 });
    const uploaded = uniform(compositor, 'uInverseHomography');
    expect(uploaded).toBeInstanceOf(Float32Array);

    const forward = homographyFromRect(200, 80, KEYSTONE.corners as QuadCorners);
    const inverse = invertHomography(forward!)!;
    const expected = new Float32Array([
      inverse[0], inverse[3], inverse[6],
      inverse[1], inverse[4], inverse[7],
      inverse[2], inverse[5], inverse[8],
    ]);
    expect(Array.from(uploaded as Float32Array)).toEqual(Array.from(expected));

    // A projective warp always resamples, so it must force bilinear.
    expect(layerTexture.setFilter).toHaveBeenCalledWith(GL_LINEAR);
  });

  it('reuses one scratch buffer instead of allocating per draw', () => {
    const compositor = drawHarness();
    const layer = { ...createRasterLayer({ name: 'Warped', width: 200, height: 80 }), quad: KEYSTONE };

    draw(compositor, layer, texture(200, 80));
    draw(compositor, layer, texture(200, 80));

    const uploads = compositor.compositeProgram.setUniform.mock.calls
      .filter(([name]) => name === 'uInverseHomography')
      .map(([, value]) => value);
    expect(uploads).toHaveLength(2);
    expect(uploads[0]).toBe(compositor.homographyScratch);
    expect(uploads[1]).toBe(compositor.homographyScratch);
  });

  it('ignores a degenerate quad and falls back to the affine branch', () => {
    const compositor = drawHarness();
    const bowtie = { corners: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 0, y: 80 }, { x: 200, y: 80 }] } as unknown as LayerQuad;
    const layer = { ...createRasterLayer({ name: 'Broken', width: 200, height: 80 }), quad: bowtie };

    draw(compositor, layer, texture(200, 80));

    expect(uniform(compositor, 'uUseHomography')).toEqual({ kind: 'int', value: 0 });
    expect(uniformNames(compositor)).not.toContain('uInverseHomography');
  });

  it('never takes the projective branch on a document-space draw, quad or not', () => {
    const compositor = drawHarness();
    const group = { ...createGroupLayer({ name: 'Group', width: 200, height: 80 }), quad: KEYSTONE };

    draw(compositor, group as Layer, texture(200, 120), true);

    expect(uniform(compositor, 'uUseHomography')).toEqual({ kind: 'int', value: 0 });
    expect(uniform(compositor, 'uLayerIsDocument')).toEqual({ kind: 'int', value: 1 });
    expect(uniformNames(compositor)).not.toContain('uInverseHomography');
  });
});

describe('Compositor.selectionClip', () => {
  interface ClipHarness {
    resources: { getSelectionTexture: ReturnType<typeof vi.fn> };
    selectionClip: (document: unknown, layer: Layer, layerIsDocument: boolean) => {
      layerHomography: readonly number[] | null;
      cacheKey: string;
    } | null;
  }

  function clipHarness(): ClipHarness {
    const compositor = Object.create(Compositor.prototype) as ClipHarness;
    compositor.resources = { getSelectionTexture: vi.fn(() => ({ bind: vi.fn() })) };
    return compositor;
  }

  const document = { width: 200, height: 120, selection: { id: 'sel-1' } };

  it('carries no homography for a quad-less layer and keeps its cache key affine', () => {
    const compositor = clipHarness();
    const clip = compositor.selectionClip(document, createRasterLayer({ name: 'Plain', width: 200, height: 80 }), false);

    expect(clip?.layerHomography).toBeNull();
    expect(clip?.cacheKey.endsWith(':affine')).toBe(true);
  });

  it('normalizes the quad map by the source-pixel rect, not the display rect', () => {
    const compositor = clipHarness();
    const layer = {
      ...createRasterLayer({ name: 'Warped', width: 200, height: 80, sourceSize: { w: 400, h: 160 } }),
      quad: KEYSTONE,
    };

    const clip = compositor.selectionClip(document, layer, false);

    expect(clip?.layerHomography).toEqual(homographyFromRect(400, 160, KEYSTONE.corners as QuadCorners));
    expect(clip?.cacheKey.endsWith(':affine')).toBe(false);
  });

  it('drops the quad on a document-space draw', () => {
    const compositor = clipHarness();
    const group = { ...createGroupLayer({ name: 'Group', width: 200, height: 80 }), quad: KEYSTONE };

    expect(compositor.selectionClip(document, group as Layer, true)?.layerHomography).toBeNull();
  });
});
