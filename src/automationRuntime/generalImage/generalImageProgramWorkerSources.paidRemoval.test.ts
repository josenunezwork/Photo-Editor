import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { analyzePartSurface, buildScenePartBounds, buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import { createScenePartMaskHandle } from '@/lib/automation/generalImage/sceneModelBuilder';
import type {
  GeneralImageModelRequest,
  GeneralImageServiceRequest,
  GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';

const GEMINI_SERVICE = {
  provider: 'gemini',
  model: 'gemini-nano-banana-2.1',
  executionRevision: 'gemini-image-jpeg-full-frame-auto-v4',
  maxCostMicrosPerCall: 1_500_000,
} as const;

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function makeStructuredScene(structured: boolean): {
  readonly width: number;
  readonly height: number;
  readonly clean: Raster;
  readonly marked: Raster;
  readonly markBox: PixelRect;
  readonly markAlpha: Uint8Array;
} {
  const width = 160;
  const height = 160;
  const cleanData = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const louver = structured ? (y % 10 < 4 ? 48 : 196) : 162;
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      cleanData[p] = louver;
      cleanData[p + 1] = louver;
      cleanData[p + 2] = louver;
      cleanData[p + 3] = 255;
    }
  }
  const clean: Raster = { width, height, data: cleanData };
  const markedData = cleanData.slice();
  const markBox: PixelRect = { x: 56, y: 60, width: 48, height: 36 };
  const markAlpha = new Uint8Array(width * height);
  for (let y = markBox.y; y < markBox.y + markBox.height; y += 1) {
    for (let x = markBox.x; x < markBox.x + markBox.width; x += 1) {
      const idx = y * width + x;
      markAlpha[idx] = 255;
      const p = idx * 4;
      markedData[p] = 224;
      markedData[p + 1] = 32;
      markedData[p + 2] = 40;
      markedData[p + 3] = 255;
    }
  }
  return {
    width,
    height,
    clean,
    marked: { width, height, data: markedData },
    markBox,
    markAlpha,
  };
}

function buildAskHarness(options: {
  readonly structured: boolean;
  readonly paidEnabled: boolean;
  readonly maxImageCostMicros: number;
  readonly providerOutcome: 'clean' | 'worse-flat' | 'cap-refusal';
  readonly rankerEnabled?: boolean;
  readonly openEdge?: boolean;
}) {
  const fixture = makeStructuredScene(options.structured);
  const { width, height, clean, marked, markBox, markAlpha } = fixture;
  const sourcePixels = encodeGeneralImagePixels(width, height, marked.data)!;
  const sourceAsset = { id: 'photo', name: 'Panel.png', role: 'source' as const, ...sourcePixels };
  const sceneModel = buildTier0SceneModel({
    pixels: sourceAsset,
    nativeSize: { width, height },
    documentRevision: 'paid-removal-e2e',
    tools: { segmentText: async () => [] },
  })!;
  sceneModel.registerPart({
    name: 'overlay-mark',
    kind: 'mark',
    label: 'Red mark',
    tier: 1,
    confidence: 0.96,
    scoreKind: 'predicted-iou',
    provenance: 'tier1-mark-stroke',
    coverage: (markBox.width * markBox.height) / (width * height),
    bounds: buildScenePartBounds(markBox, { width, height }, { width, height }),
    surface: analyzePartSurface(marked, markAlpha, markBox),
    markCore: markAlpha,
    mask: createScenePartMaskHandle({
      working: { width, height },
      native: { width, height },
      workingAlpha: markAlpha,
    }),
  });
  const baseAtlas = sceneModel.toPartAtlas();
  const atlas: PartAtlas = {
    ...baseAtlas,
    getMarkCore: (ref, grid, roi) => baseAtlas.getMarkCore?.(ref, grid, roi) ?? baseAtlas.getMask(ref, grid, roi),
  };
  const wireScene: LayerProgramWireScene = {
    native: { width, height },
    working: { width, height },
    backdrop: 'uncertain',
    subject: null,
    tilt: null,
    corners: [],
    logoReference: false,
    upscale: false,
    ...(options.paidEnabled ? { generativeEditAvailable: true as const } : {}),
    markRemoval: true,
    parts: [
      {
        id: 'overlay-mark',
        pick: 1,
        label: 'Red mark',
        kind: 'mark',
        reliable: true,
        box: {
          left: Math.round((markBox.x / width) * 10_000),
          top: Math.round((markBox.y / height) * 10_000),
          right: Math.round(((markBox.x + markBox.width) / width) * 10_000),
          bottom: Math.round(((markBox.y + markBox.height) / height) * 10_000),
        },
      },
    ],
  };

  // Real Ask worker layer source: returns flat gray inside the mark (clean on uniform, floor collapse on louvers).
  const runLayerSource = vi.fn<NonNullable<GeneralImageWorkerPort['runLayerSource']>>(async request => {
    if (request.kind === 'donor' || request.kind === 'lama') {
      return { kind: 'refused', sourceKind: request.kind, reason: 'Unavailable in local fixture.' };
    }
    if (request.kind !== 'remove-mark') {
      return { kind: 'refused', sourceKind: request.kind, reason: 'Unsupported.' };
    }
    const decoded = decodeGeneralImagePixels(request.crop)!;
    const alpha = Buffer.from(request.alpha8Base64, 'base64');
    const fill = options.structured ? 124 : 162;
    for (let i = 0; i < alpha.length; i += 1) {
      if (!alpha[i]) continue;
      decoded[i * 4] = fill;
      decoded[i * 4 + 1] = fill;
      decoded[i * 4 + 2] = fill;
      decoded[i * 4 + 3] = 255;
    }
    return {
      kind: 'pixels',
      pixels: encodeGeneralImagePixels(request.crop.width, request.crop.height, decoded)!,
      summary: 'Local removal completed.',
      measurements: {},
    };
  });

  const providerCalls: GeneralImageServiceRequest[] = [];
  const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async request => {
    providerCalls.push(request);
    if (options.providerOutcome === 'cap-refusal') {
      throw new GeneralImageImageServiceError('billing', 'notSent', undefined, 'allowance-insufficient');
    }
    const maskBytes = request.mask ? decodeGeneralImagePixels(request.mask)! : null;
    const out = marked.data.slice();
    for (let i = 0; i < width * height; i += 1) {
      if (maskBytes && maskBytes[i * 4 + 3] === 0) continue;
      if (options.providerOutcome === 'clean') {
        out[i * 4] = clean.data[i * 4]!;
        out[i * 4 + 1] = clean.data[i * 4 + 1]!;
        out[i * 4 + 2] = clean.data[i * 4 + 2]!;
      } else {
        // Worse flat pink smear inside the edit mask.
        out[i * 4] = 188;
        out[i * 4 + 1] = 96;
        out[i * 4 + 2] = 104;
      }
      out[i * 4 + 3] = 255;
    }
    return {
      pixels: encodeGeneralImagePixels(width, height, out)!,
      summary: 'Mock Gemini G06 clean-plate candidate received.',
      chargedMicros: 38_000,
      costStatus: 'actual',
      reservedMicros: request.maxCostMicros,
      disclosure: {
        scope: 'crop',
        cropRect: markBox,
        referenceCount: 0,
        outboundBytes: 4096,
      },
      measurements: { outsideFeatherMaxDelta: 0 },
    };
  });

  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async (request: GeneralImageModelRequest) => {
    if (request.layerProgram?.mode === 'plan') {
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'remove-intent', layerId: 'mark', say: 'Remove the red mark.' }],
        queries: [],
        reframe: null,
        pre: [{
          id: 'mark',
          kind: 'patch',
          where: { part: 'overlay-mark' },
          detail: 'none',
          source: {
            op: 'remove-mark',
            params: { left: 3500, top: 3750, right: 6500, bottom: 6000 },
          },
        }],
        post: [],
        summary: 'Remove the red mark.',
      });
    }
    return generalImageTestTurn(request, {
      kind: 'layer-program-review',
      findings: [],
      summary: 'Reviewed.',
    });
  });

  const controller = createGeneralImageTaskController(
    {
      status: async () => ({
        ...candidateFixtureStatus,
        imageService: options.paidEnabled ? GEMINI_SERVICE : null,
        layerSources: ['remove-mark'],
        ...(options.rankerEnabled ? { layerCandidateRanking: true as const } : {}),
      }),
      propose,
      imageEdit,
      runLayerSource,
      experiment: vi.fn(),
      cancel: vi.fn(),
    },
    { capture: vi.fn(), publish: vi.fn() },
    {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({ scene: wireScene, atlas, sceneModel }),
        resolveMatte: (where, protect, activeAtlas, grid, context) => {
          const base = resolveMatte(where, protect, activeAtlas, grid, { ...context, confirmedQuery: true });
          return options.openEdge ? { ...base, edge: 'open' as const } : base;
        },
        review: async () => ({ state: 'clean', doubts: [] }),
      },
    },
  );

  return { fixture, controller, imageEdit, runLayerSource, providerCalls, sourceAsset };
}

describe('Ask production paid-removal route (worker sources + removalFloorTrigger + clean-plate + selector)', () => {
  it('triggers on structured louver collapse, dispatches one G06 clean-plate draft, and selects it without a model ranker', async () => {
    const harness = buildAskHarness({
      structured: true,
      paidEnabled: true,
      maxImageCostMicros: 500_000,
      providerOutcome: 'clean',
    });
    try {
      await harness.controller.start({
        goal: 'Remove the red mark.',
        assets: [harness.sourceAsset],
        binding: { documentId: 'doc', revision: 1, generation: 1 },
        sourceKey: 'louver-photo',
        sharePreviews: true,
        requireInitialPlan: true,
        maxImageCostMicros: 500_000,
        maxModelCostMicros: 5_000_000,
      });
      const snapshot = harness.controller.getSnapshot();
      expect(harness.providerCalls).toHaveLength(1);
      const req = harness.providerCalls[0]!;
      expect(req.cropOnly).toBe(true);
      expect(req.quality).toBe('low');
      expect(req.patchKind).toBe('clean-plate');
      expect(req.maxCostMicros).toBe(150_000);
      expect(req.prompt).toContain('rebuild a blank, unmarked substrate');
      expect(req.prompt).toBe(paidPatchPrompt(req.prompt, { kind: 'clean-plate' }));
      expect(snapshot.imageCostMicros).toBe(38_000);
      const selected = snapshot.candidates.find(c => c.id === snapshot.selectedCandidateId)!;
      const selectedPixels = decodeGeneralImagePixels(selected.pixels)!;
      // Clean-plate restored the exact horizontal louvers inside the mark box with zero outside writes.
      const centerPixel = (70 * harness.fixture.width + 80) * 4;
      expect(selectedPixels[centerPixel]).toBe(harness.fixture.clean.data[centerPixel]);
      expect(sha256(selectedPixels)).toBe(sha256(harness.fixture.clean.data));
    } finally {
      harness.controller.dispose();
    }
  });

  it('rejects a worse clean-plate draft via the fixed selector and stays byte-identical to local', async () => {
    const paidOff = buildAskHarness({
      structured: true,
      paidEnabled: false,
      maxImageCostMicros: 0,
      providerOutcome: 'clean',
    });
    const worsePaid = buildAskHarness({
      structured: true,
      paidEnabled: true,
      maxImageCostMicros: 500_000,
      providerOutcome: 'worse-flat',
    });
    try {
      await paidOff.controller.start({
        goal: 'Remove the red mark.',
        assets: [paidOff.sourceAsset],
        binding: { documentId: 'doc', revision: 1, generation: 1 },
        sourceKey: 'louver-photo',
        sharePreviews: true,
        requireInitialPlan: true,
        maxImageCostMicros: 0,
        maxModelCostMicros: 5_000_000,
      });
      await worsePaid.controller.start({
        goal: 'Remove the red mark.',
        assets: [worsePaid.sourceAsset],
        binding: { documentId: 'doc', revision: 1, generation: 1 },
        sourceKey: 'louver-photo',
        sharePreviews: true,
        requireInitialPlan: true,
        maxImageCostMicros: 500_000,
        maxModelCostMicros: 5_000_000,
      });
      expect(paidOff.providerCalls).toHaveLength(0);
      expect(worsePaid.providerCalls).toHaveLength(1);
      const localSnap = paidOff.controller.getSnapshot();
      const paidSnap = worsePaid.controller.getSnapshot();
      const localPixels = decodeGeneralImagePixels(
        localSnap.candidates.find(c => c.id === localSnap.selectedCandidateId)!.pixels,
      )!;
      const chosenPixels = decodeGeneralImagePixels(
        paidSnap.candidates.find(c => c.id === paidSnap.selectedCandidateId)!.pixels,
      )!;
      expect(sha256(chosenPixels)).toBe(sha256(localPixels));
    } finally {
      paidOff.controller.dispose();
      worsePaid.controller.dispose();
    }
  });

  it('refuses cleanly when the spending cap is zero or provider refuses allowance, staying byte-identical to local', async () => {
    const paidOff = buildAskHarness({
      structured: true,
      paidEnabled: false,
      maxImageCostMicros: 0,
      providerOutcome: 'clean',
    });
    const zeroCap = buildAskHarness({
      structured: true,
      paidEnabled: true,
      maxImageCostMicros: 0,
      providerOutcome: 'clean',
    });
    const refusedCap = buildAskHarness({
      structured: true,
      paidEnabled: true,
      maxImageCostMicros: 500_000,
      providerOutcome: 'cap-refusal',
    });
    try {
      for (const [h, cap] of [[paidOff, 0], [zeroCap, 0], [refusedCap, 500_000]] as const) {
        await h.controller.start({
          goal: 'Remove the red mark.',
          assets: [h.sourceAsset],
          binding: { documentId: 'doc', revision: 1, generation: 1 },
          sourceKey: 'louver-photo',
          sharePreviews: true,
          requireInitialPlan: true,
          maxImageCostMicros: cap,
          maxModelCostMicros: 5_000_000,
        });
      }
      expect(zeroCap.providerCalls).toHaveLength(0);
      expect(refusedCap.providerCalls).toHaveLength(1);
      expect(refusedCap.controller.getSnapshot().imageCostMicros).toBe(0);
      const digestOf = (h: ReturnType<typeof buildAskHarness>) => {
        const snap = h.controller.getSnapshot();
        return sha256(decodeGeneralImagePixels(snap.candidates.find(c => c.id === snap.selectedCandidateId)!.pixels)!);
      };
      expect(digestOf(zeroCap)).toBe(digestOf(paidOff));
      expect(digestOf(refusedCap)).toBe(digestOf(paidOff));
    } finally {
      paidOff.controller.dispose();
      zeroCap.controller.dispose();
      refusedCap.controller.dispose();
    }
  });

  it('does not trigger on a uniform surface and stays byte-identical to paid-off with zero provider calls', async () => {
    const paidOff = buildAskHarness({
      structured: false,
      paidEnabled: false,
      maxImageCostMicros: 0,
      providerOutcome: 'clean',
    });
    const paidOn = buildAskHarness({
      structured: false,
      paidEnabled: true,
      maxImageCostMicros: 500_000,
      providerOutcome: 'clean',
    });
    try {
      await paidOff.controller.start({
        goal: 'Remove the red mark.',
        assets: [paidOff.sourceAsset],
        binding: { documentId: 'doc', revision: 1, generation: 1 },
        sourceKey: 'uniform-photo',
        sharePreviews: true,
        requireInitialPlan: true,
        maxImageCostMicros: 0,
        maxModelCostMicros: 5_000_000,
      });
      await paidOn.controller.start({
        goal: 'Remove the red mark.',
        assets: [paidOn.sourceAsset],
        binding: { documentId: 'doc', revision: 1, generation: 1 },
        sourceKey: 'uniform-photo',
        sharePreviews: true,
        requireInitialPlan: true,
        maxImageCostMicros: 500_000,
        maxModelCostMicros: 5_000_000,
      });
      expect(paidOn.providerCalls).toHaveLength(0);
      const offSnap = paidOff.controller.getSnapshot();
      const onSnap = paidOn.controller.getSnapshot();
      const offPixels = decodeGeneralImagePixels(offSnap.candidates.find(c => c.id === offSnap.selectedCandidateId)!.pixels)!;
      const onPixels = decodeGeneralImagePixels(onSnap.candidates.find(c => c.id === onSnap.selectedCandidateId)!.pixels)!;
      expect(sha256(onPixels)).toBe(sha256(offPixels));
    } finally {
      paidOff.controller.dispose();
      paidOn.controller.dispose();
    }
  });

  it('still fires the removal-floor trigger when an open-edge matte admits edge writes into its band', async () => {
    const harness = buildAskHarness({
      structured: true,
      paidEnabled: true,
      maxImageCostMicros: 500_000,
      providerOutcome: 'clean',
      openEdge: true,
    });
    try {
      await harness.controller.start({
        goal: 'Remove the red mark.',
        assets: [harness.sourceAsset],
        binding: { documentId: 'doc', revision: 1, generation: 1 },
        sourceKey: 'louver-open-edge',
        sharePreviews: true,
        requireInitialPlan: true,
        maxImageCostMicros: 500_000,
        maxModelCostMicros: 5_000_000,
      });
      expect(harness.providerCalls).toHaveLength(1);
      expect(harness.providerCalls[0]!.patchKind).toBe('clean-plate');
    } finally {
      harness.controller.dispose();
    }
  });
});
