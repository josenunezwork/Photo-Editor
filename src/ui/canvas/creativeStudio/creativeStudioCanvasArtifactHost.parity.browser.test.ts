import { startModuleBrowser } from '@/test/moduleBrowser';
import { afterAll, describe, expect, it } from 'vitest';

let sharedBrowser = null as Promise<Awaited<ReturnType<typeof startModuleBrowser>>> | null;
/** One browser and module server for the file; each test gets its own context, so its own page and GL state. */
async function openModulePage() {
  sharedBrowser ??= startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  const { browser, url } = await sharedBrowser;
  const context = await browser.newContext();
  return { browser: context, url, close: () => context.close() };
}
afterAll(async () => { const started = sharedBrowser; sharedBrowser = null; if (started) await (await started).close(); });

/**
 * Real-WebGL qualification for the resource primitive used by Studio's host
 * transaction. Unit tests cover ordering and quarantine; this proves that the
 * actual compositor reports the installed transient absent after disposal.
 */
describe('Creative Studio transient compositor cleanup', () => {
  it('stages no controller review or URL until an actual Studio host has proved real-Compositor teardown', async () => {
    const { browser, url, close } = await openModulePage();
    try {
      const page = await browser.newPage();
      await page.goto(url);
      const result = await page.evaluate(async () => {
        const host = await (0, eval)('import("/src/ui/canvas/creativeStudio/creativeStudioCanvasArtifactHost.ts")') as typeof import('./creativeStudioCanvasArtifactHost');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const history = await (0, eval)('import("/src/state/history.ts")') as typeof import('@/state/history');
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const width = 640; const height = 400;
        const layer = layers.createRasterLayer({ id: 'studio-source', name: 'Studio source', width, height });
        const source = docs.createDocument({ id: 'studio-source-document', name: 'Studio source', width, height, layers: [layer], activeLayerId: layer.id });
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; document.body.appendChild(canvas);
        const compositor = new engine.Compositor(canvas);
        compositor.uploadPixelsToLayer(layer.id, width, height, Uint8Array.from({ length: width * height * 4 }, (_value, index) => index % 4 === 3 ? 255 : (index * 37) % 255));
        const disposeIds: string[] = []; const installIds: string[] = []; const urlCleanupCounts: number[] = []; const createdUrls: string[] = []; const revokedUrls: string[] = [];
        let failDisposal = false; let throwUrlAt: number | null = null;
        const tracked = {
          captureCompositeSample: compositor.captureCompositeSample.bind(compositor),
          captureDocumentResourceWitness: compositor.captureDocumentResourceWitness.bind(compositor),
          captureLayerResourceWitness: compositor.captureLayerResourceWitness.bind(compositor),
          documentResourceWitnessMatches: compositor.documentResourceWitnessMatches.bind(compositor),
          installLayerPixelsChecked: (candidate: import('@/model/Layer').Layer, candidateWidth: number, candidateHeight: number, pixels: Uint8Array) => {
            installIds.push(candidate.id); return compositor.installLayerPixelsChecked(candidate, candidateWidth, candidateHeight, pixels);
          },
          isContextLost: compositor.isContextLost.bind(compositor),
          layerResourceAbsent: compositor.layerResourceAbsent.bind(compositor),
          layerResourceMatches: compositor.layerResourceMatches.bind(compositor),
          layerResourceWitnessMatches: compositor.layerResourceWitnessMatches.bind(compositor),
          readCompositePixelsSrgb: compositor.readCompositePixelsSrgb.bind(compositor),
          disposeLayerResource: (id: string) => {
            disposeIds.push(id);
            if (failDisposal) throw new Error('deliberate Studio teardown fault');
            compositor.disposeLayerResource(id);
          },
        };
        const environment = { document: source, history: history.createHistoryState(), resourceBridge: {}, compositor: tracked,
          activeTabId: 'studio-source-tab', documentReplacementEpoch: 1, canvasGeneration: 1 };
        const dependencies = {
          readEnvironment: () => environment,
          createObjectUrl: (blob: Blob) => {
            urlCleanupCounts.push(disposeIds.length);
            if (throwUrlAt === urlCleanupCounts.length) throw new Error('deliberate second review URL failure');
            const value = URL.createObjectURL(blob); createdUrls.push(value); return value;
          },
          revokeObjectUrl: (value: string) => { revokedUrls.push(value); URL.revokeObjectURL(value); },
        };
        const request = { brief: {
          version: 'creative-studio-v1' as const, kind: 'creative-studio-brief' as const,
          objective: 'Clear launch image', audience: 'Independent designers', deliverable: 'Campaign poster',
          hierarchy: ['Ship with confidence'], requiredCopy: ['Ship with confidence'], constraints: [], acceptanceCriteria: [],
        }, brandPolicy: null, references: { version: 'creative-studio-v1' as const, kind: 'reference-board' as const, references: [] } };
        const first = await host.createCreativeStudioCanvasArtifactReviewV1(dependencies, request);
        if (first.code !== 'review-ready') throw new Error(`Initial Studio review failed: ${first.code}`);
        const cleanInstallIds = installIds.slice(); const cleanDisposeIds = disposeIds.slice();
        const readableUrls = await Promise.all(first.review.candidates.map(async candidate => (await fetch(candidate.preview.objectUrl)).ok));
        const selected = first.review.candidates[0]!;
        const previewAccepted = host.markCreativeStudioCanvasPreviewPresentedV1(first.review.handle, selected.candidateDigest, {
          currentSrc: selected.preview.objectUrl, naturalWidth: selected.preview.width, naturalHeight: selected.preview.height,
        });
        const evidenceAccepted = host.markCreativeStudioCanvasEvidencePresentedV1(first.review.handle, selected.candidateDigest, selected.evidence.digest);
        failDisposal = true;
        const poisoned = await host.createCreativeStudioCanvasArtifactReviewV1(dependencies, request);
        const approvalAfterPoison = await host.approveCreativeStudioCanvasReviewV1(first.review.handle, selected.candidateDigest, 'Reviewed before later cleanup fault');
        const recoveredCanvas = document.createElement('canvas'); recoveredCanvas.width = width; recoveredCanvas.height = height; document.body.appendChild(recoveredCanvas);
        const recoveredCompositor = new engine.Compositor(recoveredCanvas);
        recoveredCompositor.uploadPixelsToLayer(layer.id, width, height, Uint8Array.from({ length: width * height * 4 }, (_value, index) => index % 4 === 3 ? 255 : (index * 37) % 255));
        environment.compositor = {
          captureCompositeSample: recoveredCompositor.captureCompositeSample.bind(recoveredCompositor),
          captureDocumentResourceWitness: recoveredCompositor.captureDocumentResourceWitness.bind(recoveredCompositor),
          captureLayerResourceWitness: recoveredCompositor.captureLayerResourceWitness.bind(recoveredCompositor),
          disposeLayerResource: recoveredCompositor.disposeLayerResource.bind(recoveredCompositor),
          documentResourceWitnessMatches: recoveredCompositor.documentResourceWitnessMatches.bind(recoveredCompositor),
          installLayerPixelsChecked: recoveredCompositor.installLayerPixelsChecked.bind(recoveredCompositor),
          isContextLost: recoveredCompositor.isContextLost.bind(recoveredCompositor),
          layerResourceAbsent: recoveredCompositor.layerResourceAbsent.bind(recoveredCompositor),
          layerResourceMatches: recoveredCompositor.layerResourceMatches.bind(recoveredCompositor),
          layerResourceWitnessMatches: recoveredCompositor.layerResourceWitnessMatches.bind(recoveredCompositor),
          readCompositePixelsSrgb: recoveredCompositor.readCompositePixelsSrgb.bind(recoveredCompositor),
        };
        const recovered = await host.createCreativeStudioCanvasArtifactReviewV1(dependencies, request);
        if (recovered.code !== 'review-ready') throw new Error(`Recovered Studio review failed: ${recovered.code}`);
        const recoveredUrls = recovered.review.candidates.map(candidate => candidate.preview.objectUrl);
        const released = host.releaseCreativeStudioCanvasReviewV1(recovered.review.handle);
        const revokedUnreadable = await Promise.all(recoveredUrls.map(async candidateUrl => {
          try { await fetch(candidateUrl); return false; } catch { return true; }
        }));
        const partialUrlStart = createdUrls.length;
        throwUrlAt = urlCleanupCounts.length + 2;
        const partialAssembly = await host.createCreativeStudioCanvasArtifactReviewV1(dependencies, request);
        const partialCreatedUrls = createdUrls.slice(partialUrlStart);
        recoveredCanvas.remove();
        canvas.remove();
        return { first: first.code, poisoned: poisoned.code, previewAccepted, evidenceAccepted, approvalAfterPoison: approvalAfterPoison.code,
          recovered: recovered.code, readableUrls, released, revokedUnreadable, partialAssembly: partialAssembly.code, partialCreatedUrls, createdUrls, revokedUrls,
          cleanInstallIds, cleanDisposeIds, installIds, disposeIds, urlCleanupCounts };
      });
      expect(result.first).toBe('review-ready');
      const cleanupBatches = (ids: readonly string[]) => {
        const batches: string[][] = [];
        for (const id of ids) {
          const documentId = id.slice(0, id.lastIndexOf('-layer-'));
          const current = batches[batches.length - 1];
          if (!current || current[0]!.slice(0, current[0]!.lastIndexOf('-layer-')) !== documentId) batches.push([id]);
          else current.push(id);
        }
        return batches;
      };
      const expectedCleanupOrder = cleanupBatches(result.cleanInstallIds).flatMap(batch => batch.slice().reverse());
      expect(result.cleanDisposeIds).toEqual(expectedCleanupOrder);
      expect(result.urlCleanupCounts.slice(0, 3)).toEqual([result.cleanDisposeIds.length, result.cleanDisposeIds.length, result.cleanDisposeIds.length]);
      expect(result.readableUrls).toEqual([true, true, true]);
      expect(result.disposeIds.length).toBeGreaterThan(result.cleanDisposeIds.length);
      expect(result.previewAccepted).toBe(true);
      expect(result.evidenceAccepted).toBe(true);
      expect(result.poisoned).toBe('studio-render-recovery-required');
      expect(result.approvalAfterPoison).toBe('source-stale');
      expect(result.recovered).toBe('review-ready');
      expect(result.released).toBe(true);
      expect(result.revokedUnreadable).toEqual([true, true, true]);
      expect(result.revokedUrls).toEqual(expect.arrayContaining(result.createdUrls.slice(-3)));
      expect(result.partialAssembly).toBe('render-failed');
      expect(result.partialCreatedUrls).toHaveLength(1);
      expect(result.revokedUrls).toEqual(expect.arrayContaining(result.partialCreatedUrls));
    } finally {
      await close();
    }
  }, 60_000);

  it('removes a checked transient layer from a real compositor', async () => {
    const { browser, url, close } = await openModulePage();
    try {
      const page = await browser.newPage();
      await page.goto(url);
      const result = await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const canvas = document.createElement('canvas'); canvas.width = 2; canvas.height = 2; document.body.appendChild(canvas);
        const compositor = new engine.Compositor(canvas);
        const layer = layers.createRasterLayer({ id: 'studio-transient-cleanup', name: 'Studio transient', width: 2, height: 2 });
        const pixels = new Uint8Array([32, 64, 96, 255, 128, 64, 32, 255, 16, 32, 48, 255, 255, 255, 255, 255]);
        const absentBefore = compositor.layerResourceAbsent(layer.id);
        const installed = compositor.installLayerPixelsChecked(layer, 2, 2, pixels);
        const absentWhileInstalled = compositor.layerResourceAbsent(layer.id);
        compositor.disposeLayerResource(layer.id);
        const absentAfter = compositor.layerResourceAbsent(layer.id);
        canvas.remove();
        return { absentBefore, installed, absentWhileInstalled, absentAfter };
      });
      expect(result).toEqual({ absentBefore: true, installed: true, absentWhileInstalled: false, absentAfter: true });
    } finally {
      await close();
    }
  }, 60_000);
});
