import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

interface Stroke { alphaMoved: number; recolored: number; farthestFromGray: number }

/**
 * Every tool that writes pixels, through the lock and the real compositor, on a disc whose wide edge fades out and whose
 * clear pixels hide a bright red. Each stroke is read in the middle and at its end, bit by bit.
 * `gray`: the disc and the paint are one gray, so any other color is something that crept in from outside.
 */
async function strokeEveryTool(page: Page): Promise<{ strokes: Record<string, Stroke>; maskPainted: boolean; contentsWhole: boolean; glError: number }> {
  return page.evaluate(async () => {
    const load = <T>(path: string) => (0, eval)(`import(${JSON.stringify(path)})`) as Promise<T>;
    const { Compositor } = await load<typeof import('@/engine/Compositor')>('/src/engine/Compositor.ts');
    const { createBlankDocument } = await load<typeof import('@/model/Document')>('/src/model/Document.ts');
    const { useEditorStore } = await load<typeof import('@/state/editorStore')>('/src/state/editorStore.ts');
    const { paintWithinTransparencyLock } = await load<typeof import('@/state/transparencyLock')>('/src/state/transparencyLock.ts');
    const { gradientFillSpec } = await load<typeof import('@/tools/paint/gradientRamp')>('/src/tools/paint/gradientRamp.ts');
    const { convolveKernel, convolveRegion } = await load<typeof import('@/tools/paint/convolve')>('/src/tools/paint/convolve.ts');
    const { healRegion } = await load<typeof import('@/tools/paint/heal')>('/src/tools/paint/heal.ts');
    const smudge = await load<typeof import('@/tools/paint/smudge')>('/src/tools/paint/smudge.ts');
    const liquify = await load<typeof import('@/tools/paint/liquify')>('/src/tools/paint/liquify.ts');

    const size = 96;
    const whole = { x: 0, y: 0, w: size, h: size };
    const canvas = document.body.appendChild(document.createElement('canvas'));
    const renderer = new Compositor(canvas);
    if (!await renderer.loadGpuPaint()) throw new Error('GPU dab evaluator unavailable');
    const blank = createBlankDocument(size, size, 'cut-out');
    const layer = blank.layers[0]!;
    const { id } = layer;
    const mark = (change: Partial<typeof layer>) => { useEditorStore.setState({ document: { ...blank, layers: [{ ...layer, ...change }] } }); };
    const every = { red: true, green: true, blue: true, alpha: false };
    const paint = paintWithinTransparencyLock({
      applyCoverage: (...paint) => renderer.applyCoverageToDrawable(...paint),
      applyCoverageRegion: (...paint) => renderer.applyCoverageRegionToDrawable(...paint),
      applySelectionCoverage: (...paint) => renderer.applySelectionCoverageToDrawable(...paint),
      applyGpuBrushDabs: (...dabs) => renderer.applyGpuBrushDabsToDrawable(...dabs),
      applyGpuCloneDabs: (...dabs) => renderer.applyGpuCloneDabsToDrawable(...dabs),
      applyImage: (...image) => renderer.applyImageToDrawable(...image),
      applyImageRegion: (...image) => renderer.applyImageRegionToDrawable(...image),
      applyGradient: (...fill) => renderer.applyGradientToDrawable(...fill),
      applyDisplacementWarp: (...warp) => renderer.applyDisplacementWarp(...warp),
    }, (run) => {
      renderer.setChannelTarget({ ...every, keepAlpha: true });
      try { return run(); } finally { renderer.setChannelTarget(every); }
    });

    const half = (value: number) => { const [bits] = new Uint32Array(new Float32Array([value]).buffer); return value < 2 ** -14 ? 0 : ((bits! >>> 13) & 0x3ff) | (((bits! >>> 23) - 112) << 10); };
    const drawDisc = (gray: boolean) => {
      renderer.uploadPixelsToLayer(id, size, size, new Uint8Array(size * size * 4));
      const [tile] = renderer.captureDrawableTiles(id, 'layer', id, [{ x: 0, y: 0, width: size, height: size }], { preferHalfFloat: true });
      const data = tile!.data.slice() as Uint16Array;
      for (let i = 0; i < data.length; i += 4) {
        const x = (i / 4) % size;
        const alpha = Math.min(1, Math.max(0, (44 - Math.hypot(x + 0.5 - size / 2, Math.floor(i / 4 / size) + 0.5 - size / 2)) / 30));
        const color = gray || x % 16 < 8 ? [0.45, 0.45, 0.45] : [0.05, 0.3, 0.7];
        data.set(alpha > 0 ? [...color.map(half), half(alpha)] : [half(0.9), 0, 0, 0], i);
      }
      renderer.restoreDrawableTiles(id, 'layer', [{ ...tile!, data }]);
    };
    const bits = () => renderer.readLayerHalfPixels(layer)!.data;
    const bytes = () => renderer.readLayerPixelsSrgb(layer)!.data;
    const backUp = () => { if (!renderer.copyLayerTexture(id, 'before')) throw new Error('backup failed'); };

    const drag = [{ x: 6, y: 40, pressure: 1 }, { x: 52, y: 50, pressure: 1 }, { x: 92, y: 60, pressure: 1 }] as const;
    const dab = { radiusX: 16, radiusY: 16, flow: 1, buildUp: 0, hardness: 0.4, pencil: false };
    /** Coverage of a soft brush laid along the drag as far as `end`. */
    const covered = (end: number) => Float32Array.from({ length: size * size }, (_, i) => Math.max(0, ...drag.slice(0, end + 1).map(({ x, y }) => (
      Math.min(1, Math.max(0, (18 - Math.hypot(i % size - x, Math.floor(i / size) - y)) / 9))))));
    const convolved = (mode: 'blur' | 'sharpen') => (end: number, source: Uint8Array) => {
      const pixels = convolveRegion({ x: 0, y: 0, width: size, height: size, data: source }, size, size, covered(end), whole, convolveKernel(mode, 80, size, size));
      return paint.applyImageRegion(id, 'layer', 'before', size, size, whole, pixels, 1, true);
    };
    const tools = (gray: boolean, transparencyLocked: boolean): Record<string, (end: number, source: Uint8Array) => unknown> => {
      const field = liquify.createLiquifyField(size, size);
      const smudgeOptions = { size: 34, hardness: 40, spacing: 10, rate: 90, transparencyLocked };
      let smudged = null as ReturnType<typeof smudge.beginSmudgeStroke> | null;
      const spec = (end: number) => gradientFillSpec({ start: { x: 0, y: 0 }, end: drag[end]! }, gray ? '#b3b3b3' : '#000000', '#ffffff', {
        shape: 'linear', colorMode: 'fg-transparent', blendSpace: 'linear', reverse: false, dither: false,
      })!;
      return {
        gradient: (end) => { renderer.restoreLayerTexture('before', id); return paint.applyGradient(id, 'layer', size, size, spec(end), 0.8, null); },
        'gradient without the card': (end) => {
          renderer.restoreLayerTexture('before', id);
          // Linear light in bytes, as `createGradientPixels` hands it over.
          paint.applyImage(id, 'layer', size, size, Uint8Array.from({ length: size * size * 4 }, (_, i) => (i % 4 === 3 ? 60 + end * 60 : gray ? 115 : 0)), 0.8, false);
        },
        healing: (end, source) => {
          const weights = covered(end);
          const holes = Uint8Array.from(weights, (weight) => (weight > 0 ? 1 : 0));
          const healed = healRegion(source, source, holes, size, size, { linearLight: true, multigrid: true });
          const pixels = source.map((value, i) => (i % 4 < 3 && source[i - (i % 4) + 3]! > 0 ? value + ((healed[i]! - (gray ? 0 : 30)) - value) * weights[i >> 2]! : value));
          return paint.applyImageRegion(id, 'layer', id, size, size, whole, pixels, 1, true);
        },
        clone: (end) => paint.applyGpuCloneDabs(id, 'before', 'clone', size, size, whole, drag.slice(0, end + 1).map((at) => ({ ...dab, ...at })), true, 0.9, false, { x: 8, y: 4 }, { offset: layer.offset, rotation: 0, size: layer.size }),
        'clone without the card': (end, source) => {
          const weights = covered(end);
          const pixels = source.map((_, i) => { const from = i + 4 * 8; const value = source[from] ?? 0; return i % 4 === 3 ? value * weights[i >> 2]! : value; });
          return paint.applyImageRegion(id, 'layer', 'before', size, size, whole, pixels, 0.9, false, 'srgb');
        },
        blur: convolved('blur'),
        sharpen: convolved('sharpen'),
        smudge: (end, source) => {
          smudged ??= smudge.beginSmudgeStroke(source, size, size, layer, drag[0], smudgeOptions, null);
          smudge.extendSmudgeStroke(smudged, drag[end]!, smudgeOptions);
          const pending = smudge.consumeSmudgePendingRegion(smudged);
          return !pending || paint.applyImageRegion(id, 'layer', 'before', size, size, pending.rect, pending.pixels, 1, true);
        },
        liquify: (end) => {
          const dirty = liquify.applyLiquifyPath(field, {
            fromX: drag[end - 1]!.x, fromY: drag[end - 1]!.y, toX: drag[end]!.x, toY: drag[end]!.y,
            layerWidth: size, layerHeight: size, gridScale: 1, brushSize: 36, strength: 0.9, mode: 'push',
          });
          paint.applyDisplacementWarp(id, 'before', size, size, field.data, dirty);
        },
        'whole layer replaced': (end) => { paint.applyImage(id, 'layer', size, size, new Uint8Array(size * size * 4).fill(gray ? 179 : 90 * end).map((value, i) => (i % 4 === 3 ? 255 : value)), 1, true); },
      };
    };

    const strokes: Record<string, Stroke> = {};
    for (const [picture, locked, gray] of [['gray', true, true], ['striped', true, false], ['unlocked', false, false]] as const) for (const [tool, stroke] of Object.entries(tools(gray, locked))) {
      mark({ transparencyLocked: locked });
      drawDisc(gray);
      backUp();
      const before = bits().slice();
      const source = Uint8Array.from(bytes());
      for (const end of [1, 2]) {
        if (stroke(end, source) === false) throw new Error(`${tool}: refused`);
        const after = bits();
        const shown = bytes();
        const seen: Stroke = { alphaMoved: 0, recolored: 0, farthestFromGray: 0 };
        for (let i = 0; i < before.length; i += 4) {
          if (after[i + 3] !== before[i + 3]) seen.alphaMoved += 1;
          if (before[i + 3] === 0) continue;
          if ([0, 1, 2].some((c) => Math.abs(shown[i + c]! - source[i + c]!) > 2)) seen.recolored += 1;
          for (let c = 0; c < 3; c += 1) seen.farthestFromGray = Math.max(seen.farthestFromGray, Math.abs(shown[i + c]! - 179));
        }
        strokes[`${picture}, ${tool}, ${end === 1 ? 'halfway' : 'done'}`] = seen;
      }
      renderer.disposeBackupResource('before');
    }

    mark({ transparencyLocked: true });
    renderer.createMask(layer, 1);
    paint.applyGradient(id, 'mask', size, size, gradientFillSpec({ start: { x: 0, y: 0 }, end: { x: size, y: 0 } }, '#000000', '#ffffff', { shape: 'linear', colorMode: 'fg-bg', blendSpace: 'linear', reverse: false, dither: false })!, 1, null);
    const maskPainted = renderer.readMaskPixelsSrgb({ ...layer, hasMask: true })!.data[0]! < 20;
    // The lock stays marked on a layer that became a Smart Object, and what is in there may be larger than what was.
    mark({ transparencyLocked: true, smartObject: {} as NonNullable<typeof layer.smartObject> });
    paint.applyImage(id, 'layer', size, size, new Uint8Array(size * size * 4).fill(255), 1, true);
    const contentsWhole = bytes().every((value) => value === 255);
    const glError = (canvas.getContext('webgl2') as WebGL2RenderingContext).getError();
    renderer.dispose();
    return { strokes, maskPainted, contentsWhole, glError };
  });
}

describe('Lock Transparent Pixels under every tool that writes pixels', () => {
  it('keeps the coverage to the last bit, halfway and at the end, and lets nothing creep in at a soft edge', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      await page.goto(url);
      const { strokes, maskPainted, contentsWhole, glError } = await strokeEveryTool(page);
      expect(glError).toBe(0);
      expect(Object.keys(strokes)).toHaveLength(3 * 10 * 2);
      for (const [name, { alphaMoved, recolored, farthestFromGray }] of Object.entries(strokes)) {
        // The same stroke does move the coverage without the lock.
        if (name.startsWith('unlocked')) expect(alphaMoved, name).toBeGreaterThan(0);
        else expect(alphaMoved, name).toBe(0);
        if (name.startsWith('gray')) expect(farthestFromGray, name).toBeLessThanOrEqual(1);
        else expect(recolored, name).toBeGreaterThan(40);
      }
      expect(maskPainted).toBe(true);
      expect(contentsWhole).toBe(true);
    } finally {
      await close();
    }
  }, 60_000);
});
