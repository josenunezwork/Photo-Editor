import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

let host: Awaited<ReturnType<typeof startModuleBrowser>>;
let browser: Browser;

beforeAll(async () => {
  host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  browser = host.browser;
}, 60_000);

afterAll(async () => {
  await host?.close();
}, 60_000);

describe('upstream effect caching and fast histogram readback', () => {
  it('never recomputes unchanged upstream nodes or upstream adjustment layers on downstream edits', async () => {
    const page = await browser.newPage();
    try {
      await page.goto(host.url);
      const report = await page.evaluate(async () => {
        const [{ Compositor }, registry, layerMod, docMod] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")') as Promise<typeof import('@/engine/Compositor')>,
          (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('./registry')>,
          (0, eval)('import("/src/model/Layer.ts")') as Promise<typeof import('@/model/Layer')>,
          (0, eval)('import("/src/model/Document.ts")') as Promise<typeof import('@/model/Document')>,
        ]);

        const width = 128;
        const height = 96;
        const makeSceneCanvas = (seedOffset: number) => {
          const c = document.createElement('canvas');
          c.width = width;
          c.height = height;
          const ctx = c.getContext('2d')!;
          const img = ctx.createImageData(width, height);
          for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width; x += 1) {
              const idx = (y * width + x) * 4;
              img.data[idx] = Math.min(255, Math.max(0, Math.round(((x / width) * 200) + seedOffset)));
              img.data[idx + 1] = Math.min(255, Math.max(0, Math.round((y / height) * 220)));
              img.data[idx + 2] = (x ^ y) & 32 ? 210 : 40;
              img.data[idx + 3] = 255;
            }
          }
          ctx.putImageData(img, 0, 0);
          return c;
        };

        // 1. Multi-node stack on one raster layer: [Curves, Clarity, Gaussian Blur]
        const canvasA = document.createElement('canvas');
        canvasA.width = width;
        canvasA.height = height;
        const compA = new Compositor(canvasA);
        const canvasRef = document.createElement('canvas');
        canvasRef.width = width;
        canvasRef.height = height;
        const compRef = new Compositor(canvasRef);

        try {
          const opsA = (compA as unknown as {
            ops: {
              applyCurves: (...args: unknown[]) => unknown;
              applyClarity: (...args: unknown[]) => unknown;
            };
          }).ops;
          let curvesRuns = 0;
          let clarityRuns = 0;
          const origCurves = opsA.applyCurves.bind(opsA);
          const origClarity = opsA.applyClarity.bind(opsA);
          opsA.applyCurves = (...args: unknown[]) => {
            curvesRuns += 1;
            return origCurves(...args);
          };
          opsA.applyClarity = (...args: unknown[]) => {
            clarityRuns += 1;
            return origClarity(...args);
          };

          const baseRaster = layerMod.createRasterLayer({ id: 'photo', name: 'Photo', width, height });
          const scene1 = makeSceneCanvas(0);
          compA.uploadImageToLayer(baseRaster.id, scene1);
          compRef.uploadImageToLayer(baseRaster.id, scene1);

          const curvesNode = registry.createAdjustmentNode('curves');
          const defaultCurves = curvesNode.params.curves as import('@/model/AdjustmentNode').CurveMap;
          curvesNode.params = {
            curves: {
              ...defaultCurves,
              value: [
                { x: 0, y: 0 },
                { x: 0.35, y: 0.2 },
                { x: 0.7, y: 0.85 },
                { x: 1, y: 1 },
              ],
            },
          };
          const clarityNode = registry.createAdjustmentNode('clarity');
          clarityNode.params = { amount: 0.55, radius: 12 };

          // Render upstream [Curves, Clarity] first, then append Gaussian Blur and edit it across 3 values.
          let rev = 1;
          const docTwoNodes = docMod.createDocument({
            id: 'doc-single-layer',
            name: 'Single Layer',
            width,
            height,
            layers: [{ ...baseRaster, effects: [curvesNode, clarityNode] }],
          });
          compA.readCompositePixelsSrgb({ ...docTwoNodes, revision: rev++ });
          const upstreamAfterInitial = { curvesRuns, clarityRuns };

          let singleLayerMaxDiff = 0;
          for (const sigma of [10, 22, 38]) {
            const blurNode = {
              ...registry.createAdjustmentNode('gaussian-blur'),
              id: 'blur-top',
              params: { stdDevX: sigma, stdDevY: sigma },
            };
            const nextDoc = {
              ...docTwoNodes,
              revision: rev++,
              layers: [{ ...baseRaster, effects: [curvesNode, clarityNode, blurNode] }],
            };
            const cachedOut = compA.readCompositePixelsSrgb(nextDoc);
            compRef.invalidate();
            (compRef as unknown as { ops: { invalidateAll: () => void } }).ops.invalidateAll();
            const freshOut = compRef.readCompositePixelsSrgb(nextDoc);
            for (let i = 0; i < cachedOut.data.length; i += 1) {
              singleLayerMaxDiff = Math.max(singleLayerMaxDiff, Math.abs(cachedOut.data[i]! - freshOut.data[i]!));
            }
          }
          const upstreamRunsDuringAppendAndEdits =
            (curvesRuns - upstreamAfterInitial.curvesRuns) + (clarityRuns - upstreamAfterInitial.clarityRuns);

          // Also verify cold 3-node render followed by downstream edits runs 0 upstream ops on edits 2..N.
          compA.invalidate();
          (compA as unknown as { ops: { invalidateAll: () => void } }).ops.invalidateAll();
          curvesRuns = 0;
          clarityRuns = 0;
          for (const sigma of [14, 28, 44]) {
            const blurNode = {
              ...registry.createAdjustmentNode('gaussian-blur'),
              id: 'blur-cold',
              params: { stdDevX: sigma, stdDevY: sigma },
            };
            compA.readCompositePixelsSrgb({
              ...docTwoNodes,
              revision: rev++,
              layers: [{ ...baseRaster, effects: [curvesNode, clarityNode, blurNode] }],
            });
          }
          const coldThreeNodeTotalUpstreamRuns = curvesRuns + clarityRuns; // should be 2 (1 curves + 1 clarity on first frame only)

          // 2. Multi-layer stack: [Photo, Adjustment Layer 1 (Clarity), Adjustment Layer 2 (Gaussian Blur)]
          curvesRuns = 0;
          clarityRuns = 0;
          const adjClarity = layerMod.createAdjustmentLayer({
            id: 'adj-clarity',
            name: 'Clarity',
            width,
            height,
            effects: [clarityNode],
          });
          const baseMultiDoc = docMod.createDocument({
            id: 'doc-multi-layer',
            name: 'Multi Layer',
            width,
            height,
            layers: [baseRaster, adjClarity],
          });
          compA.readCompositePixelsSrgb({ ...baseMultiDoc, revision: rev++ });
          const clarityBeforeAppendLayer = clarityRuns;

          let multiLayerMaxDiff = 0;
          for (const sigma of [12, 26, 42]) {
            const blurNode = {
              ...registry.createAdjustmentNode('gaussian-blur'),
              id: 'adj-blur-node',
              params: { stdDevX: sigma, stdDevY: sigma },
            };
            const adjBlur = layerMod.createAdjustmentLayer({
              id: 'adj-blur',
              name: 'Blur',
              width,
              height,
              effects: [blurNode],
            });
            const nextDoc = {
              ...baseMultiDoc,
              revision: rev++,
              layers: [baseRaster, adjClarity, adjBlur],
            };
            const cachedOut = compA.readCompositePixelsSrgb(nextDoc);
            compRef.invalidate();
            (compRef as unknown as { ops: { invalidateAll: () => void } }).ops.invalidateAll();
            const freshOut = compRef.readCompositePixelsSrgb(nextDoc);
            for (let i = 0; i < cachedOut.data.length; i += 1) {
              multiLayerMaxDiff = Math.max(multiLayerMaxDiff, Math.abs(cachedOut.data[i]! - freshOut.data[i]!));
            }
          }
          const clarityRunsDuringAdj2Edits = clarityRuns - clarityBeforeAppendLayer;

          // Mutating the base photo must invalidate upstream caches and match fresh output.
          const scene2 = makeSceneCanvas(45);
          compA.uploadImageToLayer(baseRaster.id, scene2);
          compRef.uploadImageToLayer(baseRaster.id, scene2);
          const finalBlurNode = {
            ...registry.createAdjustmentNode('gaussian-blur'),
            id: 'adj-blur-node',
            params: { stdDevX: 26, stdDevY: 26 },
          };
          const finalAdjBlur = layerMod.createAdjustmentLayer({
            id: 'adj-blur',
            name: 'Blur',
            width,
            height,
            effects: [finalBlurNode],
          });
          const mutatedDoc = {
            ...baseMultiDoc,
            revision: rev++,
            layers: [baseRaster, adjClarity, finalAdjBlur],
          };
          const mutatedCached = compA.readCompositePixelsSrgb(mutatedDoc);
          compRef.invalidate();
          (compRef as unknown as { ops: { invalidateAll: () => void } }).ops.invalidateAll();
          const mutatedFresh = compRef.readCompositePixelsSrgb(mutatedDoc);
          let mutatedMaxDiff = 0;
          for (let i = 0; i < mutatedCached.data.length; i += 1) {
            mutatedMaxDiff = Math.max(mutatedMaxDiff, Math.abs(mutatedCached.data[i]! - mutatedFresh.data[i]!));
          }

          return {
            upstreamAfterInitial,
            upstreamRunsDuringAppendAndEdits,
            coldThreeNodeTotalUpstreamRuns,
            singleLayerMaxDiff,
            clarityRunsDuringAdj2Edits,
            multiLayerMaxDiff,
            mutatedMaxDiff,
            clarityRecomputedOnBaseMutation: clarityRuns > clarityBeforeAppendLayer,
          };
        } finally {
          compA.dispose();
          compRef.dispose();
        }
      });

      expect(report.upstreamAfterInitial).toEqual({ curvesRuns: 1, clarityRuns: 1 });
      expect(report.upstreamRunsDuringAppendAndEdits).toBe(0);
      expect(report.coldThreeNodeTotalUpstreamRuns).toBe(2);
      expect(report.singleLayerMaxDiff).toBe(0);
      expect(report.clarityRunsDuringAdj2Edits).toBe(0);
      expect(report.multiLayerMaxDiff).toBe(0);
      expect(report.clarityRecomputedOnBaseMutation).toBe(true);
      expect(report.mutatedMaxDiff).toBe(0);
    } finally {
      await page.close();
    }
  }, 60_000);

  it('evaluates uncached captureLayerHistogram at sample resolution without polluting layerCache', async () => {
    const page = await browser.newPage();
    try {
      await page.goto(host.url);
      const report = await page.evaluate(async () => {
        const [{ Compositor }, registry, layerMod] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")') as Promise<typeof import('@/engine/Compositor')>,
          (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('./registry')>,
          (0, eval)('import("/src/model/Layer.ts")') as Promise<typeof import('@/model/Layer')>,
        ]);

        const width = 2400;
        const height = 1600;
        const hostCanvas = document.createElement('canvas');
        hostCanvas.width = 320;
        hostCanvas.height = 240;
        const compositor = new Compositor(hostCanvas);
        try {
          const srcCanvas = document.createElement('canvas');
          srcCanvas.width = width;
          srcCanvas.height = height;
          const ctx = srcCanvas.getContext('2d')!;
          const grad = ctx.createLinearGradient(0, 0, width, height);
          grad.addColorStop(0, '#122038');
          grad.addColorStop(0.5, '#7a9e64');
          grad.addColorStop(1, '#f0d8a8');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, width, height);

          const base = layerMod.createRasterLayer({ id: 'big-photo', name: 'Big Photo', width, height });
          compositor.uploadImageToLayer(base.id, srcCanvas);

          const clarity = registry.createAdjustmentNode('clarity');
          clarity.params = { amount: 0.7, radius: 18 };
          const blur = registry.createAdjustmentNode('gaussian-blur');
          blur.params = { stdDevX: 60, stdDevY: 60 };
          const effected = { ...base, effects: [clarity, blur] };

          // Warm programs once on a tiny dummy call so we measure execution, not cold shader link.
          compositor.captureLayerHistogram(effected, 256, 64);
          const ops = (compositor as unknown as {
            ops: { invalidateAll: () => void; layerCacheRetainedBytes: () => number };
          }).ops;
          ops.invalidateAll();

          const t0 = performance.now();
          const hist = compositor.captureLayerHistogram(effected, 256, 192);
          const elapsedMs = performance.now() - t0;
          const retainedAfterHistogram = ops.layerCacheRetainedBytes();

          // The same capture at full size, timed on the same machine: the sample-size run must be far cheaper.
          // A ratio holds on a slow CI runner where a fixed millisecond limit does not.
          ops.invalidateAll();
          const t1 = performance.now();
          compositor.captureLayerHistogram(effected, 256, Math.max(width, height));
          const fullElapsedMs = performance.now() - t1;

          return {
            elapsedMs,
            fullElapsedMs,
            retainedAfterHistogram,
            sampleCount: hist?.sampleCount ?? 0,
            maxBin: hist?.max ?? 0,
          };
        } finally {
          compositor.dispose();
        }
      });

      expect(report.sampleCount).toBe(192 * 128);
      expect(report.maxBin).toBeGreaterThan(0);
      expect(report.retainedAfterHistogram).toBe(0);
      expect(report.elapsedMs).toBeLessThan(report.fullElapsedMs / 3);
    } finally {
      await page.close();
    }
  }, 60_000);
});
