import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { Compositor } from './Compositor';
import { paintImageFragmentShader } from './Compositor.shaders';

function makePaintImageHarness() {
  const recordedUniforms: Array<{ name: string; value: unknown }> = [];
  const uploadedPixels: Uint8Array[] = [];

  const paintImageProgram = {
    use: vi.fn(),
    setUniform: vi.fn((name: string, value: unknown) => {
      recordedUniforms.push({ name, value });
    }),
  };
  const replaceImageProgram = {
    use: vi.fn(),
    setUniform: vi.fn(),
  };

  const width = 4;
  const height = 4;
  const destination = { width, height, handle: { id: 'dst' }, bind: vi.fn() };
  const source = { width, height, handle: { id: 'src' }, bind: vi.fn() };
  const tempTexture = { width, height, handle: { id: 'tmp' }, bind: vi.fn() };
  const tempFbo = { bind: vi.fn(), texture: tempTexture };
  const paintTexture = {
    width,
    height,
    bind: vi.fn(),
    destroy: vi.fn(),
    uploadPixels: vi.fn((pixels: Uint8Array) => { uploadedPixels.push(pixels.slice()); }),
    uploadSubPixels: vi.fn((_x: number, _y: number, _w: number, _h: number, pixels: Uint8Array) => {
      uploadedPixels.push(pixels.slice());
    }),
    resize: vi.fn(),
  };

  const gl = {
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    SCISSOR_TEST: 0x0c11,
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_BINDING: 0x8ca6,
    COLOR_ATTACHMENT0: 0x8ce0,
    TEXTURE_2D: 0x0de1,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    getParameter: vi.fn(() => null),
    createFramebuffer: vi.fn(() => ({ id: 'fbo' })),
    bindFramebuffer: vi.fn(),
    framebufferTexture2D: vi.fn(),
    checkFramebufferStatus: vi.fn(() => 0x8cd5),
    viewport: vi.fn(),
    deleteFramebuffer: vi.fn(),
    enable: vi.fn(),
    scissor: vi.fn(),
  };

  const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
    gl,
    paintImageProgram,
    replaceImageProgram,
    imageRegionTexture: paintTexture,
    quad: { drawFullscreen: vi.fn() },
    pool: { acquire: vi.fn(() => tempFbo), release: vi.fn() },
    resources: { getTexture: vi.fn(() => source) },
    drawableTexture: vi.fn(() => destination),
    createRgba8Texture: vi.fn(() => paintTexture),
    copyTexture: vi.fn(),
    materializeLazyBackupsForSource: vi.fn(),
    materializeLayerPreviewTexture: vi.fn(),
    ensureLazyBackupBeforeRegionWrite: vi.fn(),
    withGlState: vi.fn((op: () => void) => op()),
    bumpLayerSourceRevision: vi.fn(),
    bumpLayerSourceRevisionRegion: vi.fn(),
  }) as unknown as Compositor;

  const lastMode = () => {
    const entry = [...recordedUniforms].reverse().find((u) => u.name === 'uMode');
    return (entry?.value as { kind: string; value: number } | undefined)?.value;
  };

  return { compositor, lastMode, recordedUniforms, uploadedPixels };
}

/** Evaluates `paintImageFragmentShader`'s `uMode == 0` vs `uMode == 1` branch on one opaque pixel. */
function evalPaintImageMode(mode: 0 | 1, dstLinear: readonly [number, number, number, number], paintBytes: readonly [number, number, number, number], opacity: number): number {
  const rawR = paintBytes[0] / 255;
  const srcR = mode === 1 ? srgbToLinearChannel(rawR) : rawR;
  const srcA = (paintBytes[3] / 255) * opacity;
  const outA = srcA + dstLinear[3] * (1 - srcA);
  const premulR = srcR * srcA + dstLinear[0] * dstLinear[3] * (1 - srcA);
  const outLinearR = outA > 1e-6 ? premulR / outA : 0;
  return Math.round(linearToSrgbChannel(outLinearR) * 255);
}

describe('CPU Clone sRGB paint encoding (Finding 1)', () => {
  it('defines uMode == 1 in paintImageFragmentShader to decode srgb_to_linear before srcOver while keeping linear uMode == 0', () => {
    const mode1Idx = paintImageFragmentShader.indexOf('} else if (uMode == 1) {');
    expect(mode1Idx).toBeGreaterThan(-1);
    const mode1Body = paintImageFragmentShader.slice(mode1Idx, paintImageFragmentShader.indexOf('} else {', mode1Idx));
    expect(mode1Body).toContain('srgb_to_linear(clamp(paint.rgb, 0.0, 1.0))');
    expect(mode1Body).toContain('srcOver(dst,');

    const mode0Body = paintImageFragmentShader.slice(paintImageFragmentShader.indexOf('} else {', mode1Idx));
    expect(mode0Body).toContain('srcOver(dst, paint, alpha)');
    expect(mode0Body).not.toContain('srgb_to_linear');
  });

  it('sets uMode = 1 for srgb encoding and preserves uMode = 0 (linear default) and uMode = 2 (mask) on applyImageToDrawable', () => {
    const { compositor, lastMode } = makePaintImageHarness();
    const pixels = new Uint8Array(4 * 4 * 4).fill(128);

    // Default remains linear (mode 0) so Gradient's CPU fallback is byte-identical.
    compositor.applyImageToDrawable('layer-1', 'layer', 4, 4, pixels, 1, false);
    expect(lastMode()).toBe(0);

    // Explicit sRGB (CPU Clone) selects mode 1.
    compositor.applyImageToDrawable('layer-1', 'layer', 4, 4, pixels, 1, false, 'srgb');
    expect(lastMode()).toBe(1);

    // Mask path keeps mode 2 regardless of encoding.
    compositor.applyImageToDrawable('layer-1', 'mask', 4, 4, pixels, 1, false, 'srgb');
    expect(lastMode()).toBe(2);
  });

  it('sets uMode = 1 for srgb encoding and preserves uMode = 0 (linear default) and uMode = 2 (mask) on applyImageRegionToDrawable', () => {
    const { compositor, lastMode } = makePaintImageHarness();
    const rect = { x: 1, y: 1, w: 2, h: 2 };
    const pixels = new Uint8Array(rect.w * rect.h * 4).fill(128);

    expect(compositor.applyImageRegionToDrawable('layer-1', 'layer', 'backup-1', 4, 4, rect, pixels, 1, false)).toBe(true);
    expect(lastMode()).toBe(0);

    expect(compositor.applyImageRegionToDrawable('layer-1', 'layer', 'backup-1', 4, 4, rect, pixels, 1, false, 'srgb')).toBe(true);
    expect(lastMode()).toBe(1);

    expect(compositor.applyImageRegionToDrawable('layer-1', 'mask', 'backup-1', 4, 4, rect, pixels, 1, false, 'srgb')).toBe(true);
    expect(lastMode()).toBe(2);
  });

  it('preserves mid-grey sRGB 128 on uMode == 1 (matching GPU Clone) instead of brightening to 188 on uMode == 0', () => {
    const darkDst: readonly [number, number, number, number] = [0, 0, 0, 1];
    const midGreySrgb: readonly [number, number, number, number] = [128, 128, 128, 255];

    const fixedSrgb = evalPaintImageMode(1, darkDst, midGreySrgb, 1);
    const buggyLinear = evalPaintImageMode(0, darkDst, midGreySrgb, 1);

    expect(Math.abs(fixedSrgb - 128)).toBeLessThanOrEqual(1);
    expect(buggyLinear).toBeGreaterThanOrEqual(186);
  });

  it('wires CanvasView resourceBridge so CPU Clone uses srgb while Gradient stays linear', () => {
    const source = readFileSync(new URL('../ui/canvas/CanvasView.tsx', import.meta.url), 'utf8');
    const bridgeStart = source.indexOf('applyImage: (layerId, kind, width, height, pixels, opacity, replace, paintEncoding)');
    expect(bridgeStart).toBeGreaterThan(-1);
    const bridgeSnippet = source.slice(bridgeStart, bridgeStart + 1500);
    expect(bridgeSnippet).toContain("activeTool === 'clone' || useEditorStore.getState().activeTool === 'heal'");
    expect(bridgeSnippet).toContain('compositor.applyImageToDrawable(layerId, kind, width, height, pixels, opacity, replace, resolvedEncoding)');
    expect(bridgeSnippet).toContain("paintEncoding ?? (!replace && kind === 'layer' ? 'srgb' : 'linear')");
  });
});
