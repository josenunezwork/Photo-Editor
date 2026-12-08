import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

/**
 * Browser qualification for the Gradient tool's shader fill. Every shape, both
 * blend spaces, reverse, custom stops, dither, opacity and a hard and a
 * feathered selection are drawn by the real compositor and compared with the
 * CPU mirror (`gradientFillPaintAt`) composed in float, and with the 8-bit
 * CPU fill the tool used before. Undo and Redo must restore exact bytes.
 */
async function qualifyGradientParity(page: Page) {
  return page.evaluate(async () => {
    const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
    const gradient = await (0, eval)('import("/src/tools/paint/gradient.ts")') as typeof import('@/tools/paint/gradient');
    const ramp = await (0, eval)('import("/src/tools/paint/gradientRamp.ts")') as typeof import('@/tools/paint/gradientRamp');
    const color = await (0, eval)('import("/src/lib/color/color.ts")') as typeof import('@/lib/color/color');
    const selectionMod = await (0, eval)('import("/src/model/Selection.ts")') as typeof import('@/model/Selection');

    const width = 640;
    const height = 480;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    document.body.appendChild(canvas);
    const renderer = new engine.Compositor(canvas);
    const base = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        base[i] = Math.round(32 + (x / width) * 160);
        base[i + 1] = Math.round(48 + (y / height) * 140);
        base[i + 2] = Math.round(64 + ((x + y) / (width + height)) * 120);
        base[i + 3] = 255;
      }
    }
    const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, index) => value === b[index]);
    const line = { start: { x: 150.3, y: 120.7 }, end: { x: 470.2, y: 330.4 } };
    const hard = selectionMod.rasterizeRectangle({ x: 200, y: 140, w: 260, h: 180 }, { width, height, antialias: false });
    const feathered = selectionMod.applyFeatherRadius(hard, 12, true);
    const stops = [
      { id: 'a', offset: 0.1, color: '#101820', opacity: 1 },
      { id: 'b', offset: 0.45, color: '#f2aa4c', opacity: 0.4 },
      { id: 'c', offset: 0.8, color: '#2c5f2d', opacity: 1 },
    ];
    type Case = { opacity?: number; selection?: typeof hard; shift?: { x: number; y: number } } & Partial<import('@/tools/paint/gradient').GradientOptions>;
    const cases: Record<string, Case> = {
      linear: {},
      reflected: { shape: 'reflected' },
      radial: { shape: 'radial' },
      conical: { shape: 'conical' },
      linearBlend: { blendSpace: 'linear' },
      reversed: { reverse: true, shape: 'radial' },
      transparent: { colorMode: 'fg-transparent', opacity: 0.6 },
      custom: { colorMode: 'custom', stops },
      customLinearBlend: { colorMode: 'custom', stops, blendSpace: 'linear', shape: 'conical' },
      dithered: { dither: true },
      ditheredCustom: { dither: true, colorMode: 'custom', stops, blendSpace: 'linear' },
      hardSelection: { selection: hard, opacity: 0.8 },
      featheredSelection: { selection: feathered, shape: 'radial', shift: { x: 17, y: -9 } },
    };

    try {
      const results: Record<string, {
        applied: boolean; mirrorMax: number; mirrorOver1: number; legacyMax: number; legacyRms: number;
        changed: number; changedOutside: number; undoExact: boolean; redoExact: boolean;
      }> = {};
      const paint = [0, 0, 0, 0];
      for (const [label, input] of Object.entries(cases)) {
        const { opacity = 1, selection = null, shift = { x: 0, y: 0 }, ...partial } = input;
        const options = { shape: 'linear' as const, colorMode: 'fg-bg' as const, blendSpace: 'perceptual' as const, reverse: false, dither: false, ...partial };
        const gpuLayer = layers.createRasterLayer({ id: `gpu-${label}`, name: label, width, height });
        const refLayer = layers.createRasterLayer({ id: `ref-${label}`, name: label, width, height });
        renderer.uploadPixelsToLayer(gpuLayer.id, width, height, base);
        renderer.uploadPixelsToLayer(refLayer.id, width, height, base);
        const original = Uint8Array.from(renderer.readLayerPixelsSrgb(gpuLayer)!.data);
        const spec = ramp.gradientFillSpec(line, '#0b1d3a', '#f4e9d8', options)!;
        renderer.copyLayerTexture(gpuLayer.id, `before-${label}`);
        const applied = renderer.applyGradientToDrawable(gpuLayer.id, 'layer', width, height, spec, opacity,
          selection ? { selection, shiftX: shift.x, shiftY: shift.y } : null);
        const committed = Uint8Array.from(renderer.readLayerPixelsSrgb(gpuLayer)!.data);
        renderer.copyLayerTexture(gpuLayer.id, `after-${label}`);
        renderer.restoreLayerTexture(`before-${label}`, gpuLayer.id);
        const undone = Uint8Array.from(renderer.readLayerPixelsSrgb(gpuLayer)!.data);
        renderer.restoreLayerTexture(`after-${label}`, gpuLayer.id);
        const redone = Uint8Array.from(renderer.readLayerPixelsSrgb(gpuLayer)!.data);

        // The fill the tool made before: linear-light RGBA8, uploaded and composed.
        const geometry = { offset: shift, rotation: 0, size: { w: width, h: height }, sourceSize: { w: width, h: height } };
        renderer.applyImageToDrawable(refLayer.id, 'layer', width, height,
          gradient.createGradientPixels(width, height, shift, line, '#0b1d3a', '#f4e9d8', options, selection, geometry), opacity);
        const legacy = renderer.readLayerPixelsSrgb(refLayer)!.data;

        let mirrorMax = 0;
        let mirrorOver1 = 0;
        let legacyMax = 0;
        let legacySq = 0;
        let changed = 0;
        let changedOutside = 0;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const i = (y * width + x) * 4;
            const selected = selectionMod.selectionValueAt(selection, x + 0.5 + shift.x, y + 0.5 + shift.y);
            ramp.gradientFillPaintAt(spec, x, y, paint);
            const srcA = Math.min(1, Math.max(0, paint[3]! * selected * opacity));
            let pixelChanged = false;
            for (let channel = 0; channel < 3; channel += 1) {
              // The base is opaque, so source-over leaves alpha at 1.
              const dst = color.srgbToLinearChannel(base[i + channel]! / 255);
              const expected = Math.round(color.linearToSrgbChannel(paint[channel]! * srcA + dst * (1 - srcA)) * 255);
              const diff = Math.abs(committed[i + channel]! - expected);
              if (diff > mirrorMax) mirrorMax = diff;
              if (diff > 1) mirrorOver1 += 1;
              const legacyDiff = Math.abs(committed[i + channel]! - legacy[i + channel]!);
              if (legacyDiff > legacyMax) legacyMax = legacyDiff;
              legacySq += legacyDiff * legacyDiff;
              if (committed[i + channel] !== original[i + channel]) pixelChanged = true;
            }
            if (committed[i + 3] !== 255) mirrorOver1 += 1;
            if (pixelChanged) {
              changed += 1;
              if (selected <= 0) changedOutside += 1;
            }
          }
        }
        results[label] = {
          applied, mirrorMax, mirrorOver1, legacyMax, legacyRms: Math.sqrt(legacySq / (width * height * 3)),
          changed, changedOutside, undoExact: equal(undone, original), redoExact: equal(redone, committed),
        };
        renderer.disposeBackupResource(`before-${label}`);
        renderer.disposeBackupResource(`after-${label}`);
        renderer.disposeLayerResource(gpuLayer.id);
        renderer.disposeLayerResource(refLayer.id);
      }
      const tooManyStops = ramp.gradientFillSpec(line, '#000000', '#ffffff', {
        shape: 'linear', colorMode: 'custom', blendSpace: 'perceptual', reverse: false, dither: false,
        stops: Array.from({ length: 17 }, (_, index) => ({ id: index.toString(), offset: index / 16, color: '#336699', opacity: 1 })),
      });
      return { results, tooManyStops: tooManyStops === null, glError: (canvas.getContext('webgl2') as WebGL2RenderingContext).getError() };
    } finally {
      renderer.dispose();
      canvas.remove();
    }
  });
}

describe('Gradient shader fill parity', () => {
  it('matches the CPU mirror for every shape and option, clips to the selection, and restores exactly', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      try {
        await page.goto(url);
        const { results, tooManyStops, glError } = await qualifyGradientParity(page);
        expect(glError).toBe(0);
        expect(tooManyStops).toBe(true);
        expect(Object.keys(results)).toHaveLength(13);
        for (const [label, result] of Object.entries(results)) {
          expect(result.applied, label).toBe(true);
          expect(result.changed, label).toBeGreaterThan(10_000);
          expect(result.changedOutside, label).toBe(0);
          expect(result.undoExact, label).toBe(true);
          expect(result.redoExact, label).toBe(true);
          // A conical sweep jumps from one end of the ramp to the other along one ray, where a
          // float32 and a float64 angle may put a pixel on different sides; nothing else may differ.
          expect(result.mirrorOver1, label).toBeLessThanOrEqual(label.startsWith('conical') || label === 'customLinearBlend' ? 64 : 0);
          // The old fill stored linear-light bytes, whose darkest steps are several sRGB levels apart.
          if (!label.startsWith('dithered') && !label.startsWith('conical') && label !== 'customLinearBlend') {
            expect(result.legacyMax, label).toBeLessThanOrEqual(8);
            expect(result.legacyRms, label).toBeLessThan(1.5);
          }
        }
      } finally {
        await page.close();
      }
    } finally {
      await close();
    }
  }, 120_000);
});
