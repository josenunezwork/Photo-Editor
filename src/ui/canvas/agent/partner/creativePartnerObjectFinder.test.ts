import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createHistoryState } from '@/state/history';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createSubjectBackgroundPreparation } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import { finishFoundSubject } from '@/lib/selection/subjectFinish';
import { OBJECT_MODEL_ALLOWED_KEY, setObjectModelYesThisVisit } from '@/lib/segmentation/objectModelChoice';
import type { CreativePartnerCandidateAdapterDependenciesV1, CreativePartnerCandidateAdapterV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import { computeSubjectCutoutWithFinder } from '@/ui/canvas/cutout-finder/subjectObjectFinder';
import { createCanvasSubjectSelection } from '@/ui/canvas/segmentation-lazy/subjectSelectionCanvas';
import { createCreativePartnerCanvasSessionV1, type CreativePartnerCanvasDependenciesV1, type CreativePartnerCanvasSessionWithProgressiveV1 } from './creativePartnerCanvasHost';
import { SUBJECT_BACKGROUND_REFUSAL_COPY } from './creativePartnerSubjectBackgroundCopy';

const mocked = vi.hoisted(() => ({
  createAdapter: vi.fn(),
  computeSubjectCutout: vi.fn(),
  segmentObject: vi.fn(),
}));
vi.mock('@/ui/canvas/agent/creativePartnerCandidateAdapter', () => ({ createCreativePartnerCandidateAdapterV1: mocked.createAdapter }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({ computeSubjectCutout: mocked.computeSubjectCutout }));
vi.mock('@/ui/canvas/segmentation-lazy/objectSegmentationClient', () => ({
  pageObjectSegmentation: () => ({ model: () => ({ segmentObject: mocked.segmentObject }) }),
}));

const sessions: CreativePartnerCanvasSessionWithProgressiveV1[] = [];

function rectMask(w: number, h: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) out[y * w + x] = 255;
  return out;
}

function setSavedModelYes(yes: boolean): void {
  if (globalThis.localStorage) {
    if (yes) globalThis.localStorage.setItem(OBJECT_MODEL_ALLOWED_KEY, '1');
    else globalThis.localStorage.removeItem(OBJECT_MODEL_ALLOWED_KEY);
  }
  setObjectModelYesThisVisit(yes);
}

afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
  setSavedModelYes(false);
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('Ask cut-out object finder consent, warming, shadow and multi-product boundaries', () => {
  it('asks nothing of the network or object worker when no yes is recorded and no model is cached', async () => {
    setSavedModelYes(false);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const segmentObject = vi.fn();
    const quickAlpha = rectMask(64, 64, 16, 16, 48, 48);

    const result = await computeSubjectCutoutWithFinder(
      { identity: {}, width: 64, height: 64, revision: 1, sourceTier: 'S0' },
      new Uint8Array(64 * 64 * 4).fill(255),
      'doc-1',
      new AbortController().signal,
      {
        segmentObject,
        computeQuick: async () => ({ alpha: quickAlpha, method: 'plain-background' }),
      },
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(segmentObject).not.toHaveBeenCalled();
    expect(result?.alpha).toBe(quickAlpha);
    expect(result?.finderUnavailable).toBe(true);
  });

  it('never runs or downloads the object finder during background quickOnly warming even with a saved yes, then upgrades on an explicit cutout', async () => {
    setSavedModelYes(true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const segmentObject = vi.fn(async () => ({ width: 64, height: 64, alpha: rectMask(64, 64, 10, 10, 54, 54) }));
    const quickAlpha = rectMask(64, 64, 24, 24, 40, 40);
    const source = { identity: {}, width: 64, height: 64, revision: 1, sourceTier: 'S0' as const, versionKey: 'warm-upgrade-test' };
    const rgba = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i += 1) {
      rgba[i * 4] = 230; rgba[i * 4 + 1] = 230; rgba[i * 4 + 2] = 230; rgba[i * 4 + 3] = 255;
    }

    const prep = createSubjectBackgroundPreparation({
      read: () => source,
      capture: () => rgba,
      cutout: async (cutoutSource, pixels, signal, options) => computeSubjectCutoutWithFinder(cutoutSource, pixels, 'doc-warm', signal, {
        computeQuick: async () => ({ alpha: quickAlpha, method: 'plain-background' }),
        segmentObject,
      }, options),
    });

    const warmed = await prep.getWorking(new AbortController().signal, true);
    expect(warmed?.fromObjectFinder).not.toBe(true);
    expect(segmentObject).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    const explicit = await prep.getWorking(new AbortController().signal, false);
    expect(segmentObject).toHaveBeenCalledOnce();
    expect(explicit?.fromObjectFinder).toBe(true);
    prep.dispose();
  });

  it('reuses a quickOnly warmup without recomputing when no stronger finder is ready, while still marking it unavailable', async () => {
    setSavedModelYes(false);
    const computeQuick = vi.fn(async () => ({ alpha: rectMask(64, 64, 16, 16, 48, 48), method: 'plain-background' as const }));
    const rgba = new Uint8Array(64 * 64 * 4).fill(230);
    for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
    const capture = vi.fn(() => rgba);
    const source = { identity: {}, width: 64, height: 64, revision: 1, sourceTier: 'S0' as const, versionKey: 'warm-reuse-test' };

    const prep = createSubjectBackgroundPreparation({
      read: () => source,
      capture,
      canUpgradeQuickCutout: () => false,
      cutout: async (cutoutSource, pixels, signal, options) => computeSubjectCutoutWithFinder(cutoutSource, pixels, 'doc-reuse', signal, { computeQuick }, options),
    });

    expect(await prep.getWorking(new AbortController().signal, true)).not.toBeNull();
    expect(await prep.getWorking(new AbortController().signal, false)).not.toBeNull();
    expect(computeQuick).toHaveBeenCalledOnce();
    expect(capture).toHaveBeenCalledOnce();
    expect(prep.wasFinderUnavailable()).toBe(true);
    prep.dispose();
  });

  it('skips non-studio contact-shadow fallback on object-finder cutouts so wood floors do not smear onto colored backdrops', async () => {
    const w = 128, h = 128;
    const rgba = new Uint8Array(w * h * 4);
    const subject = rectMask(w, h, 40, 24, 88, 84);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        const woodGrain = Math.round(18 * Math.sin(y * 0.45 + x * 0.12));
        // Wall above y=76, darker wood floor planks below y=76 (no uniform studio backdrop)
        const base = subject[i] ? [140, 95, 55] : y < 76 ? [210 + woodGrain, 204 + woodGrain, 194 + woodGrain] : [135 + woodGrain, 122 + woodGrain, 108 + woodGrain];
        rgba[i * 4] = base[0]!; rgba[i * 4 + 1] = base[1]!; rgba[i * 4 + 2] = base[2]!; rgba[i * 4 + 3] = 255;
      }
    }
    const source = { identity: {}, width: w, height: h, revision: 1, sourceTier: 'S0' as const };
    const prep = createSubjectBackgroundPreparation({
      read: () => source,
      capture: () => rgba,
      cutout: async () => ({ alpha: subject, method: 'plain-background', fromObjectFinder: true }),
    });
    const colored = await prep.getReplacementBackgroundDraft(new AbortController().signal, false);
    expect(colored).not.toBeNull();
    // Directly below the object on the wood floor must stay full background (255), never smeared into the subject.
    expect(colored!.alpha[92 * w + 64]).toBe(255);
    prep.dispose();
  });

  it('arms click-to-pick (needs-target) rather than refusing unsupported when "cut out the product" finds two similar products', async () => {
    setSavedModelYes(true);
    const w = 128, h = 128;
    const twoProducts = rectMask(w, h, 14, 24, 52, 104);
    for (let y = 28; y < 100; y += 1) for (let x = 74; x < 114; x += 1) twoProducts[y * w + x] = 255;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      const c = twoProducts[i] ? 55 : 225;
      rgba[i * 4] = c; rgba[i * 4 + 1] = c; rgba[i * 4 + 2] = c; rgba[i * 4 + 3] = 255;
    }

    mocked.computeSubjectCutout.mockResolvedValue(null);
    mocked.segmentObject.mockResolvedValue({ width: w, height: h, alpha: twoProducts });

    const doc = createBlankDocument(w, h);
    useEditorStore.setState({ document: doc });
    const sourceFixture = { ...creativeAssignmentSourceFixtureV1(), documentId: doc.id, revision: doc.revision, width: w, height: h };
    const refusedAsync = async () => ({ code: 'refused' as const, reason: 'unsupported' as const });
    mocked.createAdapter.mockImplementation(async (_deps: CreativePartnerCandidateAdapterDependenciesV1): Promise<CreativePartnerCandidateAdapterV1> => ({
      inspectAcceptedRegion: vi.fn(), readOnlyKeptGraph: () => null, prepareManualDemonstration: vi.fn(refusedAsync), acceptManualDemonstration: vi.fn(refusedAsync),
      admitDraftGraph: vi.fn(refusedAsync), captureProviderImage: vi.fn(refusedAsync), captureComparison: vi.fn(refusedAsync), getSource: () => sourceFixture,
      getSubjectBackgroundCapability: () => ({ available: true, reasons: [] }),
      adoptLocalSubjectBackground: vi.fn(refusedAsync),
      isFrameCurrent: () => false, adoptRegion: vi.fn(refusedAsync), releaseRegion: vi.fn(), freezeProtection: vi.fn(refusedAsync), releaseProtection: vi.fn(() => false),
      native: { prepare: vi.fn(refusedAsync), show: vi.fn(refusedAsync), dismissPreview: vi.fn(() => true), release: vi.fn(), isCurrent: () => false },
      preparePublicationReview: vi.fn(() => ({ code: 'refused' as const, reason: 'stale-frame' as const })), keep: vi.fn(), dismissPreview: vi.fn(() => true),
      recoveryRequired: () => false, dispose: vi.fn(), sourceIsCurrent: () => true, audition: vi.fn(),
    } as unknown as CreativePartnerCandidateAdapterV1));

    const renderer = {
      invalidate: vi.fn(),
      deepColorReadbackSupported: () => false,
      captureCreativeNativeSnapshot: vi.fn(() => null),
      captureCompositeSample: vi.fn(() => ({ width: w, height: h, data: rgba })),
      captureCompositeSampleAsync: vi.fn(async () => ({ width: w, height: h, data: rgba })),
    } as unknown as Compositor;
    const environment = { document: doc, history: createHistoryState(), bridge: {} as LayerResourceBridge, renderer, documentEpoch: 0, contextGeneration: 1 };
    const ports: CreativePartnerCanvasDependenciesV1 = {
      readEnvironment: () => environment,
      previewTransientDocument: vi.fn(() => ({ code: 'stale' as const })),
      previewTransientResources: vi.fn(() => ({ code: 'unavailable' as const })),
      awaitDisplayedTransientFrame: vi.fn(async () => null),
      liveFrame: () => null,
      markDirty: vi.fn(),
      requestRegion: vi.fn(async () => null),
      previewRegion: vi.fn(),
      subscribeRuntimeInvalidation: () => () => undefined,
    };

    const session = createCreativePartnerCanvasSessionV1(ports);
    sessions.push(session);
    expect((await session.admitSource(doc)).code).toBe('admitted');
    session.client.dispatch({ type: 'submit', text: 'cut out the product', context: session.client.getView().inputContext });

    await vi.waitFor(() => {
      const view = session.client.getView();
      expect(view.execution).toBe('idle');
      expect(view.brief?.clauses.some(clause => clause.support === 'needs-target')).toBe(true);
    }, { timeout: 3000 });

    const view = session.client.getView();
    expect(mocked.segmentObject).toHaveBeenCalledOnce();
    expect(view.refusal).toBe('needs-target');
    expect(session.subjectBackground?.getFailure?.()).toBe(SUBJECT_BACKGROUND_REFUSAL_COPY['more-than-one-product']);
  });

  it('shares one cached cutout between Select Subject in the menu and Ask without recomputing', async () => {
    setSavedModelYes(true);
    const w = 128, h = 128;
    const finderMask = rectMask(w, h, 30, 24, 98, 104);
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      const c = finderMask[i] ? 55 : 225;
      rgba[i * 4] = c; rgba[i * 4 + 1] = c; rgba[i * 4 + 2] = c; rgba[i * 4 + 3] = 255;
    }

    mocked.computeSubjectCutout.mockResolvedValue(null);
    mocked.segmentObject.mockResolvedValue({ width: w, height: h, alpha: finderMask });

    const doc = createBlankDocument(w, h);
    useEditorStore.setState({ document: doc });
    const sourceFixture = { ...creativeAssignmentSourceFixtureV1(), documentId: doc.id, revision: doc.revision, width: w, height: h };
    const refusedAsync = async () => ({ code: 'refused' as const, reason: 'unsupported' as const });
    mocked.createAdapter.mockImplementation(async (_deps: CreativePartnerCandidateAdapterDependenciesV1): Promise<CreativePartnerCandidateAdapterV1> => ({
      inspectAcceptedRegion: vi.fn(), readOnlyKeptGraph: () => null, prepareManualDemonstration: vi.fn(refusedAsync), acceptManualDemonstration: vi.fn(refusedAsync),
      admitDraftGraph: vi.fn(refusedAsync), captureProviderImage: vi.fn(refusedAsync), captureComparison: vi.fn(refusedAsync), getSource: () => sourceFixture,
      getSubjectBackgroundCapability: () => ({ available: true, reasons: [] }),
      adoptLocalSubjectBackground: vi.fn(refusedAsync),
      isFrameCurrent: () => false, adoptRegion: vi.fn(refusedAsync), releaseRegion: vi.fn(), freezeProtection: vi.fn(refusedAsync), releaseProtection: vi.fn(() => false),
      native: { prepare: vi.fn(refusedAsync), show: vi.fn(refusedAsync), dismissPreview: vi.fn(() => true), release: vi.fn(), isCurrent: () => false },
      preparePublicationReview: vi.fn(() => ({ code: 'refused' as const, reason: 'stale-frame' as const })), keep: vi.fn(), dismissPreview: vi.fn(() => true),
      recoveryRequired: () => false, dispose: vi.fn(), sourceIsCurrent: () => true, audition: vi.fn(),
    } as unknown as CreativePartnerCandidateAdapterV1));

    const renderer = {
      invalidate: vi.fn(),
      getSourceRevision: () => 1,
      resources: { getTexture: () => true, getMaskGeneration: () => 0 },
      deepColorReadbackSupported: () => false,
      captureCreativeNativeSnapshot: vi.fn(() => null),
      captureCompositeSample: vi.fn(() => ({ width: w, height: h, data: rgba })),
      captureCompositeSampleAsync: vi.fn(async () => ({ width: w, height: h, data: rgba })),
    } as unknown as Compositor;

    // 1. Run Select > Subject from the menu: computes quick + object finder once and caches under shared key.
    const menuService = createCanvasSubjectSelection(() => renderer, () => false, vi.fn(), vi.fn());
    try {
      await expect(menuService.select('subject', 'replace')).resolves.toEqual({ status: 'applied' });
      expect(mocked.computeSubjectCutout).toHaveBeenCalledTimes(1);
      expect(mocked.segmentObject).toHaveBeenCalledTimes(1);

      // 2. Switch to Ask on the same photo: must reuse the cached cutout without running quick or finder again.
      const environment = { document: useEditorStore.getState().document!, history: createHistoryState(), bridge: {} as LayerResourceBridge, renderer, documentEpoch: 0, contextGeneration: 1 };
      const ports: CreativePartnerCanvasDependenciesV1 = {
        readEnvironment: () => environment,
        previewTransientDocument: vi.fn(() => ({ code: 'stale' as const })),
        previewTransientResources: vi.fn(() => ({ code: 'unavailable' as const })),
        awaitDisplayedTransientFrame: vi.fn(async () => null),
        liveFrame: () => null,
        markDirty: vi.fn(),
        requestRegion: vi.fn(async () => null),
        previewRegion: vi.fn(),
        subscribeRuntimeInvalidation: () => () => undefined,
      };
      const session = createCreativePartnerCanvasSessionV1(ports);
      sessions.push(session);
      expect((await session.admitSource(environment.document)).code).toBe('admitted');
      const status = await session.subjectBackground?.prepare();
      expect(status).toBe('ready');
      expect(mocked.computeSubjectCutout).toHaveBeenCalledTimes(1);
      expect(mocked.segmentObject).toHaveBeenCalledTimes(1);
    } finally {
      menuService.dispose();
    }
  });

  it('keeps clean object-finder masks from classical hue/outline overwrites and false doubt in finishFoundSubject', async () => {
    const w = 360, h = 240;
    const data = new Uint8Array(w * h * 4).fill(255);
    // Faint box spanning wider than the finder mask (like a lamp base + subtle studio shadow box)
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        const inObject = x >= 150 && x < 210 && y >= 60 && y < 170;
        const inShadowBox = x >= 130 && x < 230 && y >= 50 && y < 190;
        const c = inObject ? [60, 70, 90] : inShadowBox ? [232, 232, 231] : [248, 248, 247];
        data[i] = c[0]!; data[i + 1] = c[1]!; data[i + 2] = c[2]!;
      }
    }
    const finderMask = rectMask(w, h, 150, 60, 210, 170);
    const photo = { width: w, height: h, data };
    const ports = { preview: async () => photo, full: async () => photo, refine: async (seed: Uint8Array) => seed };

    const finished = await finishFoundSubject({ alpha: finderMask, unsure: false, fromObjectFinder: true }, w, h, ports);
    expect(finished?.unsure).toBe(false);
    // Must not overwrite with the wider shadow box.
    expect(finished?.alpha[180 * w + 140]).toBe(0);
    expect(finished?.alpha[115 * w + 180]).toBe(255);
  });
});
