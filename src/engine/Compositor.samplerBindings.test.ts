import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { rasterizeQuickMaskTintPixels } from '@/ui/canvas/overlay/quickMaskOverlay';
import type { Texture } from './gl/texture';
import type { Framebuffer } from './gl/framebuffer';
import { Compositor } from './Compositor';
import { presentFragmentShader } from './Compositor.shaders';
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
      resources: { getMask }, quad: { drawFullscreen: vi.fn() }, homographyScratch: new Float32Array(9), resizingLayerIds: [],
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
        // compositeGradientOver binds its visible-bounds box (or this empty one) to unit 3 and restores the unit after.
        gl: { TEXTURE0: 0x84c0, TEXTURE3: 0x84c3, TEXTURE_2D: 0x0de1, TEXTURE_BINDING_2D: 0x8069, activeTexture: vi.fn(), bindTexture: vi.fn(), getParameter: vi.fn(() => null) },
        noVisibleBounds: framebuffer(),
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

describe('GPU Quick Mask present path (uMaskView == 3)', () => {
  function createPresentHarness() {
    const shader = program();
    const accTex = texture();
    const fb = framebuffer(accTex);
    const selTex = { width: 16, height: 12, bind: vi.fn(), setFilter: vi.fn() } as unknown as Texture;
    const maskTex = { width: 16, height: 12, bind: vi.fn(), setFilter: vi.fn() } as unknown as Texture;
    const updateSelectionTexture = vi.fn();
    const getSelectionTexture = vi.fn((): Texture | null => selTex);
    const getMask = vi.fn((): Texture | null => maskTex);
    const invalidateComparisonCapture = vi.fn();
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      gl: {
        NEAREST: 1,
        LINEAR: 2,
        FRAMEBUFFER: 3,
        COLOR_BUFFER_BIT: 4,
        NO_ERROR: 0,
        getError: () => 0,
        bindFramebuffer: vi.fn(),
        viewport: vi.fn(),
        clearColor: vi.fn(),
        clear: vi.fn(),
      },
      backdrop: [0.1, 0.1, 0.1],
      channelView: 'all',
      maskView: null,
      quickMaskView: false,
      maskTint: [255, 0, 0],
      syncedSelectionId: null,
      pendingSelectionSync: null,
      homographyScratch: new Float32Array(9), resizingLayerIds: [],
      presentProgram: shader,
      quad: { drawFullscreen: vi.fn() },
      resources: { updateSelectionTexture, getSelectionTexture, getMask },
      invalidateComparisonCapture,
    }) as unknown as Compositor;
    return { compositor, shader, accTex, fb, selTex, maskTex, updateSelectionTexture, getSelectionTexture, invalidateComparisonCapture };
  }

  it('uploads selection once and pan/zoom presents with uMaskView == 3 and 0 re-uploads', () => {
    const h = createPresentHarness();
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 16, height: 12 });
    const data = new Float32Array(16 * 12);
    data[0] = 1;
    const selection = createSelectionFromMask(16, 12, data);
    const doc = { ...createDocument({ id: 'doc', name: 'Doc', width: 16, height: 12, layers: [layer] }), selection };

    h.compositor.setQuickMaskView(true);
    expect(h.invalidateComparisonCapture).toHaveBeenCalledTimes(1);
    // Idempotent second call does not invalidate again.
    h.compositor.setQuickMaskView(true);
    expect(h.invalidateComparisonCapture).toHaveBeenCalledTimes(1);

    h.compositor.present(h.fb, { zoom: 1, panX: 0, panY: 0 }, { width: 100, height: 80, dpr: 1 }, doc);
    expect(h.updateSelectionTexture).toHaveBeenCalledTimes(1);
    expect(h.selTex.bind).toHaveBeenCalledWith(1);
    expect(h.shader.setUniform).toHaveBeenCalledWith('uMaskView', { kind: 'int', value: 3 });
    expect(h.shader.setUniform).toHaveBeenCalledWith('uInspectMask', { kind: 'sampler2D', value: 1 });
    expect(h.shader.setUniform).toHaveBeenCalledWith('uMaskSize', [16, 12]);

    // Subsequent pan & zoom frames reuse the uploaded selection texture with 0 CPU/GPU uploads.
    h.shader.setUniform.mockClear();
    (h.selTex.bind as ReturnType<typeof vi.fn>).mockClear();
    h.compositor.present(h.fb, { zoom: 2.5, panX: -12, panY: 7 }, { width: 100, height: 80, dpr: 1 }, doc);
    expect(h.updateSelectionTexture).toHaveBeenCalledTimes(1);
    expect(h.selTex.bind).toHaveBeenCalledWith(1);
    expect(h.shader.setUniform).toHaveBeenCalledWith('uMaskView', { kind: 'int', value: 3 });
    expect(h.shader.setUniform).toHaveBeenCalledWith('uInspectMask', { kind: 'sampler2D', value: 1 });
    expect(h.shader.setUniform).toHaveBeenCalledWith('uMaskSize', [16, 12]);
  });

  it('presents Quick Mask in the chosen color', () => {
    const h = createPresentHarness();
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 16, height: 12 });
    const doc = createDocument({ id: 'doc', name: 'Doc', width: 16, height: 12, layers: [layer] });
    h.compositor.setQuickMaskView(true);
    h.compositor.setMaskTint([0, 255, 51]);
    expect(h.invalidateComparisonCapture).toHaveBeenCalledTimes(2);
    h.compositor.present(h.fb, { zoom: 1, panX: 0, panY: 0 }, { width: 100, height: 80, dpr: 1 }, doc);
    expect(h.shader.setUniform).toHaveBeenCalledWith('uMaskTint', [0, 1, 0.2]);
  });

  it('rebinds uInspectMask to unit 0 with uMaskSize [0, 0] when Quick Mask is active and selection is null', () => {
    const h = createPresentHarness();
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 16, height: 12 });
    const doc = createDocument({ id: 'doc', name: 'Doc', width: 16, height: 12, layers: [layer] });

    h.compositor.setQuickMaskView(true);
    h.compositor.present(h.fb, { zoom: 1, panX: 0, panY: 0 }, { width: 100, height: 80, dpr: 1 }, doc);

    expect(h.updateSelectionTexture).not.toHaveBeenCalled();
    expect(h.selTex.bind).not.toHaveBeenCalled();
    expect(h.shader.setUniform).toHaveBeenCalledWith('uMaskView', { kind: 'int', value: 3 });
    expect(h.shader.setUniform).toHaveBeenCalledWith('uInspectMask', { kind: 'sampler2D', value: 0 });
    expect(h.shader.setUniform).toHaveBeenCalledWith('uMaskSize', [0, 0]);

    // Turning Quick Mask off resets uMaskView to 0 and keeps uInspectMask on unit 0.
    h.shader.setUniform.mockClear();
    h.compositor.setQuickMaskView(false);
    expect(h.invalidateComparisonCapture).toHaveBeenCalledTimes(2);
    h.compositor.present(h.fb, { zoom: 1, panX: 0, panY: 0 }, { width: 100, height: 80, dpr: 1 }, doc);
    expect(h.shader.setUniform).toHaveBeenCalledWith('uMaskView', { kind: 'int', value: 0 });
    expect(h.shader.setUniform).toHaveBeenCalledWith('uInspectMask', { kind: 'sampler2D', value: 0 });
  });

  it('keeps layer mask inspection (uMaskView == 2) distinct from Quick Mask (uMaskView == 3)', () => {
    const h = createPresentHarness();
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 16, height: 12, hasMask: true });
    const doc = createDocument({ id: 'doc', name: 'Doc', width: 16, height: 12, layers: [layer] });

    h.compositor.setQuickMaskView(true);
    h.compositor.setMaskView({ documentId: 'doc', layerId: 'layer', mode: 'overlay' });
    h.compositor.present(h.fb, { zoom: 1, panX: 0, panY: 0 }, { width: 100, height: 80, dpr: 1 }, doc);

    expect(h.maskTex.bind).toHaveBeenCalledWith(1);
    expect(h.shader.setUniform).toHaveBeenCalledWith('uMaskView', { kind: 'int', value: 2 });
    expect(h.shader.setUniform).toHaveBeenCalledWith('uInspectMask', { kind: 'sampler2D', value: 1 });

    // Clearing layer mask inspect restores Quick Mask uMaskView == 3.
    h.shader.setUniform.mockClear();
    h.compositor.setMaskView({ documentId: null, layerId: null, mode: null });
    h.compositor.present(h.fb, { zoom: 1, panX: 0, panY: 0 }, { width: 100, height: 80, dpr: 1 }, doc);
    expect(h.shader.setUniform).toHaveBeenCalledWith('uMaskView', { kind: 'int', value: 3 });
  });

  it('reads the selection for uMaskView == 3 from the top down, and tints both overlays with the chosen color', () => {
    expect(presentFragmentShader).toContain('if (uMaskView == 1 || uMaskView == 2)');
    expect(presentFragmentShader).toContain('outColor = vec4(mix(display, uMaskTint, (1.0 - coverage) * 0.5), 1.0);');
    expect(presentFragmentShader).toContain('if (uMaskView == 3)');
    expect(presentFragmentShader).toContain('if (uMaskView == 3) return at;');
    expect(presentFragmentShader).toContain('texelFetch(uInspectMask, ivec2(px), 0).r');
    expect(presentFragmentShader).toContain('ivec2(x, selection ? y : size.y - 1 - y)');
    expect(presentFragmentShader.split('uMaskTint, (1.0 - coverage) * 0.5')).toHaveLength(3);
    // uMaskView == 3 must execute after uChannelMode computes display so Quick Mask overlays channel views cleanly.
    expect(presentFragmentShader.lastIndexOf('if (uMaskView == 3)')).toBeGreaterThan(presentFragmentShader.indexOf('if (uChannelMode != 0)'));
  });

  it('matches the CPU overlay pixel alignment and sRGB tint colour across fractional pan/zoom: within 1/255, zoomed out within 5/255', () => {
    const docSize = { width: 17, height: 13 };
    const selData = new Float32Array(docSize.width * docSize.height);
    for (let y = 0; y < docSize.height; y += 1) {
      for (let x = 0; x < docSize.width; x += 1) {
        // Asymmetric top/bottom gradient catches any accidental Y-flip immediately.
        selData[y * docSize.width + x] = y < 4 ? 1 : (x + y * 2) / (docSize.width + docSize.height * 2);
      }
    }
    const selection = createSelectionFromMask(docSize.width, docSize.height, selData);
    const canvasSize = { width: 30, height: 24 };
    const display = [0.25, 0.6, 0.85] as const;
    // inspectedCoverage zoomed out: the mean of what lies under the pixel, by how much of it does.
    const mean = (data: Float32Array, imageX: number, imageY: number, side: number) => {
      const share = (at: number, i: number, length: number) =>
        Math.max(0, Math.min(at + side, length, i + 1) - Math.max(at - side, 0, i));
      let sum = 0;
      let total = 0;
      data.forEach((value, i) => {
        const weight = share(imageX, i % docSize.width, docSize.width) * share(imageY, Math.floor(i / docSize.width), docSize.height);
        sum += value * weight;
        total += weight;
      });
      return sum / total;
    };

    for (const { sel, viewport } of [
      { sel: selection, viewport: { zoom: 1.35, panX: 3.4, panY: 2.2 } },
      { sel: selection, viewport: { zoom: 0.65, panX: -2.1, panY: 4.8 } },
      { sel: null, viewport: { zoom: 1.5, panX: 4, panY: 3 } },
    ]) {
      const cpuTint = rasterizeQuickMaskTintPixels(sel, docSize, viewport, canvasSize);
      expect(cpuTint).not.toBeNull();
      if (!cpuTint) return;

      for (let y = 0; y < canvasSize.height; y += 1) {
        for (let x = 0; x < canvasSize.width; x += 1) {
          // Exact presentFragmentShader math at dpr = 1.
          const screenX = x + 0.5;
          const screenY = y + 0.5;
          const imageX = (screenX - viewport.panX) / viewport.zoom;
          const imageY = (screenY - viewport.panY) / viewport.zoom;
          const inDoc = imageX >= 0 && imageY >= 0 && imageX < docSize.width && imageY < docSize.height;
          const offset = (y * canvasSize.width + x) * 4;
          const cpuR = cpuTint.data[offset]!;
          const cpuA = cpuTint.data[offset + 3]!;

          if (!inDoc) {
            expect(cpuR).toBe(0);
            expect(cpuA).toBe(0);
            continue;
          }

          expect(cpuR).toBe(255);
          const docX = Math.floor(imageX);
          const docY = Math.floor(imageY);
          const zoomedOut = viewport.zoom < 1;
          const cov = !sel ? 0 : zoomedOut ? mean(sel.data, imageX, imageY, 0.5 / viewport.zoom)
            : Math.min(1, Math.max(0, sel.data[docY * docSize.width + docX]!));
          const gpuAlpha = (1 - cov) * 0.5;
          const cpuAlpha = cpuA / 255;

          const gpuOut = [
            display[0] + (1 - display[0]) * gpuAlpha,
            display[1] * (1 - gpuAlpha),
            display[2] * (1 - gpuAlpha),
          ];
          const cpuOut = [
            display[0] + (1 - display[0]) * cpuAlpha,
            display[1] * (1 - cpuAlpha),
            display[2] * (1 - cpuAlpha),
          ];
          for (let c = 0; c < 3; c += 1) {
            expect(Math.abs(gpuOut[c]! - cpuOut[c]!)).toBeLessThanOrEqual((zoomedOut ? 5 : 1) / 255 + 1e-6);
          }
        }
      }
    }
  });

  it('wires CanvasView GPU/2D Quick Mask handoff and forwards quickMaskView to draft previews', () => {
    const compositorSource = readFileSync(new URL('./Compositor.ts', import.meta.url), 'utf8');
    const canvasViewSource = readFileSync(new URL('../ui/canvas/CanvasView.tsx', import.meta.url), 'utf8');

    expect(compositorSource).toContain('child.setQuickMaskView(this.quickMaskView);');
    expect(canvasViewSource).toContain('compositor.setQuickMaskView(quickMaskGpuActive);');
    expect(canvasViewSource).toContain('wantQuickMaskGpu !== presentedQuickMaskGpu');
    expect(canvasViewSource).toContain('if (quickMaskActive && quickMaskSession !== null) {');
    expect(canvasViewSource).toContain('cache?.tint ?? null');
    expect(canvasViewSource).toContain('cache.strokeSession === session');
  });
});
