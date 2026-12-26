import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

/**
 * Browser qualification for GPU multi-dab brush and clone rendering:
 * 1. Committed pixels equal the live stroke preview byte-for-byte, and Undo/Redo
 *    round-trip both pre-stroke and committed pixels without drift.
 * 2. One soft brush (coarse S=4 float16 coverage) and one hard brush (S=1 sharp
 *    analytic coverage) match reference per-pixel CPU stamping, with monotonic
 *    radial falloff and no 8-bit quantization banding.
 */
async function qualifyBrushCommitParity(page: Page) {
  return page.evaluate(async () => {
    const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
    const brushMod = await (0, eval)('import("/src/tools/paint/brush.ts")') as typeof import('@/tools/paint/brush');
    const colorMod = await (0, eval)('import("/src/lib/color/color.ts")') as typeof import('@/lib/color/color');
    const historyMod = await (0, eval)('import("/src/ui/canvas/pixelOps/regionTileHistory.ts")') as typeof import('@/ui/canvas/pixelOps/regionTileHistory');
    const selectionMod = await (0, eval)('import("/src/model/Selection.ts")') as typeof import('@/model/Selection');

    const width = 640;
    const height = 480;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    document.body.appendChild(canvas);
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    const renderer = new engine.Compositor(canvas);
    // The editor fetches the GPU dab evaluator when a paint tool is first chosen.
    if (!await renderer.loadGpuPaint()) throw new Error('GPU dab evaluator unavailable');

    const buildBase = () => {
      const pixels = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          pixels[i] = Math.round(32 + (x / width) * 160);
          pixels[i + 1] = Math.round(48 + (y / height) * 140);
          pixels[i + 2] = Math.round(64 + ((x + y) / (width + height)) * 120);
          pixels[i + 3] = 255;
        }
      }
      return pixels;
    };

    const bytesEqual = (a: Uint8Array, b: Uint8Array): boolean => {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i += 1) {
        if (a[i] !== b[i]) return false;
      }
      return true;
    };

    const compareBytes = (actual: Uint8Array, reference: Uint8Array) => {
      let maxAbsDiff = 0;
      let sumSq = 0;
      for (let i = 0; i < actual.length; i += 1) {
        const diff = Math.abs((actual[i] ?? 0) - (reference[i] ?? 0));
        if (diff > maxAbsDiff) maxAbsDiff = diff;
        sumSq += diff * diff;
      }
      return {
        maxAbsDiff,
        rmsDiff: Math.sqrt(sumSq / actual.length),
      };
    };

    try {
      const base = buildBase();
      const paintColor = colorMod.rgbaToLinearTuple(colorMod.hexToRgba('#e86a33'));
      const opacity = 0.85;
      const points = [
        { x: 160, y: 180, pressure: 1 },
        { x: 320, y: 220, pressure: 1 },
        { x: 470, y: 265, pressure: 1 },
      ] as const;

      // `clip` paints inside a marquee: the GPU dab pass fetches the selection texel, the
      // reference stamps per pixel on the CPU. `offset` moves the layer off the document
      // origin; `pressure` varies the flow so the sequential dab program runs too.
      const runBrushCase = (
        label: string,
        hardness: number,
        clip?: { feather: number; offset?: { x: number; y: number }; pressure?: boolean },
      ) => {
        const offset = clip?.offset ?? { x: 0, y: 0 };
        const hardMarquee = clip
          ? selectionMod.rasterizeRectangle({ x: 220, y: 150, w: 190, h: 120 }, { width, height, antialias: false })
          : null;
        const selection = hardMarquee && clip && clip.feather > 0
          ? selectionMod.applyFeatherRadius(hardMarquee, clip.feather, true)
          : hardMarquee;
        const strokePoints = clip?.pressure
          ? points.map((point, index) => ({ ...point, pressure: [0.45, 1, 0.7][index] ?? 1 }))
          : points;
        const gpuLayer = layers.createRasterLayer({ id: `gpu-${label}`, name: `GPU ${label}`, width, height });
        const refLayer = layers.createRasterLayer({ id: `ref-${label}`, name: `Ref ${label}`, width, height });
        renderer.uploadPixelsToLayer(gpuLayer.id, width, height, base);
        renderer.uploadPixelsToLayer(refLayer.id, width, height, base);
        const originalBytes = Uint8Array.from(renderer.readLayerPixelsSrgb(gpuLayer)!.data);

        const backupId = `backup-gpu-${label}`;
        const refBackupId = `backup-ref-${label}`;
        if (!renderer.beginLazyLayerBackup(gpuLayer.id, backupId)) throw new Error('lazy backup failed');
        if (!renderer.copyLayerTexture(refLayer.id, refBackupId)) throw new Error('ref backup failed');

        const gpuOpts = {
          size: 240,
          hardness,
          opacity: 85,
          flow: 50,
          spacing: 25,
          kind: 'brush' as const,
          deferCpuRaster: true,
        };
        const refOpts = { ...gpuOpts, deferCpuRaster: false };

        // Step 1: pointer-down opening dab
        const gpuStroke = brushMod.beginBrushStroke(width, height, offset, strokePoints[0]!, gpuOpts, selection, 0);
        const refStroke = brushMod.beginBrushStroke(width, height, offset, strokePoints[0]!, refOpts, selection, 0);
        const selectionClip = brushMod.strokeSelectionClip([gpuStroke]);
        if (Boolean(selection) !== Boolean(selectionClip)) throw new Error('selection stroke did not defer to the GPU clip');

        const firstRect = brushMod.combinedPendingStrokeDirtyRect([gpuStroke])!;
        const firstDabs = brushMod.consumePendingStrokeDabs([gpuStroke]);
        if (!renderer.applyGpuBrushDabsToDrawable(
          gpuLayer.id, 'layer', backupId, backupId, width, height, firstRect, firstDabs, true, paintColor, opacity,
          false, 'normal', undefined, selectionClip,
        )) {
          throw new Error('GPU opening dab failed');
        }
        brushMod.clearPendingStrokeBounds([gpuStroke]);

        // Step 2: batched multi-segment drag
        for (let i = 1; i < strokePoints.length; i += 1) {
          brushMod.extendBrushStroke(gpuStroke, strokePoints[i]!, gpuOpts, selection);
          brushMod.extendBrushStroke(refStroke, strokePoints[i]!, refOpts, selection);
        }
        const dragRect = brushMod.combinedPendingStrokeDirtyRect([gpuStroke])!;
        const dragDabs = brushMod.consumePendingStrokeDabs([gpuStroke]);
        if (!renderer.applyGpuBrushDabsToDrawable(
          gpuLayer.id, 'layer', backupId, backupId, width, height, dragRect, dragDabs, false, paintColor, opacity,
          false, 'normal', undefined, selectionClip,
        )) {
          throw new Error('GPU drag dabs failed');
        }
        brushMod.clearPendingStrokeBounds([gpuStroke]);

        // Reference per-pixel CPU coverage upload over the full dirty rect
        const fullRefRect = brushMod.strokeDirtyRect(refStroke)!;
        const refCoverageBytes = brushMod.coverageToTextureBytesRegion(
          brushMod.strokeCoverageSource(refStroke),
          width,
          fullRefRect,
        );
        renderer.applyCoverageRegionToDrawable(
          refLayer.id, 'layer', refBackupId, width, height, fullRefRect, refCoverageBytes, paintColor, opacity,
        );

        const previewBytes = Uint8Array.from(renderer.readLayerPixelsSrgb(gpuLayer)!.data);
        const refBytes = Uint8Array.from(renderer.readLayerPixelsSrgb(refLayer)!.data);

        // Commit via tight subtile history plan, then test Undo & Redo
        const tightRects = brushMod.combinedStrokeTightTileRects([gpuStroke]);
        if (!tightRects || tightRects.length === 0) throw new Error('Expected non-empty tight tile rects');
        const plan = historyMod.planRegionTileHistoryFromRects(
          {
            captureTiles: (srcId, rects) => renderer.captureDrawableTiles(gpuLayer.id, 'layer', srcId, rects, { preferHalfFloat: true }),
            captureTilePair: (beforeId, afterId, rects) => renderer.captureDrawableTilePair(gpuLayer.id, 'layer', beforeId, afterId, rects, { preferHalfFloat: true }),
          },
          backupId,
          gpuLayer.id,
          tightRects,
          width,
          height,
        );
        if (plan.status !== 'tiles') throw new Error(`Expected tiles plan, got ${plan.status}`);
        const bridgeStub = {
          restoreDrawableTilesChecked: (layerId: string, kind: 'layer' | 'mask', desired: typeof plan.diff.before, expected: typeof plan.diff.after) =>
            renderer.restoreDrawableTilesChecked(layerId, kind, desired, expected),
        };
        const cmd = historyMod.createCompatibleRegionTileDiffCommandParts(
          { layerId: gpuLayer.id, kind: 'layer' },
          plan.diff,
          () => bridgeStub as unknown as ReturnType<typeof import('@/state/editorStore').useEditorStore.getState>['resourceBridge'],
        );
        renderer.disposeBackupResource(backupId);
        renderer.disposeBackupResource(refBackupId);

        const committedBytes = Uint8Array.from(renderer.readLayerPixelsSrgb(gpuLayer)!.data);
        cmd.undo();
        const undoneBytes = Uint8Array.from(renderer.readLayerPixelsSrgb(gpuLayer)!.data);
        cmd.redo();
        const redoneBytes = Uint8Array.from(renderer.readLayerPixelsSrgb(gpuLayer)!.data);
        cmd.dispose();

        const parity = compareBytes(committedBytes, refBytes);
        // Layer texels the selection does not reach (value 0, or off the document) must be untouched.
        let changedOutsideSelection = 0;
        let changedInsideSelection = 0;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const i = (y * width + x) * 4;
            const changed = committedBytes[i] !== originalBytes[i]
              || committedBytes[i + 1] !== originalBytes[i + 1]
              || committedBytes[i + 2] !== originalBytes[i + 2]
              || committedBytes[i + 3] !== originalBytes[i + 3];
            if (!changed) continue;
            if (selection && selectionMod.selectionValueAt(selection, x + offset.x + 0.5, y + offset.y + 0.5) <= 0) {
              changedOutsideSelection += 1;
            } else {
              changedInsideSelection += 1;
            }
          }
        }
        renderer.disposeLayerResource(gpuLayer.id);
        renderer.disposeLayerResource(refLayer.id);

        return {
          previewEqualsCommitted: bytesEqual(previewBytes, committedBytes),
          undoEqualsOriginal: bytesEqual(undoneBytes, originalBytes),
          redoEqualsCommitted: bytesEqual(redoneBytes, committedBytes),
          changedFromOriginal: !bytesEqual(committedBytes, originalBytes),
          changedOutsideSelection,
          changedInsideSelection,
          ...parity,
        };
      };

      const soft = runBrushCase('soft', 35);
      const hard = runBrushCase('hard', 100);
      const clipped = {
        hardMarquee: runBrushCase('clip-hard', 35, { feather: 0 }),
        featheredMarquee: runBrushCase('clip-feather', 35, { feather: 14 }),
        hardBrushFeathered: runBrushCase('clip-hard-brush', 100, { feather: 14 }),
        offsetLayer: runBrushCase('clip-offset', 35, { feather: 14, offset: { x: 37, y: -22 } }),
        varyingFlow: runBrushCase('clip-pressure', 35, { feather: 14, pressure: true }),
      };

      // Check radial monotonicity and absence of banding on a large soft dab over a flat dark layer
      const rampLayer = layers.createRasterLayer({ id: 'ramp-layer', name: 'Ramp', width, height });
      const darkBase = new Uint8Array(width * height * 4);
      for (let i = 0; i < width * height; i += 1) {
        darkBase[i * 4] = 20;
        darkBase[i * 4 + 1] = 20;
        darkBase[i * 4 + 2] = 20;
        darkBase[i * 4 + 3] = 255;
      }
      renderer.uploadPixelsToLayer(rampLayer.id, width, height, darkBase);
      renderer.beginLazyLayerBackup(rampLayer.id, 'ramp-backup');
      const rampOpts = {
        size: 320,
        hardness: 35,
        opacity: 100,
        flow: 60,
        spacing: 25,
        kind: 'brush' as const,
        deferCpuRaster: true,
      };
      const cx = 320;
      const cy = 240;
      const rampStroke = brushMod.beginBrushStroke(width, height, { x: 0, y: 0 }, { x: cx + 0.5, y: cy + 0.5, pressure: 1 }, rampOpts, null, 0);
      const rampRect = brushMod.combinedPendingStrokeDirtyRect([rampStroke])!;
      const rampDabs = brushMod.consumePendingStrokeDabs([rampStroke]);
      renderer.applyGpuBrushDabsToDrawable(
        rampLayer.id, 'layer', 'ramp-backup', 'ramp-backup', width, height, rampRect, rampDabs, true, [1, 1, 1, 1], 1,
      );
      const rampRead = renderer.readLayerPixelsSrgb(rampLayer)!.data;
      let monotonicViolations = 0;
      let maxAdjacentStep = 0;
      let prevVal = rampRead[(cy * width + cx) * 4]!;
      for (let r = 1; r <= 170; r += 1) {
        const val = rampRead[(cy * width + (cx + r)) * 4]!;
        if (val > prevVal) monotonicViolations += 1;
        const step = Math.abs(prevVal - val);
        if (step > maxAdjacentStep) maxAdjacentStep = step;
        prevVal = val;
      }
      renderer.disposeBackupResource('ramp-backup');
      renderer.disposeLayerResource(rampLayer.id);

      // Check GPU Clone preview === commit and Undo/Redo round-trip
      const cloneLayer = layers.createRasterLayer({ id: 'clone-gpu', name: 'Clone', width, height });
      renderer.uploadPixelsToLayer(cloneLayer.id, width, height, base);
      const cloneOrig = Uint8Array.from(renderer.readLayerPixelsSrgb(cloneLayer)!.data);
      renderer.beginLazyLayerBackup(cloneLayer.id, 'clone-backup');
      const cloneOpts = {
        size: 200,
        hardness: 50,
        opacity: 90,
        flow: 65,
        spacing: 25,
        kind: 'brush' as const,
        deferCpuRaster: true,
      };
      const cloneStroke = brushMod.beginBrushStroke(width, height, { x: 0, y: 0 }, { x: 260, y: 240, pressure: 1 }, cloneOpts, null, 0);
      brushMod.extendBrushStroke(cloneStroke, { x: 420, y: 240, pressure: 1 }, cloneOpts, null);
      const cloneRect = brushMod.combinedPendingStrokeDirtyRect([cloneStroke])!;
      const cloneDabs = brushMod.consumePendingStrokeDabs([cloneStroke]);
      const cloneApplied = renderer.applyGpuCloneDabsToDrawable(
        cloneLayer.id,
        'clone-backup',
        'clone-backup',
        width,
        height,
        cloneRect,
        cloneDabs,
        true,
        0.9,
        false,
        { x: -120, y: -80 },
        { offset: { x: 0, y: 0 }, rotation: 0, size: { w: width, h: height } },
      );
      const clonePreview = Uint8Array.from(renderer.readLayerPixelsSrgb(cloneLayer)!.data);
      const cloneTightRects = brushMod.combinedStrokeTightTileRects([cloneStroke])!;
      const asyncCapture = renderer.beginCaptureDrawableTilePairAsync(
        cloneLayer.id,
        'layer',
        'clone-backup',
        cloneLayer.id,
        cloneTightRects,
        { preferHalfFloat: true },
      );
      if (!asyncCapture) throw new Error('Expected async PBO tile pair capture on WebGL2');
      // Disposing the backup immediately after starting async capture must remain safe.
      renderer.disposeBackupResource('clone-backup');
      while (!asyncCapture.pollReady()) {
        await new Promise((r) => setTimeout(r, 1));
      }
      const asyncPair = asyncCapture.finishSync();
      const cloneCommitted = Uint8Array.from(renderer.readLayerPixelsSrgb(cloneLayer)!.data);
      renderer.restoreDrawableTilesChecked(cloneLayer.id, 'layer', asyncPair.before, asyncPair.after);
      const cloneUndone = Uint8Array.from(renderer.readLayerPixelsSrgb(cloneLayer)!.data);
      renderer.restoreDrawableTilesChecked(cloneLayer.id, 'layer', asyncPair.after, asyncPair.before);
      const cloneRedone = Uint8Array.from(renderer.readLayerPixelsSrgb(cloneLayer)!.data);
      renderer.disposeLayerResource(cloneLayer.id);

      const glError = gl.getError();
      return {
        soft,
        hard,
        clipped,
        ramp: { monotonicViolations, maxAdjacentStep },
        clone: {
          applied: cloneApplied,
          halfFloatStorage: asyncPair.before[0]?.storage,
          changed: !bytesEqual(cloneCommitted, cloneOrig),
          previewEqualsCommitted: bytesEqual(clonePreview, cloneCommitted),
          undoEqualsOriginal: bytesEqual(cloneUndone, cloneOrig),
          redoEqualsCommitted: bytesEqual(cloneRedone, cloneCommitted),
        },
        glError,
      };
    } finally {
      renderer.dispose();
      canvas.remove();
    }
  });
}

const PAINT_MODES = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'color', 'luminosity'] as const;

/**
 * What strokes at 30, 60 and 100 % gave over alpha 255, 128, 13 and 0 before locked alpha had a rule of its own, on an
 * Apple GPU. That cuts a value off at the half float below when a layer stores it; the software renderer GitHub runs
 * takes the nearest. The two lie up to an eighth of a byte step apart, so a value beside the border of two bytes can
 * land one step away there, never two.
 */
const UNLOCKED_BANDS: Record<(typeof PAINT_MODES)[number] | 'clone', readonly string[]> = {
  'normal': ['887591ff 9a6d82a6 c0524256 c84a1e4c', 'a76572ff b45c5dcc c64d2d9e c84a1e99', 'c84a1eff c84a1eff c84a1eff c84a1eff'],
  'multiply': ['547091ff 7c6881a6 bc514256 c84a1e4c', '4e5871ff 8c535ccc c14b2c9e c84a1e99', '452110ff 993a18ff c4491dff c84a1eff'],
  'screen': ['8b86aaff 9c7c98a6 c0574c56 c84a1e4c', 'ac8aabff b7778bcc c6523c9e c84a1e99', 'cf8fabff cb737fff c84f33ff c84a1eff'],
  'overlay': ['6d759aff 896d8aa6 be524556 c84a1e4c', '7c6788ff 9e5d6fcc c34d329e c84a1e99', '8d4d69ff ae4c4fff c64a26ff c84a1eff'],
  'soft-light': ['657b9fff 85728da6 bd544756 c84a1e4c', '6f7392ff 986677cc c34e359e c84a1e99', '7b677fff a75a5eff c54c2aff c84a1eff'],
  'color': ['937792ff a16e82a6 c1534256 c84a1e4c', 'b86a73ff be605ecc c74d2d9e c84a1e99', 'de5526ff d45022ff c94b1eff c84a1eff'],
  'luminosity': ['5f89b4ff 817ea0a6 bd575056 c84a1e4c', '6490bdff 947c9acc c253419e c84a1e99', '6a99c8ff a27a94ff c5503aff c84a1eff'],
  'clone': ['797292ff 866983a6 a4484656 aa3c284c', '916074ff 9b5560cc a840339e aa3c2899', 'aa3c28ff aa3c28ff aa3c28ff aa3c28ff'],
};

/** The farthest any color or alpha of `bands` lies from the same one in `others`, in steps of one byte. */
function stepsApart(bands: readonly string[], others: readonly string[]): number {
  const bytes = (hex: readonly string[]) => hex.join('').match(/../g)!.map((byte) => parseInt(byte, 16));
  const other = bytes(others);
  return Math.max(...bytes(bands).map((value, at) => Math.abs(value - other[at]!)));
}

/**
 * One solid stroke over bands of a single colour at alpha 255, 128, 13 and 0, for every paint mode at
 * 30, 60 and 100 %, by dabs on the GPU, by uploaded coverage and by a fill; Clone from the layer's opaque lower half as well.
 * `bands` is each band's straight colour and alpha as hex. `storesNearest`: see `UNLOCKED_BANDS`.
 */
async function paintOverSeeThroughPixels(page: Page, modes: readonly (typeof PAINT_MODES)[number][]) {
  return page.evaluate(async (paintModes) => {
    const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
    const brushMod = await (0, eval)('import("/src/tools/paint/brush.ts")') as typeof import('@/tools/paint/brush');
    const colorMod = await (0, eval)('import("/src/lib/color/color.ts")') as typeof import('@/lib/color/color');
    const width = 64;
    const height = 64;
    const renderer = new engine.Compositor(document.body.appendChild(document.createElement('canvas')));
    if (!await renderer.loadGpuPaint()) throw new Error('GPU dab evaluator unavailable');
    const base = new Uint8Array(width * height * 4);
    for (let i = 0; i < base.length; i += 4) {
      const x = (i / 4) % width;
      base.set(i >= base.length / 2 ? [170, 60, 40, 255] : [90, 130, 170, [255, 128, 13, 0][x >> 4]!], i);
    }
    const paint = colorMod.rgbaToLinearTuple(colorMod.hexToRgba('#c84a1e'));
    const whole = { x: 0, y: 0, w: width, h: height };
    const solid = new Uint8Array(width * height * 4).fill(255);
    const dabOptions = { size: 900, hardness: 100, opacity: 100, flow: 100, spacing: 25, kind: 'brush' as const, deferCpuRaster: true };
    const every = { red: true, green: true, blue: true, alpha: false };
    const layer = layers.createRasterLayer({ id: 'edge', name: 'Edge', width, height });
    const placed = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: width, h: height } };
    const results: Record<string, { bands: string[] }> = {};
    // The green of 130 lies two thirds of the way from the half float 0x3324 to the next one.
    renderer.uploadPixelsToLayer('edge', width, height, base);
    const storesNearest = renderer.readLayerHalfPixels(layer)!.data[1] === 0x3325;
    const run = (name: string, target: Parameters<typeof renderer.setChannelTarget>[0], stroke: (dabs: ReturnType<typeof brushMod.consumePendingStrokeDabs>) => unknown) => {
      renderer.uploadPixelsToLayer('edge', width, height, base);
      if (!renderer.copyLayerTexture('edge', 'edge-backup')) throw new Error('backup failed');
      const begun = brushMod.beginBrushStroke(width, height, { x: 0, y: 0 }, { x: 32, y: 32, pressure: 1 }, dabOptions, null, 0);
      renderer.setChannelTarget(target);
      if (stroke(brushMod.consumePendingStrokeDabs([begun])) === false) throw new Error(`${name}: refused`);
      renderer.setChannelTarget(every);
      const pixels = renderer.readLayerPixelsSrgb(layer)!.data;
      renderer.disposeBackupResource('edge-backup');
      const at = (x: number) => [...pixels.slice((16 * width + x) * 4, (16 * width + x) * 4 + 4)].map((value) => value.toString(16).padStart(2, '0')).join('');
      results[name] = { bands: [8, 24, 40, 56].map(at) };
    };
    for (const [lock, target] of [['free', every], ['locked', { ...every, keepAlpha: true }], ['red only', { ...every, green: false, blue: false }]] as const) {
      for (const strength of [30, 60, 100]) {
        for (const mode of paintModes) {
          run(`${lock} ${mode} ${strength} dabs`, target, (dabs) => renderer.applyGpuBrushDabsToDrawable('edge', 'layer', 'edge-backup', 'edge-backup', width, height, whole, dabs, true, paint, strength / 100, false, mode));
          run(`${lock} ${mode} ${strength} coverage`, target, () => renderer.applyCoverageRegionToDrawable('edge', 'layer', 'edge-backup', width, height, whole, solid, paint, strength / 100, false, mode));
        }
        run(`${lock} fill ${strength}`, target, () => renderer.applySelectionCoverageToDrawable('edge', 'layer', 'edge-backup', width, height, whole, null, paint, false, strength / 100));
        run(`${lock} clone ${strength}`, target, (dabs) => renderer.applyGpuCloneDabsToDrawable('edge', 'edge-backup', 'edge-backup', width, height, whole, dabs, true, strength / 100, false, { x: 0, y: height / 2 }, placed));
      }
    }
    renderer.dispose();
    return { strokes: results, storesNearest };
  }, modes);
}

describe('GPU brush and clone commit parity', () => {
  it('matches reference stamping for one soft and one hard brush and commits exact preview pixels', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      try {
        await page.goto(url);
        const result = await qualifyBrushCommitParity(page);

        expect(result.glError).toBe(0);

        // Soft brush (coarse S=4 float16 coverage)
        expect(result.soft.changedFromOriginal).toBe(true);
        expect(result.soft.previewEqualsCommitted).toBe(true);
        expect(result.soft.undoEqualsOriginal).toBe(true);
        expect(result.soft.redoEqualsCommitted).toBe(true);
        expect(result.soft.maxAbsDiff).toBeLessThanOrEqual(2);
        expect(result.soft.rmsDiff).toBeLessThan(0.35);

        // Hard brush (S=1 sharp analytic coverage; R16F stores exact 0.5 flow vs 128/255 in 8-bit ref)
        expect(result.hard.changedFromOriginal).toBe(true);
        expect(result.hard.previewEqualsCommitted).toBe(true);
        expect(result.hard.undoEqualsOriginal).toBe(true);
        expect(result.hard.redoEqualsCommitted).toBe(true);
        expect(result.hard.maxAbsDiff).toBeLessThanOrEqual(1);
        expect(result.hard.rmsDiff).toBeLessThan(0.25);

        // Selection-clipped strokes stay on the GPU and equal the per-pixel CPU stamper,
        // hard and feathered, on an offset layer and through the sequential (varying flow) program.
        for (const [label, clip] of Object.entries(result.clipped)) {
          expect(clip.changedInsideSelection, label).toBeGreaterThan(1000);
          expect(clip.changedOutsideSelection, label).toBe(0);
          expect(clip.previewEqualsCommitted, label).toBe(true);
          expect(clip.undoEqualsOriginal, label).toBe(true);
          expect(clip.redoEqualsCommitted, label).toBe(true);
          expect(clip.maxAbsDiff, label).toBeLessThanOrEqual(2);
          expect(clip.rmsDiff, label).toBeLessThan(0.35);
        }

        // Monotonic smooth radial ramp without Mach banding
        expect(result.ramp.monotonicViolations).toBe(0);
        expect(result.ramp.maxAdjacentStep).toBeLessThanOrEqual(3);

        // GPU Clone Stamp preview === commit + async PBO half-float Undo/Redo
        expect(result.clone.applied).toBe(true);
        expect(result.clone.halfFloatStorage).toBe('rgba16f-half');
        expect(result.clone.changed).toBe(true);
        expect(result.clone.previewEqualsCommitted).toBe(true);
        expect(result.clone.undoEqualsOriginal).toBe(true);
        expect(result.clone.redoEqualsCommitted).toBe(true);
      } finally {
        await page.close();
      }
    } finally {
      await close();
    }
  }, 60_000);

  it('colors a half-clear pixel like an opaque one while alpha is locked, and changes no unlocked stroke', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      await page.goto(url);
      const { strokes, storesNearest } = await paintOverSeeThroughPixels(page, PAINT_MODES);
      expect(Object.keys(strokes)).toHaveLength(3 * 3 * (PAINT_MODES.length * 2 + 2));
      [30, 60, 100].forEach((strength, index) => {
        for (const stroke of [...PAINT_MODES.flatMap((mode) => [`${mode} ${strength} dabs`, `${mode} ${strength} coverage`]), `fill ${strength}`, `clone ${strength}`]) {
          const kind = stroke.split(' ')[0]!;
          const mode = kind === 'fill' ? 'normal' : kind;
          const before = UNLOCKED_BANDS[mode as keyof typeof UNLOCKED_BANDS][index]!;
          const free = strokes[`free ${stroke}`]!.bands;
          expect(stepsApart(free, before.split(' ')), `${stroke}: ${free.join(' ')}, recorded ${before}`).toBeLessThanOrEqual(storesNearest ? 1 : 0);
          // Only the recording is from another renderer. What this one drew itself has to agree to the byte everywhere.
          if (kind !== 'clone') expect(free, `${stroke} and the dabs`).toEqual(strokes[`free ${mode} ${strength} dabs`]!.bands);
          // A single channel keeps alpha too, without the lock: its red stays the weighed one.
          const red = free.map((band, at) => `${band.slice(0, 2)}82aa${['ff', '80', '0d', '00'][at]!}`);
          expect(strokes[`red only ${stroke}`]!.bands, `red only ${stroke}`).toEqual(red);
          const [opaque, half, faint, clear] = strokes[`locked ${stroke}`]!.bands;
          const color = free[0]!.slice(0, 6);
          expect([opaque, half, faint, clear!.slice(6)], `locked ${stroke}`).toEqual([`${color}ff`, `${color}80`, `${color}0d`, '00']);
        }
      });
    } finally {
      await close();
    }
  }, 60_000);
});
