import { describe, expect, it, vi } from 'vitest';
import {
  generalImageLayerProgramReplyAllowed,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { evaluateProgramMeasuredChecks } from '@/lib/automation/generalImage/measuredVerification';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { runDeviceDonorInpaint, runSourceWithContext } from '@/lib/automation/generalImage/sources';
import { adaptResolveMatteForRunner, runLayerProgramFlow } from './layerProgramFlow';

const testGroundQuery = (entry: { readonly id: string }) => Object.freeze({
  kind: 'resolved' as const,
  id: entry.id,
  reliable: true,
  box: Object.freeze({ left: 0, top: 0, right: 10_000, bottom: 10_000 }),
});
const testRunSource: RunSourceFn = (src, crop, alpha, ring) => runSourceWithContext(src, crop, alpha, ring, {
  runWorkerLamaInpaint: async ({ rgbCrop, alpha: a }) => runDeviceDonorInpaint(rgbCrop, a, ring),
});

const scene: LayerProgramWireScene = {
  native: { width: 32, height: 32 },
  working: { width: 32, height: 32 },
  backdrop: 'plain',
  subject: { x: 4, y: 4, width: 12, height: 12 },
  tilt: null,
  corners: ['bottom-right'],
  logoReference: false,
  upscale: false,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Product', box: { left: 1250, top: 1250, right: 5000, bottom: 5000 }, reliable: true },
    { pick: 2, id: 'badge', kind: 'mark', label: 'Badge', box: { left: 6250, top: 6250, right: 9375, bottom: 9375 }, reliable: true },
  ],
};

function makeBoxMask(w: number, h: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const m = new Uint8Array(w * h);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) m[y * w + x] = 255;
  return m;
}

describe('KT6 LayerProgram safety guards (consent, reservation, pixel lock, person protection, method v1-v5)', () => {
  it('Guard 1 (Consent): blocks generative Sources without imageServicesAllowed and blocks preview upload when sharePreviews is false', async () => {
    const ctx: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };
    const genPlan = {
      kind: 'layer-program-plan' as const,
      intent: [{ id: 'i-1', say: 'Generate replacement.', layerId: 'l-gen' }],
      queries: [],
      pre: [{ id: 'l-gen', kind: 'patch' as const, where: { pick: 2 }, source: { generative: { prompt: 'White corner', refs: [] } }, detail: 'none' as const }],
      reframe: null,
      post: [],
      summary: 'Generate replacement.',
    };
    expect(generalImageLayerProgramReplyAllowed(genPlan, ctx, false)).toBe(false);
    expect(generalImageLayerProgramReplyAllowed(genPlan, { ...ctx, refusedRungs: ['source:generative'] }, true)).toBe(false);
    // sharePreviews=false skips visual review and never invokes reviewer with previews.
    const sourceData = new Uint8Array(32 * 32 * 4).fill(240);
    for (let y = 20; y < 30; y += 1) {
      for (let x = 20; x < 30; x += 1) {
        const idx = (y * 32 + x) * 4;
        sourceData[idx] = 200; sourceData[idx + 1] = 40; sourceData[idx + 2] = 40; sourceData[idx + 3] = 255;
      }
    }
    const source: Raster = { width: 32, height: 32, data: sourceData };
    const badgeMask = makeBoxMask(32, 32, 20, 20, 30, 30);
    const atlas: PartAtlas = {
      workingSize: { width: 32, height: 32 },
      nativeSize: { width: 32, height: 32 },
      getMask: () => badgeMask,
      isReliable: () => true,
      listPicks: () => [2],
      listParts: () => ['badge'],
    };
    const reviewSpy = vi.fn(async () => ({ state: 'clean' as const, doubts: [] as const }));
    const res = await runLayerProgramFlow({
      programId: 'kt6-consent-private',
      sourceSha256: 'a'.repeat(64),
      workingSource: source,
      scene,
      atlas,
      pace: 'until-accepted',
      sharePreviews: false,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource: testRunSource,
      groundQuery: testGroundQuery,
      review: reviewSpy,
      propose: async () => ({
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Remove badge.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Remove badge.',
      }),
    });
    expect(res.status).toBe('completed');
    expect(reviewSpy).not.toHaveBeenCalled();
  });

  it('Guard 2 (Reservation / spend refusal): refuses generative escalation in flow when imageServicesAllowed is false and never loops', async () => {
    const source: Raster = { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(240) };
    const badgeMask = makeBoxMask(32, 32, 20, 20, 30, 30);
    const atlas: PartAtlas = {
      workingSize: { width: 32, height: 32 },
      nativeSize: { width: 32, height: 32 },
      getMask: () => badgeMask,
      isReliable: () => true,
      listPicks: () => [2],
      listParts: () => ['badge'],
    };
    const proposeSpy = vi.fn(async (ctx: GeneralImageLayerProgramContext) => {
      if (ctx.mode === 'plan') {
        return {
          kind: 'layer-program-plan' as const,
          intent: [{ id: 'i-1', say: 'Remove badge.', layerId: 'l-1' }],
          queries: [],
          pre: [{ id: 'l-1', kind: 'patch' as const, where: { pick: 2 }, source: { inpaint: 'lama' as const }, detail: 'none' as const }],
          reframe: null,
          post: [],
          summary: 'Remove badge.',
        };
      }
      // Assert refusedRungs always carries source:generative when imageServicesAllowed is false.
      expect(ctx.refusedRungs).toContain('source:generative');
      return {
        kind: 'layer-program-cannot-meet' as const,
        layerId: 'l-1',
        reason: 'Paid generation is outside spending allowance.',
        deliverBestDraft: true,
        summary: 'Delivered best local draft.',
      };
    });

    const res = await runLayerProgramFlow({
      programId: 'kt6-res',
      sourceSha256: 'a'.repeat(64),
      workingSource: source,
      scene,
      atlas,
      pace: 'until-complete',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource: testRunSource,
      groundQuery: testGroundQuery,
      review: async () => ({
        state: 'look',
        doubts: [{ layerId: 'l-1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, note: 'Unfinished.' }],
      }),
      propose: proposeSpy,
    });
    expect(res.status).toBe('cannot-meet');
  });

  it('Guard 3 (Pixel lock / outside-matte equality): hostile Source mutating all pixels produces zero outside-matte delta', async () => {
    const source: Raster = { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(180) };
    const editMask = makeBoxMask(32, 32, 20, 20, 28, 28);
    const atlas: PartAtlas = {
      workingSize: { width: 32, height: 32 },
      nativeSize: { width: 32, height: 32 },
      getMask: () => editMask,
      isReliable: () => true,
      listPicks: () => [2],
      listParts: () => ['badge'],
    };
    const hostileSource: RunSourceFn = (_src, crop) => ({
      width: crop.width,
      height: crop.height,
      data: new Uint8Array(crop.data.length).fill(12),
      roi: crop.roi,
    });
    const program: LayerProgram = {
      programId: 'kt6-lock',
      sourceSha256: 'b'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i-1', say: 'Clean badge.', layerId: 'l-1' }],
      queries: [],
      pre: [{ id: 'l-1', kind: 'patch', where: { pick: 2 }, source: { fill: [12, 12, 12] }, detail: 'none' }],
      reframe: null,
      post: [],
      attempts: [],
    };
    const exec = await executeLayerProgram({
      program,
      atlas,
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource: source,
      resolveMatte: adaptResolveMatteForRunner(resolveMatte),
      runSource: hostileSource,
    });
    expect(exec.traces[0]?.outsideMatteMaxDelta).toBe(0);
    // Verify byte-for-byte equality outside editMask.
    for (let i = 0; i < editMask.length; i += 1) {
      if (editMask[i] === 0) {
        expect(exec.raster.data[i * 4]).toBe(source.data[i * 4]);
      }
    }
  });

  it('Guard 4 (Person protection): fails closed with gating Doubt if any person pixel changes', () => {
    const before: Raster = { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(200) };
    const after: Raster = { width: 32, height: 32, data: new Uint8Array(before.data) };
    const personMask = makeBoxMask(32, 32, 2, 2, 10, 10);
    // Corrupt one person pixel!
    const idx = (4 * 32 + 4) * 4;
    after.data[idx] = 20;
    const program: LayerProgram = {
      programId: 'kt6-person',
      sourceSha256: 'c'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i-1', say: 'Edit badge.', layerId: 'l-1' }],
      queries: [],
      pre: [{ id: 'l-1', kind: 'patch', where: { pick: 2 }, source: { fill: [255, 255, 255] }, detail: 'none' }],
      reframe: null,
      post: [],
      attempts: [],
    };
    const measured = evaluateProgramMeasuredChecks({
      program,
      before,
      after,
      personMask,
    });
    expect(measured.fastFailed).toBe(true);
    expect(measured.doubts.some(d => d.primitive === 'protected-detail' && d.gating)).toBe(true);
  });

  it('Guard 5 (Method v1-v5 loading): read-only method schemas v1 through v5 remain loadable without regression', () => {
    const base = {
      name: 'Studio Cleanup',
      purpose: 'Clean the selected surface cleanly',
      appliesWhen: 'A clear target region is available',
      excludes: 'No target region',
      guidance: 'Preserve source alpha.',
      parameters: [{ name: 'strength', type: 'number' as const, min: 0, max: 1, default: 0.5 }],
      referenceSlots: [],
      artifact: { kind: 'python' as const, program: 'def edit(images, context):\n  return None\n' },
    };
    const samModel = { modelId: 'sam3', checkpointSha256: 'a'.repeat(64), executionRevision: 'native-v1' };

    expect(parseStoredGeneralImageMethodDefinition({ ...base, schema: 'general-image-method-v1' })?.schema).toBe('general-image-method-v1');
    expect(parseStoredGeneralImageMethodDefinition({
      ...base,
      schema: 'general-image-method-v2',
      artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Clean badge' }] },
    })?.schema).toBe('general-image-method-v2');
    expect(parseStoredGeneralImageMethodDefinition({
      ...base,
      schema: 'general-image-method-v3',
      regionPreparation: {
        kind: 'sam-text',
        model: samModel,
        queryParts: [{ kind: 'literal', text: 'locker' }],
        matches: 'exactly-one',
        target: 'inside',
      },
    })?.schema).toBe('general-image-method-v3');
    expect(parseStoredGeneralImageMethodDefinition({
      ...base,
      schema: 'general-image-method-v4',
      referenceSlots: [{ name: 'reference', required: true }],
      regionPreparation: {
        kind: 'sam-text',
        model: samModel,
        queryParts: [{ kind: 'literal', text: 'locker' }],
        matches: 'exactly-one',
        target: 'inside',
      },
    })?.schema).toBe('general-image-method-v4');
    expect(parseStoredGeneralImageMethodDefinition({
      ...base,
      schema: 'general-image-method-v5',
      regionPreparation: {
        kind: 'sam-support-set',
        model: samModel,
        groups: [{
          name: 'subject',
          queryParts: [{ kind: 'literal', text: 'locker' }],
          matches: 'exactly-one',
        }],
        target: 'inside',
      },
    })?.schema).toBe('general-image-method-v5');
  });
});
