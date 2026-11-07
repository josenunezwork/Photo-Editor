import { describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import type { Texture } from './gl/texture';
import type { Framebuffer } from './gl/framebuffer';
import { Compositor } from './Compositor';
import { LayerStyleRenderer } from './LayerStyleRenderer';

function texture() {
  return { width: 2, height: 2, bind: vi.fn(), setFilter: vi.fn() } as unknown as Texture;
}

function framebuffer(image = texture()) {
  return { texture: image, bind: vi.fn() } as unknown as Framebuffer;
}

function program() {
  return { use: vi.fn(), setUniform: vi.fn() };
}

describe('optional compositor sampler bindings', () => {
  it('rebinds absent raster mask and clip samplers to the base after a clipped masked draw', () => {
    const base = framebuffer();
    const target = framebuffer();
    const layerTexture = texture();
    const mask = texture();
    const clip = texture();
    const shader = program();
    const getMask = vi.fn((): Texture | null => mask);
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      gl: { LINEAR: 1, NEAREST: 2 }, compositeProgram: shader,
      resources: { getMask }, quad: { drawFullscreen: vi.fn() }, homographyScratch: new Float32Array(9),
    }) as unknown as { drawTextureLayer: (base: Framebuffer, target: Framebuffer, image: Texture, layer: ReturnType<typeof createRasterLayer>, document: ReturnType<typeof createDocument>, layerIsDocument: boolean, clip: Texture | null) => boolean };
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 2, height: 2, hasMask: true });
    const document = createDocument({ id: 'document', name: 'Document', width: 2, height: 2, layers: [layer] });

    compositor.drawTextureLayer(base, target, layerTexture, layer, document, false, clip);
    expect(shader.setUniform).toHaveBeenCalledWith('uMask', { kind: 'sampler2D', value: 2 });
    expect(shader.setUniform).toHaveBeenCalledWith('uClipBase', { kind: 'sampler2D', value: 3 });
    expect(mask.bind).toHaveBeenCalledWith(2);
    expect(clip.bind).toHaveBeenCalledWith(3);

    shader.setUniform.mockClear();
    getMask.mockReturnValue(null);
    compositor.drawTextureLayer(base, target, layerTexture, layer, document, false, null);
    expect(shader.setUniform).toHaveBeenCalledWith('uMask', { kind: 'sampler2D', value: 0 });
    expect(shader.setUniform).toHaveBeenCalledWith('uClipBase', { kind: 'sampler2D', value: 0 });
    expect(shader.setUniform).toHaveBeenCalledWith('uHasMask', { kind: 'int', value: 0 });
    expect(shader.setUniform).toHaveBeenCalledWith('uHasClipBase', { kind: 'int', value: 0 });
  });

  it('rebinds absent adjustment mask and clip samplers after a clipped masked draw', () => {
    const base = framebuffer();
    const target = framebuffer();
    const adjusted = framebuffer();
    const mask = texture();
    const clip = texture();
    const shader = program();
    const getMask = vi.fn((): Texture | null => mask);
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      gl: { NEAREST: 2 }, adjustmentMixProgram: shader, resources: { getMask },
      quad: { drawFullscreen: vi.fn() }, selectionClip: vi.fn(() => null),
      ops: { applyEffects: vi.fn(() => adjusted), release: vi.fn() },
    }) as unknown as { drawAdjustmentLayer: (base: Framebuffer, target: Framebuffer, layer: ReturnType<typeof createAdjustmentLayer>, document: ReturnType<typeof createDocument>, variant: 'full', clip: Texture | null) => boolean };
    const layer = createAdjustmentLayer({ id: 'adjustment', name: 'Adjustment', width: 2, height: 2,
      effects: [{ id: 'exposure', type: 'exposure', enabled: true, params: { exposure: 1, blackLevel: 0 } }] });
    layer.hasMask = true;
    const document = createDocument({ id: 'document', name: 'Document', width: 2, height: 2, layers: [layer] });

    compositor.drawAdjustmentLayer(base, target, layer, document, 'full', clip);
    expect(shader.setUniform).toHaveBeenCalledWith('uClipBase', { kind: 'sampler2D', value: 2 });
    expect(shader.setUniform).toHaveBeenCalledWith('uMask', { kind: 'sampler2D', value: 3 });
    expect(clip.bind).toHaveBeenCalledWith(2);
    expect(mask.bind).toHaveBeenCalledWith(3);

    shader.setUniform.mockClear();
    getMask.mockReturnValue(null);
    compositor.drawAdjustmentLayer(base, target, layer, document, 'full', null);
    expect(shader.setUniform).toHaveBeenCalledWith('uClipBase', { kind: 'sampler2D', value: 0 });
    expect(shader.setUniform).toHaveBeenCalledWith('uMask', { kind: 'sampler2D', value: 0 });
    expect(shader.setUniform).toHaveBeenCalledWith('uHasClipBase', { kind: 'int', value: 0 });
    expect(shader.setUniform).toHaveBeenCalledWith('uHasMask', { kind: 'int', value: 0 });
  });

  it.each(['compositeStyleOver', 'compositeGradientOver', 'compositeBevelOver'] as const)(
    'rebinds the absent clip sampler in %s',
    method => {
      const shader = program();
      const styles = Object.assign(Object.create(LayerStyleRenderer.prototype) as object, {
        styleOverProgram: shader, styleGradientOverProgram: shader, styleBevelOverProgram: shader,
        quad: { drawFullscreen: vi.fn() },
      }) as unknown as Record<typeof method, (...args: unknown[]) => void>;
      const base = framebuffer();
      const target = framebuffer();
      const effect = texture();
      const clip = texture();
      const args = method === 'compositeStyleOver'
        ? [base, target, effect, [1, 0, 0], 1]
        : method === 'compositeGradientOver'
          ? [base, target, effect, [1, 0, 0], [0, 0, 1], 0, 1]
          : [base, target, effect, [1, 1, 1], [0, 0, 0], 1];

      styles[method](...args, clip);
      expect(shader.setUniform).toHaveBeenCalledWith('uClipBase', { kind: 'sampler2D', value: 2 });
      expect(clip.bind).toHaveBeenCalledWith(2);
      shader.setUniform.mockClear();
      styles[method](...args, null);
      expect(shader.setUniform).toHaveBeenCalledWith('uClipBase', { kind: 'sampler2D', value: 0 });
      expect(shader.setUniform).toHaveBeenCalledWith('uHasClipBase', { kind: 'int', value: 0 });
    },
  );
});
