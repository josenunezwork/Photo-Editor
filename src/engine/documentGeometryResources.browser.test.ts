import { startModuleBrowser } from '@/test/moduleBrowser';
import { type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * RF2 resource qualification. These cases deliberately run in Chromium so
 * capture, half-float conversion, staged texture allocation, readback, and
 * context recovery are exercised by a real WebGL2 implementation.
 */
describe('document geometry resources on real WebGL2', () => {
  let browser: Browser;
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  let origin = '';

  beforeAll(async () => {
    host = await startModuleBrowser();
    ({ browser, url: origin } = host);
  }, 60_000);

  afterAll(async () => {
    await host?.close();
  }, 60_000);

  async function withPage<T>(run: (page: Page) => Promise<T>): Promise<T> {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(origin);
      return await run(page);
    } finally {
      await context.close();
    }
  }

  it.each([undefined, 90])('turns the mask of a look alike on the CPU, on the GPU and in the preview (square output %s)', async outputSquarePixels => {
    await withPage(async page => {
      const worst = await page.evaluate(async square => {
        const [{ Compositor }, docs, layers, geometry, resources, tools] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
          (0, eval)('import("/src/lib/document/documentGeometry.ts")'),
          (0, eval)('import("/src/engine/documentGeometryResources.ts")'),
          (0, eval)('import("/src/tools/cropGeometry.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('@/lib/document/documentGeometry'), typeof import('./documentGeometryResources'), typeof import('@/tools/cropGeometry')];
        const canvas = document.createElement('canvas');
        const renderer = new Compositor(canvas), width = 90, height = 70, maxBytes = 16 * 1024 * 1024;
        const look = { ...layers.createAdjustmentLayer({ id: 'look', name: 'Look', width, height, effects: [] }), hasMask: true };
        const model = docs.createDocument({ id: 'turn', name: 'Turn', width, height, layers: [look] });
        renderer.uploadPixelsToLayer('look', width, height, new Uint8Array(width * height * 4));
        renderer.resources.uploadMaskData('look', width, height, Float32Array.from({ length: width * height }, (_, i) => (i % width < 40 ? 1 : 0.2) * (Math.floor(i / width) < 50 ? 1 : 0.5)));
        // The frame reaches past the turned photo, so some of it was never in the mask.
        const crop = { kind: 'crop' as const, x: 0, y: 5, width: 60, height: 60, angle: 0.3, ...(square ? { outputSquarePixels: square } : {}) };
        const planned = geometry.planDocumentGeometry(model, crop);
        if (planned.kind !== 'planned') throw new Error('Turned crop was refused');
        const work = resources.planDocumentGeometryResources(planned);
        await renderer.prepareAgentDocumentGeometryResources();
        const preview = renderer.captureEffectiveMaskSample(tools.documentForCropRotation(model, crop.angle).layers[0]!, 4096)!;
        const inverted = { ...model, layers: [{ ...look, maskProperties: { inverted: true } }] };
        const invertedBefore = renderer.captureEffectiveMaskSample(tools.documentForCropRotation(inverted, crop.angle).layers[0]!, 4096)!;
        const cpu = resources.transformDocumentGeometryResourceBundle(work, renderer.captureAgentDocumentGeometryResources(work.beforePlan, maxBytes), maxBytes).entries[0]!.mask!;
        (await renderer.prepareBoundedDocumentGeometry()).transformSync(work);
        const gpu = renderer.captureAgentDocumentGeometryResources(work.afterPlan, maxBytes).entries[0]!.mask!;
        const invertedPlan = geometry.planDocumentGeometry(inverted, crop);
        if (invertedPlan.kind !== 'planned') throw new Error('Turned crop was refused');
        const invertedKept = renderer.captureEffectiveMaskSample(invertedPlan.after.layers[0]!, 4096)!;
        let paths = 0, shown = 0, empty = 0;
        for (let y = 0; y < cpu.height; y++) for (let x = 0; x < cpu.width; x++) {
          const at = (y * cpu.width + x) * 4;
          paths = Math.max(paths, Math.abs(cpu.data[at]! - gpu.data[at]!));
          if (cpu.data[at] === 0) empty += 1;
          if (square) continue;
          const onPreview = ((crop.y + cpu.height - 1 - y) * width + crop.x + x) * 4;
          shown = Math.max(shown, Math.abs(cpu.data[at]! - preview.data[onPreview]!), Math.abs(invertedKept.data[((cpu.height - 1 - y) * cpu.width + x) * 4]! - invertedBefore.data[onPreview]!));
        }
        renderer.dispose();
        return { paths, shown, empty };
      }, outputSquarePixels);
      expect(worst.paths).toBeLessThanOrEqual(1);
      expect(worst.shown).toBeLessThanOrEqual(2);
      expect(worst.empty).toBeGreaterThan(0);
    });
  }, 60_000);

  it.each([
    ['a plain crop', {}], ['a turned crop', { angle: 0.3 }], ['a resized crop', { outputSquarePixels: 40 }], ['a turned, resized crop', { angle: 0.3, outputSquarePixels: 40 }],
  ])('leaves a moved mask where it showed after %s, on the CPU and on the GPU', async (_, extra) => {
    await withPage(async page => {
      const worst = await page.evaluate(async more => {
        const [{ Compositor }, docs, layers, geometry, resources, tools] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
          (0, eval)('import("/src/lib/document/documentGeometry.ts")'),
          (0, eval)('import("/src/engine/documentGeometryResources.ts")'),
          (0, eval)('import("/src/tools/cropGeometry.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('@/lib/document/documentGeometry'), typeof import('./documentGeometryResources'), typeof import('@/tools/cropGeometry')];
        const width = 90, height = 70, maxBytes = 16 * 1024 * 1024;
        const crop = { kind: 'crop' as const, x: 14, y: 9, width: 40, height: 40, ...more };
        const look = { ...layers.createAdjustmentLayer({ id: 'look', name: 'Look', width, height, effects: [] }), hasMask: true };
        // A smooth mask: reading it between pixels twice, in the preview and for a resized crop, changes it by less than a level or two.
        const mask = Float32Array.from({ length: width * height }, (_, i) => (0.3 + 0.7 * (i % width) / width) * (1 - 0.5 * Math.floor(i / width) / height));
        const moves = {
          look: { offset: { x: 12, y: -7 } }, 'mask apart from its look': { maskProperties: { offset: { x: 12, y: -7 } } }, 'look without its mask': { offset: { x: 12, y: -7 }, maskProperties: { offset: { x: -12, y: 7 } } },
          'between pixels, inverted': { maskProperties: { inverted: true, offset: { x: -20.5, y: 11.25 } } }, turned: { rotation: 0.2, offset: { x: 3, y: 2 } },
        };
        const found: Record<string, { cpu: number; gpu: number }> = {};
        for (const [name, move] of Object.entries(moves)) {
          const renderer = new Compositor(document.createElement('canvas'));
          const before = docs.createDocument({ id: 'moved', name: 'Moved', width, height, layers: [{ ...look, ...move }] });
          renderer.uploadPixelsToLayer('look', width, height, new Uint8Array(width * height * 4));
          renderer.resources.uploadMaskData('look', width, height, mask);
          const planned = geometry.planDocumentGeometry(before, crop);
          if (planned.kind !== 'planned') throw new Error('The crop was refused');
          const work = resources.planDocumentGeometryResources(planned), scale = planned.outputSize.w / crop.width;
          await renderer.prepareAgentDocumentGeometryResources();
          const shown = renderer.captureEffectiveMaskSample(tools.documentForCropRotation(before, crop.angle ?? 0).layers[0]!, 4096)!;
          const original = renderer.captureAgentDocumentGeometryResources(work.beforePlan, maxBytes);
          const differs = () => {
            const kept = renderer.captureEffectiveMaskSample(planned.after.layers[0]!, 4096)!;
            let most = 0;
            for (let y = 0; y < kept.height; y++) for (let x = 0; x < kept.width; x++) {
              // Where the moved mask ends there is a hard edge; a pixel beside it is compared with the nearest of its neighbours.
              const column = crop.x + Math.floor((x + 0.5) / scale), row = crop.y + Math.floor((y + 0.5) / scale), value = kept.data[(y * kept.width + x) * 4]!;
              let low = 255, high = 0;
              for (let v = row - 1; v <= row + 1; v++) for (let u = column - 1; u <= column + 1; u++) { const near = shown.data[(v * width + u) * 4]!; low = Math.min(low, near); high = Math.max(high, near); }
              most = Math.max(most, low - value, value - high);
            }
            return most;
          };
          renderer.restoreAgentDocumentGeometryResourcesChecked(work.afterPlan, resources.transformDocumentGeometryResourceBundle(work, original, maxBytes), maxBytes);
          const cpu = differs();
          renderer.restoreAgentDocumentGeometryResourcesChecked(work.beforePlan, original, maxBytes);
          (await renderer.prepareBoundedDocumentGeometry()).transformSync(work);
          found[name] = { cpu, gpu: differs() };
          renderer.dispose();
        }
        return found;
      }, extra as { angle?: number; outputSquarePixels?: number });
      for (const [name, { cpu, gpu }] of Object.entries(worst)) {
        expect(cpu, name).toBeLessThanOrEqual(1);
        expect(gpu, name).toBeLessThanOrEqual(1);
      }
    });
  }, 60_000);

  it.each([
    ['a smaller canvas', { width: 50, height: 40, anchor: 'center' as const }], ['a canvas cut at the left and top', { width: 60, height: 50, anchor: 'bottom-right' as const }],
    ['a narrower, taller canvas', { width: 50, height: 95, anchor: 'top' as const }], ['a larger canvas', { width: 121, height: 95, anchor: 'center' as const }],
  ])('leaves a moved mask where it showed after %s, and Undo restores its bytes', async (_, size) => {
    await withPage(async page => {
      const found = await page.evaluate(async ({ width: toWidth, height: toHeight, anchor }) => {
        const [{ Compositor }, docs, layers, geometry, resources] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
          (0, eval)('import("/src/lib/document/documentGeometry.ts")'),
          (0, eval)('import("/src/engine/documentGeometryResources.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('@/lib/document/documentGeometry'), typeof import('./documentGeometryResources')];
        const width = 90, height = 70, maxBytes = 16 * 1024 * 1024;
        const [fx, fy] = { center: [0.5, 0.5], 'bottom-right': [1, 1], top: [0.5, 0] }[anchor as 'center' | 'bottom-right' | 'top'] as [number, number];
        const dx = Math.round((toWidth - width) * fx), dy = Math.round((toHeight - height) * fy);
        const mask = Float32Array.from({ length: width * height }, (_, i) => (0.3 + 0.7 * (i % width) / width) * (1 - 0.5 * Math.floor(i / width) / height));
        const look = { ...layers.createAdjustmentLayer({ id: 'moved', name: 'Look', width, height, effects: [] }), hasMask: true };
        const group = layers.createGroupLayer({ id: 'moved', name: 'Group', width, height, hasMask: true });
        const apart = { maskProperties: { offset: { x: 12, y: -7 } } };
        const cases = { look: { ...look, ...apart }, group: { ...group, ...apart }, inverted: { ...look, maskProperties: { inverted: true, offset: { x: -20, y: 11 } } }, 'with its look': { ...look, offset: { x: -12, y: 7 } } };
        const out: Record<string, { cpu: number; gpu: number; compared: number; undo: number }> = {};
        for (const [name, layer] of Object.entries(cases)) {
          const renderer = new Compositor(document.createElement('canvas'));
          const before = docs.createDocument({ id: 'moved', name: 'Moved', width, height, layers: [layer] });
          renderer.uploadPixelsToLayer('moved', width, height, new Uint8Array(width * height * 4));
          renderer.resources.uploadMaskData('moved', width, height, mask);
          const planned = geometry.planDocumentGeometry(before, { kind: 'resize-canvas', width: toWidth, height: toHeight, anchor });
          if (planned.kind !== 'planned') throw new Error('The resize was refused');
          const work = resources.planDocumentGeometryResources(planned);
          await renderer.prepareAgentDocumentGeometryResources();
          const shown = renderer.captureEffectiveMaskSample(layer, 4096)!;
          const original = renderer.captureAgentDocumentGeometryResources(work.beforePlan, maxBytes);
          let compared = 0;
          const differs = () => {
            const kept = renderer.captureEffectiveMaskSample(planned.after.layers[0]!, 4096)!;
            let most = 0; compared = 0;
            for (let y = 0; y < kept.height; y++) for (let x = 0; x < kept.width; x++) {
              const u = x - dx, v = y - dy;
              if (u < 0 || v < 0 || u >= width || v >= height) continue;
              compared += 1;
              most = Math.max(most, Math.abs(kept.data[(y * kept.width + x) * 4]! - shown.data[(v * width + u) * 4]!));
            }
            return most;
          };
          renderer.restoreAgentDocumentGeometryResourcesChecked(work.afterPlan, resources.transformDocumentGeometryResourceBundle(work, original, maxBytes), maxBytes);
          const cpu = differs();
          renderer.restoreAgentDocumentGeometryResourcesChecked(work.beforePlan, original, maxBytes);
          // The editor's own sequence: capture, transform, and on Undo restore the captured checkpoint.
          const bounded = await renderer.prepareBoundedDocumentGeometry(), step = async () => {};
          const checkpoint = await bounded.capture(work.beforePlan, step);
          bounded.transformSync(work);
          const gpu = differs();
          await bounded.restoreAsync(checkpoint);
          const undone = renderer.captureAgentDocumentGeometryResources(work.beforePlan, maxBytes).entries[0]!.mask!.data, bytes = original.entries[0]!.mask!.data;
          let undo = Math.abs(undone.length - bytes.length);
          for (let i = 0; i < bytes.length; i++) if (undone[i] !== bytes[i]) undo += 1;
          out[name] = { cpu, gpu, compared, undo };
          renderer.dispose();
        }
        return out;
      }, size);
      for (const [name, { cpu, gpu, compared, undo }] of Object.entries(found)) {
        expect(cpu, name).toBeLessThanOrEqual(1);
        expect(gpu, name).toBeLessThanOrEqual(1);
        expect(compared, name).toBeGreaterThan(1500);
        expect(undo, name).toBe(0);
      }
    });
  }, 60_000);

  it.each([false, true])('captures, transforms, checks, recaptures, and restores D4 resources (%s)', async (fallback) => {
    await withPage(async (page) => {
      const result = await page.evaluate(async ({ fallback: forceFallback }) => {
        const [{ Compositor }, docs, layers, geometry, resources] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
          (0, eval)('import("/src/lib/document/documentGeometry.ts")'),
          (0, eval)('import("/src/engine/documentGeometryResources.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('@/lib/document/documentGeometry'), typeof import('./documentGeometryResources')];
        type RawSnapshot = import('./gl/rawTextureSnapshot').RawTextureSnapshot;
        type Bundle = import('./agentDocumentGeometryResources').AgentDocumentGeometryResourceBundle;
        type Operation = import('@/lib/document/documentGeometry').DocumentGeometryOperation;
        const maxBytes = 16 * 1024 * 1024;
        const operations: Operation[] = [
          { kind: 'flip-horizontal' },
          { kind: 'flip-vertical' },
          { kind: 'rotate-90-cw' },
          { kind: 'rotate-90-ccw' },
        ];
        const equalData = (left: RawSnapshot, right: RawSnapshot, label: string) => {
          if (left.width !== right.width || left.height !== right.height || left.storage !== right.storage || left.role !== right.role || left.origin !== right.origin) throw new Error(label + ': metadata mismatch');
          if (left.data.length !== right.data.length) throw new Error(label + ': data length mismatch');
          for (let index = 0; index < left.data.length; index += 1) if (left.data[index] !== right.data[index]) throw new Error(label + ': byte ' + index + ' differs');
        };
        const equalBundle = (left: Bundle, right: Bundle, label: string) => {
          if (left.byteLength !== right.byteLength || left.entries.length !== right.entries.length) throw new Error(label + ': bundle shape mismatch');
          left.entries.forEach((entry, index) => {
            const other = right.entries[index];
            if (!other || entry.layerId !== other.layerId) throw new Error(label + ': entry mismatch');
            if (entry.source && other.source) equalData(entry.source, other.source, label + ':' + entry.layerId + ':source');
            else if (entry.source || other.source) throw new Error(label + ': source presence mismatch');
            if (entry.mask && other.mask) equalData(entry.mask, other.mask, label + ':' + entry.layerId + ':mask');
            else if (entry.mask || other.mask) throw new Error(label + ': mask presence mismatch');
          });
        };
        const rawIndex = (width: number, x: number, yRaw: number, channel: number) => (yRaw * width + x) * 4 + channel;
        const independentD4 = (source: RawSnapshot, operation: Operation, width: number, height: number): RawSnapshot => {
          const data = source.storage === 'rgba16f-float32' ? new Float32Array(width * height * 4) : new Uint8Array(width * height * 4);
          const target = { ...source, width, height, data } as RawSnapshot;
          for (let yRaw = 0; yRaw < height; yRaw += 1) for (let x = 0; x < width; x += 1) {
            const sourceX = operation.kind === 'flip-horizontal' ? source.width - 1 - x
              : operation.kind === 'flip-vertical' ? x
                : operation.kind === 'rotate-90-cw' ? source.width - 1 - yRaw : yRaw;
            const sourceY = operation.kind === 'flip-horizontal' ? yRaw
              : operation.kind === 'flip-vertical' ? source.height - 1 - yRaw
                : operation.kind === 'rotate-90-cw' ? x : source.height - 1 - x;
            for (let channel = 0; channel < 4; channel += 1) target.data[rawIndex(width, x, yRaw, channel)] = source.data[rawIndex(source.width, sourceX, sourceY, channel)] ?? 0;
          }
          return target;
        };
        const run = async (operation: Operation) => {
          const canvas = document.createElement('canvas');
          canvas.width = 8; canvas.height = 8; document.body.appendChild(canvas);
          const probe = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: true });
          if (!probe) throw new Error('WebGL2 unavailable');
          const originalGetExtension = probe.getExtension.bind(probe);
          if (forceFallback) probe.getExtension = name => name === 'EXT_color_buffer_float' ? null : originalGetExtension(name);
          const renderer = new Compositor(canvas);
          const layer = layers.createRasterLayer({ id: 'd4-source', name: 'D4 source', width: 3, height: 2, hasMask: true });
          const model = docs.createDocument({ id: 'd4-document', name: 'D4 document', width: 3, height: 2, layers: [layer] });
          const pixels = Uint8Array.from({ length: 3 * 2 * 4 }, (_, index) => index % 4 === 3 ? 255 : (index * 37 + 19) % 251);
          renderer.uploadPixelsToLayer(layer.id, 3, 2, pixels);
          renderer.resources.uploadMaskData(layer.id, 3, 2, Float32Array.from([0.02, 0.31, 0.57, 0.73, 0.91, 0.14]));
          const planned = geometry.planDocumentGeometry(model, operation);
          if (planned.kind !== 'planned') throw new Error('D4 plan was refused: ' + planned.kind);
          const work = resources.planDocumentGeometryResources(planned);
          await renderer.prepareAgentDocumentGeometryResources();
          const before = renderer.captureAgentDocumentGeometryResources(work.beforePlan, maxBytes);
          const candidate = resources.transformDocumentGeometryResourceBundle(work, before, maxBytes);
          const outputWidth = work.afterPlan[0]?.width ?? 0, outputHeight = work.afterPlan[0]?.height ?? 0;
          for (const [index, entry] of before.entries.entries()) {
            const transformed = candidate.entries[index]!;
            if (entry.source) equalData(transformed.source!, independentD4(entry.source, operation, outputWidth, outputHeight), operation.kind + ':source oracle');
            if (entry.mask) equalData(transformed.mask!, independentD4(entry.mask, operation, outputWidth, outputHeight), operation.kind + ':mask oracle');
          }
          renderer.restoreAgentDocumentGeometryResourcesChecked(work.afterPlan, candidate, maxBytes);
          const after = renderer.captureAgentDocumentGeometryResources(work.afterPlan, maxBytes);
          equalBundle(candidate, after, operation.kind + ':checked recapture');
          renderer.restoreAgentDocumentGeometryResourcesChecked(work.beforePlan, before, maxBytes);
          const restored = renderer.captureAgentDocumentGeometryResources(work.beforePlan, maxBytes);
          equalBundle(before, restored, operation.kind + ':restore-before');
          const storage = before.entries[0]?.source?.storage;
          renderer.dispose(); canvas.remove();
          return { operation: operation.kind, storage, candidateBytes: candidate.byteLength, width: outputWidth, height: outputHeight };
        };
        return Promise.all(operations.map(run));
      }, { fallback });
      expect(result).toHaveLength(4);
      expect(result.every(entry => entry.storage === (fallback ? 'rgba8' : 'rgba16f-float32'))).toBe(true);
      expect(result.filter(entry => entry.width === 2 && entry.height === 3)).toHaveLength(2);
    });
  });

  it.each([false, true])('uses lower-left aware independent oracles for resize and crop document-grid masks (%s)', async (fallback) => {
    await withPage(async (page) => {
      const result = await page.evaluate(async ({ fallback: forceFallback }) => {
        const [{ Compositor }, docs, layers, geometry, resources] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
          (0, eval)('import("/src/lib/document/documentGeometry.ts")'),
          (0, eval)('import("/src/engine/documentGeometryResources.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('@/lib/document/documentGeometry'), typeof import('./documentGeometryResources')];
        type RawSnapshot = import('./gl/rawTextureSnapshot').RawTextureSnapshot;
        type Operation = import('@/lib/document/documentGeometry').DocumentGeometryOperation;
        const maxBytes = 16 * 1024 * 1024;
        const equal = (a: RawSnapshot, b: RawSnapshot, label: string) => {
          if (a.width !== b.width || a.height !== b.height || a.storage !== b.storage || a.data.length !== b.data.length) throw new Error(label + ': metadata mismatch');
          for (let i = 0; i < a.data.length; i += 1) if (a.data[i] !== b.data[i]) throw new Error(label + ': byte ' + i + ' differs');
        };
        const expectedTranslate = (source: RawSnapshot, operation: Operation, width: number, height: number): RawSnapshot => {
          const data = source.storage === 'rgba16f-float32' ? new Float32Array(width * height * 4) : new Uint8Array(width * height * 4);
          const target = { ...source, width, height, data } as RawSnapshot;
          let dx = 0;
          let dy = 0;
          if (operation.kind === 'resize-canvas') {
            dx = Math.round((operation.width - source.width) * (operation.anchor === 'bottom-right' ? 1 : 0));
            dy = Math.round((operation.height - source.height) * (operation.anchor === 'bottom-right' ? 1 : 0));
          } else if (operation.kind === 'crop') {
            dx = -operation.x;
            dy = -operation.y;
          } else {
            throw new Error('Translation oracle received a non-translation operation.');
          }
          for (let yTop = 0; yTop < height; yTop += 1) for (let x = 0; x < width; x += 1) {
            const sourceX = x - dx, sourceYTop = yTop - dy;
            if (sourceX < 0 || sourceX >= source.width || sourceYTop < 0 || sourceYTop >= source.height) continue;
            const sourceYRaw = source.height - 1 - sourceYTop;
            const targetYRaw = height - 1 - yTop;
            for (let channel = 0; channel < 4; channel += 1) data[(targetYRaw * width + x) * 4 + channel] = source.data[(sourceYRaw * source.width + sourceX) * 4 + channel] ?? 0;
          }
          return target;
        };
        const run = async (operation: Operation) => {
          const canvas = document.createElement('canvas'); canvas.width = 8; canvas.height = 8; document.body.appendChild(canvas);
          const probe = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: true });
          if (!probe) throw new Error('WebGL2 unavailable');
          const originalGetExtension = probe.getExtension.bind(probe);
          if (forceFallback) probe.getExtension = name => name === 'EXT_color_buffer_float' ? null : originalGetExtension(name);
          const renderer = new Compositor(canvas);
          const group = layers.createGroupLayer({ id: 'grid-mask', name: 'Grid mask', width: 3, height: 2, hasMask: true });
          const model = docs.createDocument({ id: 'grid-document', name: 'Grid document', width: 3, height: 2, layers: [group] });
          renderer.resources.createLayerTexture(group.id, 3, 2);
          renderer.resources.uploadMaskData(group.id, 3, 2, Float32Array.from([0.03, 0.22, 0.41, 0.63, 0.82, 0.97]));
          const planned = geometry.planDocumentGeometry(model, operation);
          if (planned.kind !== 'planned') throw new Error('grid plan was refused: ' + planned.kind);
          const work = resources.planDocumentGeometryResources(planned);
          await renderer.prepareAgentDocumentGeometryResources();
          const before = renderer.captureAgentDocumentGeometryResources(work.beforePlan, maxBytes);
          const candidate = resources.transformDocumentGeometryResourceBundle(work, before, maxBytes);
          const target = work.afterPlan[0]!;
          const expectedSource = expectedTranslate(before.entries[0]!.source!, operation, target.width, target.height);
          const expectedMask = expectedTranslate(before.entries[0]!.mask!, operation, target.width, target.height);
          equal(candidate.entries[0]!.source!, expectedSource, operation.kind + ':dummy carrier oracle');
          equal(candidate.entries[0]!.mask!, expectedMask, operation.kind + ':mask oracle');
          renderer.restoreAgentDocumentGeometryResourcesChecked(work.afterPlan, candidate, maxBytes);
          const after = renderer.captureAgentDocumentGeometryResources(work.afterPlan, maxBytes);
          equal(after.entries[0]!.mask!, candidate.entries[0]!.mask!, operation.kind + ':checked recapture');
          renderer.restoreAgentDocumentGeometryResourcesChecked(work.beforePlan, before, maxBytes);
          const restored = renderer.captureAgentDocumentGeometryResources(work.beforePlan, maxBytes);
          equal(restored.entries[0]!.mask!, before.entries[0]!.mask!, operation.kind + ':restore-before');
          renderer.dispose(); canvas.remove();
          return { kind: operation.kind, width: target.width, height: target.height, storage: before.entries[0]!.source!.storage };
        };
        return Promise.all([
          run({ kind: 'resize-canvas', width: 5, height: 4, anchor: 'bottom-right' }),
          run({ kind: 'crop', x: 1, y: 0, width: 2, height: 2 }),
        ]);
      }, { fallback });
      expect(result.map(entry => [entry.kind, entry.width, entry.height])).toEqual([['resize-canvas', 5, 4], ['crop', 2, 2]]);
      expect(result.every(entry => entry.storage === (fallback ? 'rgba8' : 'rgba16f-float32'))).toBe(true);
    });
  });

  it.each([false, true])('scales color and mask with independent nearest/bilinear oracles, including a float16 tie (%s)', async (fallback) => {
    await withPage(async (page) => {
      const result = await page.evaluate(async ({ fallback: forceFallback }) => {
        const [{ Compositor }, docs, layers, geometry, resources, manager] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
          (0, eval)('import("/src/lib/document/documentGeometry.ts")'),
          (0, eval)('import("/src/engine/documentGeometryResources.ts")'),
          (0, eval)('import("/src/engine/ResourceManager.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('@/lib/document/documentGeometry'), typeof import('./documentGeometryResources'), typeof import('./ResourceManager')];
        type RawSnapshot = import('./gl/rawTextureSnapshot').RawTextureSnapshot;
        type Operation = import('@/lib/document/documentGeometry').DocumentGeometryOperation;
        const maxBytes = 16 * 1024 * 1024;
        const clamp = (value: number, max: number) => Math.max(0, Math.min(max - 1, value));
        const sample = (source: RawSnapshot, x: number, yTop: number, channel: number) => source.data[((source.height - 1 - yTop) * source.width + x) * 4 + channel] ?? 0;
        const independentScale = (source: RawSnapshot, width: number, height: number, sampling: 'nearest' | 'bilinear'): RawSnapshot => {
          const data = source.storage === 'rgba16f-float32' ? new Float32Array(width * height * 4) : new Uint8Array(width * height * 4);
          const target = { ...source, width, height, data } as RawSnapshot;
          for (let yTop = 0; yTop < height; yTop += 1) for (let x = 0; x < width; x += 1) {
            const sourceX = (x + 0.5) * source.width / width - 0.5;
            const sourceY = (yTop + 0.5) * source.height / height - 0.5;
            const output = (height - 1 - yTop) * width * 4 + x * 4;
            if (sampling === 'nearest') {
              const nx = Math.round(Math.max(0, Math.min(source.width - 1, sourceX)));
              const ny = Math.round(Math.max(0, Math.min(source.height - 1, sourceY)));
              for (let channel = 0; channel < 4; channel += 1) data[output + channel] = sample(source, nx, ny, channel);
              continue;
            }
            const sx = clamp(sourceX, source.width), sy = clamp(sourceY, source.height);
            const left = Math.floor(sx), top = Math.floor(sy), right = Math.min(source.width - 1, left + 1), bottom = Math.min(source.height - 1, top + 1);
            const tx = sx - left, ty = sy - top;
            for (let channel = 0; channel < 4; channel += 1) {
              const topValue = sample(source, left, top, channel) * (1 - tx) + sample(source, right, top, channel) * tx;
              const bottomValue = sample(source, left, bottom, channel) * (1 - tx) + sample(source, right, bottom, channel) * tx;
              const value = topValue * (1 - ty) + bottomValue * ty;
              data[output + channel] = source.storage === 'rgba16f-float32' ? value : Math.max(0, Math.min(255, Math.round(value)));
            }
          }
          return target;
        };
        const run = async (sampling: 'nearest' | 'bilinear') => {
          const canvas = document.createElement('canvas'); canvas.width = 8; canvas.height = 8; document.body.appendChild(canvas);
          const probe = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: true });
          if (!probe) throw new Error('WebGL2 unavailable');
          const originalGetExtension = probe.getExtension.bind(probe);
          if (forceFallback) probe.getExtension = name => name === 'EXT_color_buffer_float' ? null : originalGetExtension(name);
          const renderer = new Compositor(canvas);
          const layer = layers.createRasterLayer({ id: 'scale-source-' + sampling, name: 'Scale source', width: 2, height: 2, hasMask: true });
          const model = docs.createDocument({ id: 'scale-document-' + sampling, name: 'Scale document', width: 2, height: 2, layers: [layer] });
          if (forceFallback) renderer.uploadPixelsToLayer(layer.id, 2, 2, Uint8Array.from([21, 37, 53, 255, 89, 103, 127, 255, 151, 167, 181, 255, 219, 233, 247, 255]));
          else {
            renderer.createLayerTexture(layer);
            const texture = renderer.resources.getTexture(layer.id)!;
            const tie = 2 ** -11;
            texture.uploadPixels(manager.float32ToHalf(Float32Array.from([0.5, 0.2, 0.8, 1, 0.5 + tie, 0.4, 0.6, 1, 0.5, 0.7, 0.3, 1, 0.5 + tie, 0.9, 0.1, 1])), probe.RGBA, probe.HALF_FLOAT);
          }
          renderer.resources.uploadMaskData(layer.id, 2, 2, Float32Array.from([0.11, 0.37, 0.63, 0.89]));
          const operation: Operation = { kind: 'scale-image', width: 4, height: 4, sampling };
          const planned = geometry.planDocumentGeometry(model, operation);
          if (planned.kind !== 'planned') throw new Error('scale plan was refused: ' + planned.kind);
          const work = resources.planDocumentGeometryResources(planned);
          await renderer.prepareAgentDocumentGeometryResources();
          const before = renderer.captureAgentDocumentGeometryResources(work.beforePlan, maxBytes);
          const candidate = resources.transformDocumentGeometryResourceBundle(work, before, maxBytes);
          const expectedSource = independentScale(before.entries[0]!.source!, 4, 4, sampling);
          const expectedMask = independentScale(before.entries[0]!.mask!, 4, 4, sampling);
          const tolerance = forceFallback ? 0 : 0.0006;
          candidate.entries[0]!.source!.data.forEach((value, index) => {
            const expected = expectedSource.data[index] ?? 0;
            if (Math.abs(value - expected) > tolerance) throw new Error(sampling + ': float scale oracle differs at ' + index + ': ' + value + ' != ' + expected);
          });
          for (let index = 0; index < candidate.entries[0]!.mask!.data.length; index += 1) {
            if (candidate.entries[0]!.mask!.data[index] !== expectedMask.data[index]) throw new Error(sampling + ': RGBA8 mask oracle differs at ' + index);
          }
          if (!forceFallback) {
            const centerRed = candidate.entries[0]!.source!.data[(2 * 4 + 1) * 4]!;
            if (sampling === 'bilinear' && Math.abs(centerRed - 0.5) > 0.00001) throw new Error('float16 round-to-even tie did not retain 0.5: ' + centerRed);
          }
          renderer.restoreAgentDocumentGeometryResourcesChecked(work.afterPlan, candidate, maxBytes);
          const after = renderer.captureAgentDocumentGeometryResources(work.afterPlan, maxBytes);
          after.entries[0]!.source!.data.forEach((value, index) => { if (value !== candidate.entries[0]!.source!.data[index]) throw new Error(sampling + ': checked float recapture differs at ' + index); });
          renderer.restoreAgentDocumentGeometryResourcesChecked(work.beforePlan, before, maxBytes);
          const restored = renderer.captureAgentDocumentGeometryResources(work.beforePlan, maxBytes);
          restored.entries[0]!.source!.data.forEach((value, index) => { if (value !== before.entries[0]!.source!.data[index]) throw new Error(sampling + ': restore-before differs at ' + index); });
          renderer.dispose(); canvas.remove();
          return { sampling, storage: before.entries[0]!.source!.storage, bytes: candidate.byteLength };
        };
        return Promise.all([run('nearest'), run('bilinear')]);
      }, { fallback });
      expect(result).toHaveLength(2);
      expect(result.every(entry => entry.storage === (fallback ? 'rgba8' : 'rgba16f-float32'))).toBe(true);
    });
  });

  it('leaves live color and mask bytes unchanged when staged allocation fails', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        const [{ Compositor }, docs, layers, geometry, resources] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
          (0, eval)('import("/src/lib/document/documentGeometry.ts")'),
          (0, eval)('import("/src/engine/documentGeometryResources.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('@/lib/document/documentGeometry'), typeof import('./documentGeometryResources')];
        const canvas = document.createElement('canvas'); canvas.width = 8; canvas.height = 8; document.body.appendChild(canvas);
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: true });
        if (!gl) throw new Error('WebGL2 unavailable');
        const renderer = new Compositor(canvas);
        const layer = layers.createRasterLayer({ id: 'fault-source', name: 'Fault source', width: 3, height: 2, hasMask: true });
        const model = docs.createDocument({ id: 'fault-document', name: 'Fault document', width: 3, height: 2, layers: [layer] });
        renderer.uploadPixelsToLayer(layer.id, 3, 2, Uint8Array.from({ length: 24 }, (_, index) => (index * 43 + 7) % 256));
        renderer.resources.uploadMaskData(layer.id, 3, 2, Float32Array.from([0.09, 0.28, 0.47, 0.66, 0.85, 0.13]));
        const planned = geometry.planDocumentGeometry(model, { kind: 'rotate-90-cw' });
        if (planned.kind !== 'planned') throw new Error('fault plan was refused');
        const work = resources.planDocumentGeometryResources(planned);
        await renderer.prepareAgentDocumentGeometryResources();
        const before = renderer.captureAgentDocumentGeometryResources(work.beforePlan, 16 * 1024 * 1024);
        const candidate = resources.transformDocumentGeometryResourceBundle(work, before, 16 * 1024 * 1024);
        const original = gl.texImage2D.bind(gl);
        let injected = true;
        Object.defineProperty(gl, 'texImage2D', { configurable: true, writable: true, value: (...args: Parameters<WebGL2RenderingContext['texImage2D']>) => {
          if (injected) { injected = false; throw new Error('injected staged allocation failure'); }
          return original(...args);
        } });
        let message = '';
        try { renderer.restoreAgentDocumentGeometryResourcesChecked(work.afterPlan, candidate, 16 * 1024 * 1024); } catch (error) { message = error instanceof Error ? error.message : String(error); }
        Object.defineProperty(gl, 'texImage2D', { configurable: true, writable: true, value: original });
        if (!message.includes('injected staged allocation failure')) throw new Error('fault injection did not reach staged restore: ' + message);
        const afterFault = renderer.captureAgentDocumentGeometryResources(work.beforePlan, 16 * 1024 * 1024);
        if (afterFault.byteLength !== before.byteLength) throw new Error('fault changed live bundle byte length');
        afterFault.entries.forEach((entry, index) => {
          const prior = before.entries[index]!;
          if (entry.source && prior.source) entry.source.data.forEach((value, dataIndex) => { if (value !== prior.source!.data[dataIndex]) throw new Error('fault changed live source byte ' + dataIndex); });
          if (entry.mask && prior.mask) entry.mask.data.forEach((value, dataIndex) => { if (value !== prior.mask!.data[dataIndex]) throw new Error('fault changed live mask byte ' + dataIndex); });
        });
        renderer.dispose(); canvas.remove();
        return { message, unchanged: true };
      });
      expect(result.unchanged).toBe(true);
      expect(result.message).toBe('injected staged allocation failure');
    });
  });

  it('replays a geometry checkpoint through a fresh manager after context restoration when the browser exposes loss control', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        const [{ Compositor }, docs, layers, geometry, resources] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
          (0, eval)('import("/src/lib/document/documentGeometry.ts")'),
          (0, eval)('import("/src/engine/documentGeometryResources.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('@/lib/document/documentGeometry'), typeof import('./documentGeometryResources')];
        const canvas = document.createElement('canvas'); canvas.width = 8; canvas.height = 8; document.body.appendChild(canvas);
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: true });
        if (!gl) throw new Error('WebGL2 unavailable');
        const loss = gl.getExtension('WEBGL_lose_context') as WEBGL_lose_context | null;
        if (!loss) { canvas.remove(); return { supported: false }; }
        const renderer = new Compositor(canvas);
        const layer = layers.createRasterLayer({ id: 'checkpoint-source', name: 'Checkpoint source', width: 3, height: 2, hasMask: true });
        const model = docs.createDocument({ id: 'checkpoint-document', name: 'Checkpoint document', width: 3, height: 2, layers: [layer] });
        renderer.uploadPixelsToLayer(layer.id, 3, 2, Uint8Array.from({ length: 24 }, (_, index) => (index * 29 + 11) % 256));
        renderer.resources.uploadMaskData(layer.id, 3, 2, Float32Array.from([0.07, 0.24, 0.42, 0.61, 0.79, 0.96]));
        const planned = geometry.planDocumentGeometry(model, { kind: 'flip-horizontal' });
        if (planned.kind !== 'planned') throw new Error('checkpoint plan was refused');
        const work = resources.planDocumentGeometryResources(planned);
        await renderer.prepareAgentDocumentGeometryResources();
        const before = renderer.captureAgentDocumentGeometryResources(work.beforePlan, 16 * 1024 * 1024);
        const checkpoint = renderer.captureResourceSnapshot(16 * 1024 * 1024);
        const lostEvent = new Promise<void>((resolve) => canvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); resolve(); }, { once: true }));
        const restoredEvent = new Promise<void>((resolve) => canvas.addEventListener('webglcontextrestored', () => resolve(), { once: true }));
        loss.loseContext();
        await lostEvent;
        loss.restoreContext();
        const restored = await Promise.race([
          restoredEvent.then(() => true),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2_000)),
        ]);
        if (!restored) {
          renderer.dispose(); canvas.remove();
          return { supported: false, reason: 'Chromium did not deliver webglcontextrestored within the bounded probe.' };
        }
        const fresh = new Compositor(canvas);
        fresh.restoreResourceSnapshot(checkpoint, 16 * 1024 * 1024);
        await fresh.prepareAgentDocumentGeometryResources();
        const replay = fresh.captureAgentDocumentGeometryResources(work.beforePlan, 16 * 1024 * 1024);
        if (replay.byteLength !== before.byteLength) throw new Error('fresh checkpoint byte length differs');
        replay.entries.forEach((entry, index) => {
          const prior = before.entries[index]!;
          if (entry.source && prior.source) entry.source.data.forEach((value, dataIndex) => { if (value !== prior.source!.data[dataIndex]) throw new Error('fresh checkpoint source differs at ' + dataIndex); });
          if (entry.mask && prior.mask) entry.mask.data.forEach((value, dataIndex) => { if (value !== prior.mask!.data[dataIndex]) throw new Error('fresh checkpoint mask differs at ' + dataIndex); });
        });
        fresh.dispose(); renderer.dispose(); canvas.remove();
        return { supported: true, replayBytes: replay.byteLength };
      });
      if (!result.supported) return;
      expect(result.replayBytes).toBeGreaterThan(0);
    });
  });
});
