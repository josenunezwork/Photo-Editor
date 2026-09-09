import { launchModuleBrowser } from '@/test/moduleBrowser';
import { describe, expect, it } from 'vitest';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

describe('creative correction resource owner real GPU replay', () => {
  it('copies native source storage, installs the canonical asymmetric region and exactly replays its frame', async () => {
    const { server, url } = await startModuleBrowserServer();
    let browser: Awaited<ReturnType<typeof launchModuleBrowser>> | null = null;
    try {
      browser = await launchModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
      const page = await browser.newPage(); await page.goto(url);
      const result = await page.evaluate(async () => {
        const resources = await (0, eval)('import("/src/lib/automation/agent/creative/creativeCorrectionResources.ts")') as typeof import('./creativeCorrectionResources');
        const initial = await (0, eval)('import("/src/lib/automation/agent/creative/candidateInitialDocumentV1.ts")') as typeof import('./candidateInitialDocumentV1');
        const correction = await (0, eval)('import("/src/lib/automation/agent/creative/candidateCorrectionDocumentV1.ts")') as typeof import('./candidateCorrectionDocumentV1');
        const maskModule = await (0, eval)('import("/src/lib/automation/agent/creative/regions/regionalMaskResources.ts")') as typeof import('./regions/regionalMaskResources');
        const digest = await (0, eval)('import("/src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts")') as typeof import('@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const width = 8; const height = 4;
        const source = docs.createDocument({ id: 'gpu-photo', name: 'Photo', width, height,
          layers: [layers.createRasterLayer({ id: 'base', name: 'Photo', width, height })], activeLayerId: 'base' });
        const reference = initial.buildCreativeInitialDocumentV1({ sourceDocument: source, sourceLayerId: 'base', ownedEffectId: 'warm', intent: { kind: 'initial', templateId: 'cc-warm-evening-v1' } });
        if (!reference.ok) throw new Error('reference refused');
        const q = Uint8Array.from({ length: width * height }, (_, i) => [0, 255, 64, 128, 192][i % 5]!);
        const region: import('./creativeSessionTypes').CreativeAcceptedRegionSnapshotV1 = { approvedAlpha8: q, resourceGeneration: 1,
          binding: { acceptanceId: 'region', referenceCandidateId: 'reference', width, height, maskDigest: digest.reviewedSelectionAlpha8DigestV1(width, height, q)!, sourceGridMapping: 'identity-v1',
            source: { documentId: source.id, revision: source.revision, generation: 1, resourceGeneration: 1, snapshotId: 'source' } } };
        const derivation: import('./creativeSessionTypes').CreativeCorrectionDocumentInputV1 = { currentDocument: source, referenceDocument: reference.document,
          ownership: { baseLayerId: 'base', baseEffectId: 'warm', correctionLayerId: 'top', correctionEffectId: 'regional-warm' }, region: region.binding,
          intent: { kind: 'correction', target: 'region', preservation: 'keep-complement', temperaturePermille: 80, tint: 0,
            semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'reference', referenceCandidateId: 'reference' } };
        const candidate = correction.buildCreativeCorrectionDocumentV1(derivation);
        if (!candidate.ok) throw new Error('candidate refused');
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const compositor = new engine.Compositor(canvas);
        try {
          const pixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : 30 + (i * 17) % 180);
          compositor.uploadPixelsToLayer('base', width, height, pixels);
          const sourceWitness = compositor.captureDocumentResourceWitness(source);
          if (!sourceWitness) throw new Error('source resource proof unavailable');
          const bridge: ReturnType<import('./creativeCorrectionResources').CreativeCorrectionResourcePortsV1['getBridge']> = {
            copyLayerChecked: (from, to) => compositor.copyLayerTexture(from, to),
            createMask: (layer, fill) => compositor.createMask(layer, fill),
            uploadMask: (id, w, h, data) => { compositor.resources.uploadMaskData(id, w, h, data); },
            readMaskPixels: layer => compositor.readMaskPixelsSrgb(layer),
            disposeLayer: id => compositor.disposeLayerResource(id),
          };
          const recoveries: string[] = [];
          const owner = resources.createCreativeCorrectionResourceOwnerV1({ sourceLayerId: 'base', correctionLayer: candidate.document.layers[1]!, region }, {
            getBridge: () => bridge,
            sourceResourcesAreCurrent: () => compositor.documentResourceWitnessMatches(sourceWitness),
            resourceAbsent: id => compositor.layerResourceAbsent(id),
            captureCorrectionWitness: (id, w, h) => compositor.captureLayerResourceWitness(id, w, h),
            correctionWitnessIsCurrent: witness => compositor.layerResourceWitnessMatches(witness as import('@/engine/Compositor').LayerResourceResidencyWitnessV1),
            onRecovery: failure => recoveries.push(failure.reason),
          });
          if (!owner?.prepare()) throw new Error('resource preparation refused');
          const baseRaw = compositor.resources.captureLayerResourceSnapshot('base', 4096)!;
          const topRaw = compositor.resources.captureLayerResourceSnapshot('top', 4096)!;
          const maskMatches = maskModule.creativeMaskReadbackMatchesRegionV1(region, compositor.readMaskPixelsSrgb(candidate.document.layers[1]!));
          const read = (document: import('@/model/Document').Document) => { compositor.invalidate(); return [...compositor.readCompositePixelsSrgb(document).data]; };
          const first = read(candidate.document);
          owner.undo(); const absentAfterUndo = compositor.layerResourceAbsent('top'); const originalAfterUndo = read(source);
          owner.redo(); const repeated = read(candidate.document);
          const next = correction.buildCreativeCorrectionDocumentV1({ ...derivation, currentDocument: { ...candidate.document, revision: source.revision + 1 }, intent: { ...derivation.intent, temperaturePermille: -60, parentCandidateId: 'kept' } });
          if (!next.ok) throw new Error('next candidate refused');
          const nextFrame = read(next.document);
          owner.disposeRetainedData(); const liveAfterRetirement = !compositor.layerResourceAbsent('top');
          return { copiedSource: [...topRaw.source.data], baseSource: [...baseRaw.source.data], storage: baseRaw.source.storage,
            maskMatches, first, repeated, nextFrame, absentAfterUndo, originalAfterUndo, original: read(source), liveAfterRetirement, recoveries };
        } finally { compositor.dispose(); }
      });
      expect(result.copiedSource).toEqual(result.baseSource);
      expect(['rgba16f-float32', 'rgba8']).toContain(result.storage);
      expect(result.maskMatches).toBe(true); expect(result.absentAfterUndo).toBe(true);
      expect(result.originalAfterUndo).toEqual(result.original); expect(result.repeated).toEqual(result.first);
      expect(result.nextFrame).not.toEqual(result.first); expect(result.liveAfterRetirement).toBe(true);
      expect(result.recoveries).toEqual([]);
    } finally { await browser?.close(); await server.close(); }
  }, 30_000);
});
