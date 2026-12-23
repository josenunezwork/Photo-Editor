import { startModuleBrowser } from '@/test/moduleBrowser';
import { afterAll, describe, expect, it } from 'vitest';

/** Detached native proof/rebuild qualification; mounted Library Keep remains a separate gate. */
let sharedBrowser = null as Promise<Awaited<ReturnType<typeof startModuleBrowser>>> | null;
/** One browser and module server for the file; each test gets its own context, so its own page and GL state. */
async function openModulePage() {
  sharedBrowser ??= startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  const { browser, url } = await sharedBrowser;
  const context = await browser.newContext();
  return { browser: context, url, close: () => context.close() };
}
afterAll(async () => { const started = sharedBrowser; sharedBrowser = null; if (started) await (await started).close(); });

describe('detached series native parity', () => {
  it.each([false, true])('refuses to call an uncorrected warm source neutral and corrects only the reviewed rectangle (RGBA8=%s)', async fallback => {
    const { browser, url, close } = await openModulePage();
    try {
      const page = await browser.newPage(); await page.goto(url);
      const result = await page.evaluate(async fallback => {
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const native = await (0, eval)('import("/src/ui/canvas/creativePartner/series/seriesNativeHost.ts")') as typeof import('./seriesNativeHost');
        const measurements = await (0, eval)('import("/src/lib/automation/agent/project/projectSeriesMeasurements.ts")') as typeof import('@/lib/automation/agent/project/projectSeriesMeasurements');
        const decision = await (0, eval)('import("/src/lib/automation/agent/project/projectSeriesDecision.ts")') as typeof import('@/lib/automation/agent/project/projectSeriesDecision');
        if (fallback) {
          const original = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof original>) {
            const context = Reflect.apply(original, this, args);
            if (args[0] === 'webgl2' && context) { const gl = context as WebGL2RenderingContext; const extension = gl.getExtension.bind(gl); gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name); }
            return context;
          } as typeof original;
        }
        const width = 64, height = 32;
        const source = docs.createDocument({ id: 'neutral-source', name: 'Warm photo', width, height,
          layers: [layers.createRasterLayer({ id: 'base', name: 'Photo', width, height })], activeLayerId: 'base' });
        // The reviewed left rectangle carries an actual warm cast the kept treatment cannot remove;
        // the right half is a strongly coloured field, so a whole-image statistic could never
        // stand in for the rectangle the person actually declared neutral.
        const pixels = new Uint8Array(width * height * 4);
        for (let index = 0; index < width * height; index += 1) {
          const warm = index % width < 32;
          pixels[index * 4] = warm ? 218 : 120; pixels[index * 4 + 1] = warm ? 204 : 196;
          pixels[index * 4 + 2] = warm ? 190 : 168; pixels[index * 4 + 3] = 255;
        }
        const project: import('@/lib/library/types').LibraryProject = { id: 'project-1', name: 'Photos', createdAt: 1, updatedAt: 2,
          documents: [{ id: 'target-1', title: 'Photo', width, height, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 'library/source' }, addedAt: 1, revisionAtAdd: 3 }] };
        const head = { documentRefId: 'target-1', headTileDocumentId: 'library/source', headRevisionAtAdd: 3, versionCount: 0 };
        const host = native.createSeriesNativeHostV1({ readProject: async () => project, readIncarnation: async () => 'generation',
          readHeader: async () => ({ fidelity: 'editable', document: source, resourceIds: ['pixels'], layerSourceResourceIds: new Map([['base', 'pixels']]), layerMaskResourceIds: new Map() }),
          readResource: async () => ({ width, height, data: new Uint8Array(pixels) }) });
        const signal = () => new AbortController().signal;
        const request = { mode: 'initial' as const, projectId: project.id, projectIncarnation: 'generation', head,
          assignmentId: 'assignment-1', draftId: 'neutral-draft', intentRevision: 1, values: [{ kind: 'temperature' as const, temperaturePermille: -100, tintPermille: 0 }], anchor: null };
        const rebuild = (draft: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentDraftV1,
          evidence: import('@/lib/automation/agent/creativePartner/assignmentTypes').SeriesPreparedEvidenceV1) =>
          host.publication.rebuild({ mode: 'exact-rebuild', projectId: project.id, projectIncarnation: 'generation', head, draft, evidence }, signal());
        try {
          const inspected = await host.preparation.inspectSource(request, signal(), true);
          if (inspected.code !== 'inspected' || !inspected.preview) throw new Error('Full source unavailable');
          const patch = { x: 0, y: 0, width: 32, height: 32 };
          const assessment = host.preparation.assessNeutral(inspected.preview.token, patch);
          const outside = host.preparation.assessNeutral(inspected.preview.token, { x: 32, y: 0, width: 32, height: 32 });
          const bitmap = await createImageBitmap(await (await fetch(inspected.preview.previewUrl)).blob());
          const dimensions = [bitmap.width, bitmap.height]; bitmap.close();
          host.preparation.releaseSource(inspected.preview.token);
          // Uncorrected control through the identical native path: the kept treatment alone.
          const plain = await host.preparation.prepare({ ...request, draftId: 'match-kept-draft', colorIntent: { kind: 'match-kept' } }, signal());
          if (plain.code !== 'prepared') throw new Error(`Match-kept draft refused: ${plain.reason}`);
          const plainRebuilt = await rebuild(plain.draft, plain.evidence);
          if (plainRebuilt.code !== 'prepared') throw new Error(`Match-kept rebuild refused: ${plainRebuilt.reason}`);
          const uncorrected = await host.publication.withSnapshot(plainRebuilt.token, signal(), async snapshot => measurements.measureProjectSeriesNeutralV1({ width, height, pixels: snapshot.composite!.data }, patch));
          host.evidence.release(plainRebuilt.token); host.evidence.release(plain.token);
          const neutral = await host.preparation.prepare({ ...request, colorIntent: { kind: 'neutral-patch', sourceHead: { ...head }, sourceDigest: inspected.sourceDigest, rect: patch } }, signal());
          if (neutral.code !== 'prepared') throw new Error(`Neutral draft refused: ${neutral.reason}`);
          const rebuilt = await rebuild(neutral.draft, neutral.evidence);
          if (rebuilt.code !== 'prepared') throw new Error(`Neutral rebuild refused: ${rebuilt.reason}`);
          const measured = await host.publication.withSnapshot(rebuilt.token, signal(), async snapshot => ({
            reviewed: measurements.measureProjectSeriesNeutralV1({ width, height, pixels: snapshot.composite!.data }, patch),
            untouched: measurements.measureProjectSeriesNeutralV1({ width, height, pixels: snapshot.composite!.data }, { x: 32, y: 0, width: 32, height: 32 }) }));
          host.evidence.release(rebuilt.token);
          const mood = await host.preparation.prepare({ ...request, draftId: 'mood-draft', colorIntent: { kind: 'preserve-mood' } }, signal());
          if (mood.code !== 'prepared') throw new Error(`Preserve mood refused: ${mood.reason}`);
          return { dimensions, assessment, outside, uncorrected, measured: measured?.reviewed ?? null, untouched: measured?.untouched ?? null,
            uncorrectedQualifies: decision.projectSeriesNeutralCandidateQualifiesV1(uncorrected ?? null, uncorrected ?? null),
            correctedQualifies: decision.projectSeriesNeutralCandidateQualifiesV1(uncorrected ?? null, measured?.reviewed ?? null),
            keptTemperature: plain.draft.graph.operations.find(operation => operation.kind === 'temperature'),
            temperature: neutral.draft.graph.operations.find(operation => operation.kind === 'temperature'),
            moodOperations: mood.draft.graph.operations, moodUnchanged: mood.unchanged };
        } finally { host.dispose(); }
      }, fallback);
      expect(result.dimensions).toEqual([64, 32]); expect(result.assessment?.reliableSamples).toBe(1024);
      // The reviewed area is measurably not neutral before any treatment, and the surrounding
      // field is a different measurement entirely.
      expect(result.assessment!.meanChroma).toBeGreaterThan(3);
      expect(result.outside!.meanChroma).toBeGreaterThan(result.assessment!.meanChroma);
      // Without the neutral intent the same native path leaves the reviewed area off-neutral.
      expect(result.uncorrected?.valid).toBe(1024);
      expect(result.uncorrected!.meanChroma).toBeGreaterThan(3);
      expect(result.uncorrectedQualifies).toBe(false);
      expect(result.keptTemperature?.temperaturePermille).toBe(-100);
      // Only the reviewed neutral intent corrects it, and the correction is an actual cooler value.
      expect(result.correctedQualifies).toBe(true);
      expect(result.measured?.meanChroma).toBeLessThanOrEqual(3);
      expect(result.measured!.meanChroma).toBeLessThan(result.uncorrected!.meanChroma);
      expect(result.temperature?.temperaturePermille).toBeLessThan(-100);
      // The correction is a whole-photo treatment, not a rectangle-local repaint.
      expect(result.untouched!.meanChroma).toBeGreaterThan(3);
      expect(result.moodOperations).toEqual([]); expect(result.moodUnchanged).toBe(true);
    } finally { await close(); }
  }, 60000);

  it.each([false, true])('preserves S0/S2/S3 source resources and rebuilds exact native evidence (RGBA8=%s)', async forceRgba8 => {
    const { browser, url, close } = await openModulePage();
    try {
      const page = await browser.newPage(); await page.goto(url);
      const results = await page.evaluate(async fallback => {
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const native = await (0, eval)('import("/src/ui/canvas/creativePartner/series/seriesNativeHost.ts")') as typeof import('./seriesNativeHost');
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const digest = await (0, eval)('import("/src/lib/automation/core/digest.ts")') as typeof import('@/lib/automation/core/digest');
        const originalGetContext = HTMLCanvasElement.prototype.getContext;
        if (fallback) {
          HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof originalGetContext>) {
            const context = Reflect.apply(originalGetContext, this, args);
            if (args[0] === 'webgl2' && context) {
              const gl = context as WebGL2RenderingContext; const getExtension = gl.getExtension.bind(gl);
              gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : getExtension(name);
            }
            return context;
          } as typeof originalGetContext;
        }
        const rows = [];
        try {
          for (const tier of ['S0', 'S2', 'S3'] as const) {
            const width = 64; const height = 32;
            const base = layers.createRasterLayer({ id: 'base', name: 'Base', width, height });
            if (tier === 'S2') base.effects.push({ id: 'existing-exposure', type: 'exposure', enabled: true, params: { exposure: -0.25 } });
            const source = docs.createDocument({ id: `source-${tier}`, name: 'Source', width, height, layers: [base], activeLayerId: base.id });
            if (tier === 'S3') source.layers.push({ ...layers.createRasterLayer({ id: 'upper', name: 'Upper', width, height }), opacity: 0.4, hasMask: true, maskEnabled: true });
            const originalModel = JSON.stringify(source);
            const pixels = Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3 ? 255 : 60 + (Math.floor(index / 4) + index % 4 * 13) % 80);
            const upper = Uint8Array.from(pixels, (value, index) => index % 4 === 3 ? 160 : value + 8);
            const mask = Uint8Array.from({ length: pixels.length }, (_, index) => {
              if (index % 4 === 3) return 255;
              const pixel = Math.floor(index / 4);
              return Math.floor(pixel / width) < height / 2 ? (pixel % 2 ? 64 : 192) : (pixel % 2 ? 224 : 32);
            });
            const resources = new Map([['base-resource', pixels], ['upper-resource', upper], ['mask-resource', mask]]);
            const project: import('@/lib/library/types').LibraryProject = { id: 'project-1', name: 'Photos', createdAt: 1, updatedAt: 2,
              documents: [{ id: 'target-1', title: 'Photo', width, height, layerCount: source.layers.length, thumbnail: null,
                source: { kind: 'snapshot', tileDocumentId: 'library/source' }, addedAt: 1, revisionAtAdd: 3 }] };
            const head = { documentRefId: 'target-1', headTileDocumentId: 'library/source', headRevisionAtAdd: 3, versionCount: 0 };
            const host = native.createSeriesNativeHostV1({ readProject: async () => project, readIncarnation: async () => 'generation',
              readHeader: async () => ({ fidelity: 'editable', document: source, resourceIds: [...resources.keys()],
                layerSourceResourceIds: new Map(source.layers.map(layer => [layer.id, `${layer.id}-resource`])), layerMaskResourceIds: new Map(tier === 'S3' ? [['upper', 'mask-resource']] : []) }),
              readResource: async (_tile, resourceId) => { const data = resources.get(resourceId); return data ? { width, height, data: new Uint8Array(data) } : null; } });
            const request = { mode: 'initial' as const, projectId: project.id, projectIncarnation: 'generation', head,
              assignmentId: 'assignment-1', draftId: `draft-${tier}`, intentRevision: 1, values: [{ kind: 'exposure' as const, exposureMilliEv: 250 }, { kind: 'temperature' as const, temperaturePermille: 40, tintPermille: 0 }], anchor: null };
            try {
              const prepared = await host.preparation.prepare(request, new AbortController().signal);
              if (prepared.code !== 'prepared') throw new Error(`${tier} Prepare: ${prepared.reason}`);
              let saves = 0;
              const unavailable = await host.publication.withSnapshot(prepared.token, new AbortController().signal, async () => { saves++; return true; });
              const rebuilt = await host.publication.rebuild({ mode: 'exact-rebuild', projectId: project.id, projectIncarnation: 'generation', head,
                draft: prepared.draft, evidence: prepared.evidence }, new AbortController().signal);
              if (rebuilt.code !== 'prepared') throw new Error(`${tier} Rebuild: ${rebuilt.reason}`);
              const oracle = await host.publication.withSnapshot(rebuilt.token, new AbortController().signal, async snapshot => {
                saves++;
                const renderer = new engine.Compositor(document.createElement('canvas'));
                try {
                  for (const layer of snapshot.document.layers) {
                    const resource = snapshot.readLayerPixels(layer);
                    if (resource) {
                      renderer.uploadPixelsToLayer(layer.id, width, height, resource.data);
                      if (!renderer.captureLayerResourceWitness(layer.id, width, height)) throw new Error('Oracle source upload failed');
                    }
                    const storedMask = snapshot.readMaskPixels?.(layer);
                    if (storedMask) renderer.resources.uploadMaskDataTopDown(layer.id, width, height, Float32Array.from({ length: width * height }, (_, index) => storedMask.data[index * 4]! / 255));
                  }
                  const raw = renderer.captureCreativeNativeSnapshot(snapshot.document);
                  if (!raw) throw new Error('Oracle native frame unavailable');
                  const outputDigest = await digest.sha256Bytes(new Uint8Array(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength).slice());
                  const output = renderer.readCompositePixelsSrgb(snapshot.document);
                  return { outputDigest, storage: raw.storage, compositeMatches: output.data.every((value, index) => value === snapshot.composite!.data[index]),
                    basePixelsMatch: snapshot.readLayerPixels(snapshot.document.layers[0]!)!.data.every((value, index) => value === pixels[index]),
                    nativeLayerCount: snapshot.document.layers.length, originalLayerCount: source.layers.length };
                } finally { renderer.dispose(); }
              });
              const repeated = await host.publication.withSnapshot(rebuilt.token, new AbortController().signal, async () => { saves++; return true; });
              rows.push({ tier, sourceUnchanged: JSON.stringify(source) === originalModel, unavailable, repeated, saves,
                evidenceMatches: JSON.stringify(prepared.evidence) === JSON.stringify(rebuilt.evidence), expectedDigest: rebuilt.evidence.outputDigest, oracle });
            } finally { host.dispose(); }
          }
        } finally { HTMLCanvasElement.prototype.getContext = originalGetContext; }
        return rows;
      }, forceRgba8);
      expect(results).toHaveLength(3);
      for (const result of results) {
        expect(result.sourceUnchanged).toBe(true); expect(result.evidenceMatches).toBe(true);
        expect(result.unavailable).toBeNull(); expect(result.repeated).toBeNull(); expect(result.saves).toBe(1);
        expect(result.oracle?.outputDigest).toBe(result.expectedDigest);
        expect(result.oracle?.compositeMatches).toBe(true); expect(result.oracle?.basePixelsMatch).toBe(true);
        expect(result.oracle?.storage).toBe(forceRgba8 ? 'rgba8' : 'rgba16f-float32');
        expect(result.oracle?.nativeLayerCount).toBe(result.tier === 'S3' ? 3 : 1);
      }
    } finally { await close(); }
  }, 60_000);
});
