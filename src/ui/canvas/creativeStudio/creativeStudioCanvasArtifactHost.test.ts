import { beforeEach, describe, expect, it, vi } from 'vitest';

import { consumeCreativeStudioSelectedIntentV1, releaseCreativeStudioSelectedMaterialV1 } from '@/automationRuntime/creativeStudioArtifactController';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { verifyStudioEvidencePackV1 } from '@/lib/automation/studio/evidence';
import { digestStudioSourcePixelsV1 } from '@/lib/automation/studio/prepareCandidate';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import type { HistoryState } from '@/state/history';

const fixture = vi.hoisted(() => ({
  png: new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWP4z8DwHwAFAAH/e+m+7wAAAABJRU5ErkJggg==', 'base64')),
  prepare: vi.fn(),
  consume: vi.fn(),
  verify: vi.fn(),
  encode: vi.fn(),
}));

vi.mock('@/lib/export/encode', () => ({
  encodePixelsToBlob: fixture.encode,
}));

vi.mock('@/lib/automation/studio/prepareCandidate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/automation/studio/prepareCandidate')>();
  return {
    ...actual,
    createStudioFontReadinessV1: vi.fn(async () => Object.freeze(Object.create(null))),
    prepareCreativeStudioCandidateV1: fixture.prepare,
    consumePreparedCreativeStudioCandidateV1: fixture.consume,
    verifyPreparedCreativeStudioCandidateSnapshotV1: fixture.verify,
  };
});

import {
  approveCreativeStudioCanvasReviewV1,
  claimCreativeStudioCanvasPublicationV1,
  createCreativeStudioCanvasArtifactReviewV1,
  markCreativeStudioCanvasEvidencePresentedV1,
  markCreativeStudioCanvasPreviewPresentedV1,
  prepareCreativeStudioCanvasPublicationV1,
  sealCreativeStudioCanvasPublicationV1,
  completeCreativeStudioCanvasPublicationV1,
  releaseCreativeStudioCanvasPublicationV1,
  releaseCreativeStudioCanvasReviewV1,
  studioEvidenceQaForV1,
  type CreativeStudioCanvasEnvironmentV1,
} from './creativeStudioCanvasArtifactHost';
import { CREATIVE_STUDIO_FONT_STACK_V1 } from '@/lib/automation/studio/prepareCandidate';

const brief = Object.freeze({
  version: 'creative-studio-v1',
  kind: 'creative-studio-brief',
  objective: 'Launch with clarity',
  audience: 'Independent designers',
  deliverable: 'Campaign poster',
  hierarchy: Object.freeze(['Launch with clarity', 'Built locally']),
  requiredCopy: Object.freeze(['Built locally']),
  constraints: Object.freeze([]),
  acceptanceCriteria: Object.freeze([]),
} as const);
const references = Object.freeze({ version: 'creative-studio-v1', kind: 'reference-board', references: Object.freeze([]) } as const);

function environmentFixture(sampleWidth = 1, sampleHeight = 1) {
  const source = createDocument({ id: 'source-doc', name: 'Source', width: 1, height: 1, layers: [] });
  const sourceLayers = source.layers;
  const history = { marker: 1 } as unknown as HistoryState;
  const resourceBridge = Object.freeze({ bridge: true });
  const sourcePixels = new Uint8Array([10, 20, 30, 255]);
  const samplePixels = new Uint8Array(sampleWidth * sampleHeight * 4).fill(255);
  const installLayerPixelsChecked = vi.fn(() => true);
  const disposeLayerResource = vi.fn();
  const captureCompositeSample = vi.fn(() => ({ width: sampleWidth, height: sampleHeight, data: samplePixels }));
  const compositor = {
    captureCompositeSample,
    captureDocumentResourceWitness: vi.fn(() => Object.freeze(Object.create(null))),
    captureLayerResourceWitness: vi.fn(() => Object.freeze(Object.create(null))),
    disposeLayerResource,
    documentResourceWitnessMatches: vi.fn(() => true),
    installLayerPixelsChecked,
    isContextLost: vi.fn(() => false),
    layerResourceAbsent: vi.fn(() => true),
    layerResourceMatches: vi.fn(() => true),
    layerResourceWitnessMatches: vi.fn(() => true),
    readCompositePixelsSrgb: vi.fn(() => ({ width: 1, height: 1, data: sourcePixels })),
  };
  const environment: CreativeStudioCanvasEnvironmentV1 = {
    document: source,
    history,
    resourceBridge,
    compositor,
    activeTabId: 'tab-source',
    documentReplacementEpoch: 4,
    canvasGeneration: 9,
  };
  return { source, sourceLayers, sourcePixels, environment, compositor, installLayerPixelsChecked, disposeLayerResource, captureCompositeSample };
}

describe('Creative Studio Canvas artifact host', () => {
  beforeEach(() => {
    fixture.encode.mockReset().mockImplementation(async () => new Blob([fixture.png], { type: 'image/png' }));
    fixture.consume.mockReset().mockImplementation(async (prepared) => prepared);
    fixture.verify.mockReset().mockImplementation(async (prepared) => prepared);
    fixture.prepare.mockReset().mockImplementation(async ({ compiled, source }: { readonly compiled: { readonly candidateDigest: string }; readonly source: { readonly width: number; readonly height: number; readonly pixels: Uint8Array } }) => {
      const layer = createRasterLayer({ id: `transient-${compiled.candidateDigest.slice(0, 8)}`, name: 'Transient', width: 1, height: 1 });
      return Object.freeze({
        document: createDocument({ id: `candidate-${compiled.candidateDigest.slice(0, 8)}`, name: 'Candidate', width: 1, height: 1, layers: [layer], layoutFrames: [] }),
        layers: Object.freeze([Object.freeze({ layer, pixels: new Uint8Array([255, 255, 255, 255]), width: 1, height: 1 })]),
        sourcePixelsDigest: await digestStudioSourcePixelsV1(source),
        materialization: compiled,
      });
    });
  });

  it('renders three strict local reviews and transfers cleanup without mutating the source', async () => {
    const value = environmentFixture();
    let current: CreativeStudioCanvasEnvironmentV1 | null = value.environment;
    let nextObjectUrl = 0;
    const createObjectUrl = vi.fn((_blob: Blob) => `blob:studio-${++nextObjectUrl}`);
    const revokeObjectUrl = vi.fn();
    const result = await createCreativeStudioCanvasArtifactReviewV1(
      { readEnvironment: () => current, createObjectUrl, revokeObjectUrl },
      { brief, brandPolicy: null, references },
    );
    expect(result.code).toBe('review-ready');
    if (result.code !== 'review-ready') return;
    expect(result.review.candidates).toHaveLength(3);
    expect(fixture.prepare).toHaveBeenCalledTimes(3);
    expect(value.installLayerPixelsChecked).toHaveBeenCalledTimes(3);
    expect(value.disposeLayerResource).toHaveBeenCalledTimes(3);
    expect(createObjectUrl).toHaveBeenCalledTimes(3);
    expect(value.source.layers).toBe(value.sourceLayers);
    expect(value.source.revision).toBe(1);

    for (const candidate of result.review.candidates) {
      expect(candidate.preview.objectUrl.startsWith('blob:')).toBe(true);
      expect(candidate.artifact.previewDigest).toBe(await sha256Bytes(fixture.png, { domain: 'creative-studio-preview-v1' }));
      await expect(verifyStudioEvidencePackV1(candidate.evidence)).resolves.not.toBeNull();
    }

    const selected = result.review.candidates[1];
    expect(markCreativeStudioCanvasPreviewPresentedV1(result.review.handle, selected.candidateDigest, { currentSrc: selected.preview.objectUrl, naturalWidth: 1, naturalHeight: 1 })).toBe(true);
    expect(markCreativeStudioCanvasEvidencePresentedV1(result.review.handle, selected.candidateDigest, selected.evidence.digest)).toBe(true);
    const approval = await approveCreativeStudioCanvasReviewV1(result.review.handle, selected.candidateDigest, 'Reviewed exact local preview');
    expect(approval.code).toBe('selected');
    if (approval.code !== 'selected') return;
    const material = consumeCreativeStudioSelectedIntentV1(approval.intent);
    expect(material?.artifact.candidateDigest).toBe(selected.candidateDigest);
    expect(releaseCreativeStudioCanvasReviewV1(result.review.handle)).toBe(false);
    expect(material && releaseCreativeStudioSelectedMaterialV1(material)).toBe(true);
    expect(revokeObjectUrl.mock.calls.map(([url]) => url)).toEqual(['blob:studio-1', 'blob:studio-2', 'blob:studio-3']);
    current = null;
  });

  it('keeps a selected source exact while rendering three selection-free transient candidates', async () => {
    const value = environmentFixture();
    const selection = createSelectionFromMask(1, 1, new Float32Array([0.75]), 2);
    value.source.selection = selection;
    const originalBytes = new Float32Array(selection.data);
    const result = await createCreativeStudioCanvasArtifactReviewV1(
      {
        readEnvironment: () => value.environment,
        createObjectUrl: vi.fn((_blob: Blob) => `blob:studio-${crypto.randomUUID()}`),
        revokeObjectUrl: vi.fn(),
      },
      { brief, brandPolicy: null, references },
    );
    expect(result.code).toBe('review-ready');
    expect(value.source.selection).toBe(selection);
    expect(Array.from(selection.data)).toEqual(Array.from(originalBytes));
    expect(fixture.prepare).toHaveBeenCalledTimes(3);
    expect(value.compositor.documentResourceWitnessMatches).toHaveBeenCalled();
    if (result.code === 'review-ready') expect(releaseCreativeStudioCanvasReviewV1(result.review.handle)).toBe(true);
  });

  it('re-prepares one selected review behind a one-use publication claim and canonical receipt', async () => {
    const value = environmentFixture();
    const revokeObjectUrl = vi.fn();
    const dependencies = {
      readEnvironment: () => value.environment,
      createObjectUrl: vi.fn((_blob: Blob) => `blob:studio-${crypto.randomUUID()}`),
      revokeObjectUrl,
    };
    const result = await createCreativeStudioCanvasArtifactReviewV1(dependencies, { brief, brandPolicy: null, references });
    expect(result.code).toBe('review-ready');
    if (result.code !== 'review-ready') return;
    const selected = result.review.candidates[0]!;
    expect(markCreativeStudioCanvasPreviewPresentedV1(result.review.handle, selected.candidateDigest, {
      currentSrc: selected.preview.objectUrl,
      naturalWidth: 1,
      naturalHeight: 1,
    })).toBe(true);
    expect(markCreativeStudioCanvasEvidencePresentedV1(result.review.handle, selected.candidateDigest, selected.evidence.digest)).toBe(true);
    const approval = await approveCreativeStudioCanvasReviewV1(result.review.handle, selected.candidateDigest, 'Reviewed exact local preview');
    expect(approval.code).toBe('selected');
    if (approval.code !== 'selected') return;

    const prepared = await prepareCreativeStudioCanvasPublicationV1(dependencies, approval.intent);
    expect(prepared.code).toBe('prepared');
    if (prepared.code !== 'prepared') return;
    expect(consumeCreativeStudioSelectedIntentV1(approval.intent)).toBeNull();
    const claimed = claimCreativeStudioCanvasPublicationV1(prepared.capability);
    expect(claimed).not.toBeNull();
    expect(claimed).toMatchObject({ document: expect.any(Object), layers: expect.any(Array) });
    expect(claimed && 'receipt' in claimed).toBe(false);
    expect(claimed && 'session' in claimed).toBe(false);
    expect(claimCreativeStudioCanvasPublicationV1(prepared.capability)).toBeNull();
    expect(sealCreativeStudioCanvasPublicationV1(prepared.capability, 'unpublished-tab')).toBe(false);
    expect(completeCreativeStudioCanvasPublicationV1(prepared.capability)).toBeNull();
    expect(releaseCreativeStudioCanvasPublicationV1(prepared.capability)).toBe(true);
    expect(releaseCreativeStudioCanvasPublicationV1(prepared.capability)).toBe(false);
    expect(revokeObjectUrl).toHaveBeenCalledTimes(3);
  });

  it('rejects publication when fresh prepared bytes differ from the exact reviewed preview', async () => {
    const value = environmentFixture();
    const dependencies = {
      readEnvironment: () => value.environment,
      createObjectUrl: vi.fn((_blob: Blob) => `blob:studio-${crypto.randomUUID()}`),
      revokeObjectUrl: vi.fn(),
    };
    const result = await createCreativeStudioCanvasArtifactReviewV1(dependencies, { brief, brandPolicy: null, references });
    expect(result.code).toBe('review-ready');
    if (result.code !== 'review-ready') return;
    const selected = result.review.candidates[0]!;
    expect(markCreativeStudioCanvasPreviewPresentedV1(result.review.handle, selected.candidateDigest, {
      currentSrc: selected.preview.objectUrl,
      naturalWidth: 1,
      naturalHeight: 1,
    })).toBe(true);
    expect(markCreativeStudioCanvasEvidencePresentedV1(result.review.handle, selected.candidateDigest, selected.evidence.digest)).toBe(true);
    const approval = await approveCreativeStudioCanvasReviewV1(result.review.handle, selected.candidateDigest, 'Reviewed exact local preview');
    expect(approval.code).toBe('selected');
    if (approval.code !== 'selected') return;

    const reviewedPrepare = fixture.prepare.getMockImplementation();
    fixture.prepare.mockImplementation(async (input) => {
      const prepared = await reviewedPrepare!(input);
      const first = prepared!.layers[0]!;
      return Object.freeze({
        ...prepared!,
        layers: Object.freeze([Object.freeze({ ...first, pixels: new Uint8Array([0, 1, 2, 255]) })]),
      });
    });

    await expect(prepareCreativeStudioCanvasPublicationV1(dependencies, approval.intent)).resolves.toMatchObject({
      code: 'preparation-failed',
    });
    expect(value.installLayerPixelsChecked).toHaveBeenCalledTimes(3);
    expect(value.disposeLayerResource).toHaveBeenCalledTimes(3);
  });

  it.each(['model', 'history', 'resource', 'selection-bytes'] as const)(
    'rejects in-place source %s drift during asynchronous publication preparation',
    async (drift) => {
      const value = environmentFixture();
      if (drift === 'selection-bytes') {
        value.source.selection = createSelectionFromMask(1, 1, new Float32Array([0.25]));
      }
      const dependencies = {
        readEnvironment: () => value.environment,
        createObjectUrl: vi.fn((_blob: Blob) => `blob:studio-${crypto.randomUUID()}`),
        revokeObjectUrl: vi.fn(),
      };
      const result = await createCreativeStudioCanvasArtifactReviewV1(dependencies, { brief, brandPolicy: null, references });
      expect(result.code).toBe('review-ready');
      if (result.code !== 'review-ready') return;
      const selected = result.review.candidates[0]!;
      expect(markCreativeStudioCanvasPreviewPresentedV1(result.review.handle, selected.candidateDigest, {
        currentSrc: selected.preview.objectUrl,
        naturalWidth: 1,
        naturalHeight: 1,
      })).toBe(true);
      expect(markCreativeStudioCanvasEvidencePresentedV1(result.review.handle, selected.candidateDigest, selected.evidence.digest)).toBe(true);
      const approval = await approveCreativeStudioCanvasReviewV1(result.review.handle, selected.candidateDigest, 'Reviewed exact local preview');
      expect(approval.code).toBe('selected');
      if (approval.code !== 'selected') return;

      const normalPrepare = fixture.prepare.getMockImplementation();
      let resume!: () => void;
      let started!: () => void;
      const preparationStarted = new Promise<void>((resolve) => { started = resolve; });
      const preparationResume = new Promise<void>((resolve) => { resume = resolve; });
      fixture.prepare.mockImplementationOnce(async (input) => {
        started();
        await preparationResume;
        return normalPrepare!(input);
      });
      const pending = prepareCreativeStudioCanvasPublicationV1(dependencies, approval.intent);
      await preparationStarted;
      if (drift === 'model') value.source.name = 'Mutated without revision';
      if (drift === 'history') (value.environment.history as unknown as { marker: number }).marker = 2;
      if (drift === 'resource') value.compositor.documentResourceWitnessMatches.mockReturnValue(false);
      if (drift === 'selection-bytes') value.source.selection!.data[0] = 0.75;
      resume();

      await expect(pending).resolves.toMatchObject({ code: 'source-stale' });
      expect(claimCreativeStudioCanvasPublicationV1(Object.freeze(Object.create(null)))).toBeNull();
    },
  );

  it('admits only one concurrent publication preparation for the same selected intent', async () => {
    const value = environmentFixture();
    const dependencies = {
      readEnvironment: () => value.environment,
      createObjectUrl: vi.fn((_blob: Blob) => `blob:studio-${crypto.randomUUID()}`),
      revokeObjectUrl: vi.fn(),
    };
    const result = await createCreativeStudioCanvasArtifactReviewV1(dependencies, { brief, brandPolicy: null, references });
    expect(result.code).toBe('review-ready');
    if (result.code !== 'review-ready') return;
    const selected = result.review.candidates[0]!;
    expect(markCreativeStudioCanvasPreviewPresentedV1(result.review.handle, selected.candidateDigest, {
      currentSrc: selected.preview.objectUrl,
      naturalWidth: 1,
      naturalHeight: 1,
    })).toBe(true);
    expect(markCreativeStudioCanvasEvidencePresentedV1(result.review.handle, selected.candidateDigest, selected.evidence.digest)).toBe(true);
    const approval = await approveCreativeStudioCanvasReviewV1(result.review.handle, selected.candidateDigest, 'Reviewed exact local preview');
    expect(approval.code).toBe('selected');
    if (approval.code !== 'selected') return;

    const attempts = await Promise.all([
      prepareCreativeStudioCanvasPublicationV1(dependencies, approval.intent),
      prepareCreativeStudioCanvasPublicationV1(dependencies, approval.intent),
    ]);
    expect(attempts.map((attempt) => attempt.code).sort()).toEqual(['invalid-intent', 'prepared']);
    const prepared = attempts.find((attempt) => attempt.code === 'prepared');
    expect(prepared?.code).toBe('prepared');
    if (prepared?.code !== 'prepared') return;
    expect(claimCreativeStudioCanvasPublicationV1(prepared.capability)).not.toBeNull();
    expect(releaseCreativeStudioCanvasPublicationV1(prepared.capability)).toBe(true);
  });

  it('rejects dimension-mismatched PNG evidence and disposes every transient install', async () => {
    const value = environmentFixture(2, 1);
    const createObjectUrl = vi.fn(() => 'blob:must-not-exist');
    const result = await createCreativeStudioCanvasArtifactReviewV1(
      { readEnvironment: () => value.environment, createObjectUrl, revokeObjectUrl: vi.fn() },
      { brief, brandPolicy: null, references },
    );
    expect(result.code).toBe('render-failed');
    expect(value.installLayerPixelsChecked).toHaveBeenCalledOnce();
    expect(value.disposeLayerResource).toHaveBeenCalledOnce();
    expect(createObjectUrl).not.toHaveBeenCalled();
  });

  it('fails closed after source drift during readback and still disposes transient resources', async () => {
    const value = environmentFixture();
    value.captureCompositeSample.mockImplementationOnce(() => {
      value.source.revision += 1;
      return { width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) };
    });
    const createObjectUrl = vi.fn(() => 'blob:must-not-exist');
    const result = await createCreativeStudioCanvasArtifactReviewV1(
      { readEnvironment: () => value.environment, createObjectUrl, revokeObjectUrl: vi.fn() },
      { brief, brandPolicy: null, references },
    );
    expect(['source-stale', 'render-failed']).toContain(result.code);
    expect(value.disposeLayerResource).toHaveBeenCalledOnce();
    expect(createObjectUrl).not.toHaveBeenCalled();
  });

  it('quarantines only the uncertain compositor generation and invalidates an already selected intent', async () => {
    const value = environmentFixture();
    const dependencies = {
      readEnvironment: () => value.environment,
      createObjectUrl: vi.fn((_blob: Blob) => `blob:studio-${crypto.randomUUID()}`),
      revokeObjectUrl: vi.fn(),
    };
    const initial = await createCreativeStudioCanvasArtifactReviewV1(dependencies, { brief, brandPolicy: null, references });
    expect(initial.code).toBe('review-ready');
    if (initial.code !== 'review-ready') return;
    const selected = initial.review.candidates[0]!;
    expect(markCreativeStudioCanvasPreviewPresentedV1(initial.review.handle, selected.candidateDigest, {
      currentSrc: selected.preview.objectUrl, naturalWidth: 1, naturalHeight: 1,
    })).toBe(true);
    expect(markCreativeStudioCanvasEvidencePresentedV1(initial.review.handle, selected.candidateDigest, selected.evidence.digest)).toBe(true);
    const approval = await approveCreativeStudioCanvasReviewV1(initial.review.handle, selected.candidateDigest, 'Reviewed exact local preview');
    expect(approval.code).toBe('selected');
    if (approval.code !== 'selected') return;

    value.disposeLayerResource.mockImplementationOnce(() => { throw new Error('framebuffer disposal failed'); });
    await expect(createCreativeStudioCanvasArtifactReviewV1(dependencies, { brief, brandPolicy: null, references })).resolves.toEqual({ code: 'studio-render-recovery-required' });
    expect(value.compositor.layerResourceAbsent).toHaveBeenCalled();
    await expect(prepareCreativeStudioCanvasPublicationV1(dependencies, approval.intent)).resolves.toEqual({ code: 'invalid-intent' });
    expect(claimCreativeStudioCanvasPublicationV1({})).toBeNull();

    const recovered = environmentFixture();
    await expect(createCreativeStudioCanvasArtifactReviewV1({
      readEnvironment: () => recovered.environment,
      createObjectUrl: vi.fn(() => 'blob:recovered'),
      revokeObjectUrl: vi.fn(),
    }, { brief, brandPolicy: null, references })).resolves.toMatchObject({ code: 'review-ready' });
  });

  it('refuses duplicate or occupied transient layer ids before any install, disposal, or quarantine', async () => {
    const value = environmentFixture();
    const normalPrepare = fixture.prepare.getMockImplementation();
    fixture.prepare.mockImplementationOnce(async (input) => {
      const prepared = await normalPrepare!(input);
      const first = prepared!.layers[0]!;
      return Object.freeze({ ...prepared!, layers: Object.freeze([first, first]) });
    });
    await expect(createCreativeStudioCanvasArtifactReviewV1({
      readEnvironment: () => value.environment,
      createObjectUrl: vi.fn(() => 'blob:must-not-exist'),
      revokeObjectUrl: vi.fn(),
    }, { brief, brandPolicy: null, references })).resolves.toEqual({ code: 'render-failed' });
    expect(value.installLayerPixelsChecked).not.toHaveBeenCalled();
    expect(value.disposeLayerResource).not.toHaveBeenCalled();
    expect(value.compositor.layerResourceAbsent).not.toHaveBeenCalled();
  });

  it('refuses an occupied preflight without poisoning a compositor that can later render', async () => {
    const value = environmentFixture();
    value.compositor.layerResourceAbsent.mockReturnValueOnce(false);
    const dependencies = {
      readEnvironment: () => value.environment,
      createObjectUrl: vi.fn(() => 'blob:studio'),
      revokeObjectUrl: vi.fn(),
    };
    await expect(createCreativeStudioCanvasArtifactReviewV1(dependencies, { brief, brandPolicy: null, references }))
      .resolves.toEqual({ code: 'render-failed' });
    expect(value.installLayerPixelsChecked).not.toHaveBeenCalled();
    expect(value.disposeLayerResource).not.toHaveBeenCalled();
    await expect(createCreativeStudioCanvasArtifactReviewV1(dependencies, { brief, brandPolicy: null, references }))
      .resolves.toMatchObject({ code: 'review-ready' });
  });

  it('quarantines when an absence probe throws after ownership has been established', async () => {
    const value = environmentFixture();
    value.compositor.layerResourceAbsent.mockImplementationOnce(() => true).mockImplementationOnce(() => { throw new Error('absence probe failed'); });
    await expect(createCreativeStudioCanvasArtifactReviewV1({
      readEnvironment: () => value.environment,
      createObjectUrl: vi.fn(() => 'blob:must-not-exist'),
      revokeObjectUrl: vi.fn(),
    }, { brief, brandPolicy: null, references })).resolves.toEqual({ code: 'studio-render-recovery-required' });
    expect(value.installLayerPixelsChecked).toHaveBeenCalledOnce();
    expect(value.disposeLayerResource).toHaveBeenCalledOnce();
  });

  it('quarantines a throwing checked install after claiming that transient id', async () => {
    const value = environmentFixture();
    value.installLayerPixelsChecked.mockImplementationOnce(() => { throw new Error('texture upload failed'); });
    await expect(createCreativeStudioCanvasArtifactReviewV1({
      readEnvironment: () => value.environment,
      createObjectUrl: vi.fn(() => 'blob:must-not-exist'),
      revokeObjectUrl: vi.fn(),
    }, { brief, brandPolicy: null, references })).resolves.toEqual({ code: 'studio-render-recovery-required' });
    expect(value.disposeLayerResource).toHaveBeenCalledOnce();
    expect(value.compositor.layerResourceAbsent).toHaveBeenCalledTimes(2);
  });

  it.each(['sourcePixelsDigest', 'materializationDigest', 'canvas'] as const)(
    'rejects a mismatched prepared %s witness before installing resources',
    async (mismatch) => {
      const value = environmentFixture();
      const normalPrepare = fixture.prepare.getMockImplementation();
      fixture.consume.mockResolvedValueOnce(null);
      fixture.prepare.mockImplementationOnce(async (input) => {
        const prepared = await normalPrepare!(input);
        if (mismatch === 'sourcePixelsDigest') return Object.freeze({ ...prepared!, sourcePixelsDigest: 'f'.repeat(64) });
        if (mismatch === 'materializationDigest') return Object.freeze({ ...prepared!, materialization: Object.freeze({ ...prepared!.materialization, materializationDigest: 'e'.repeat(64) }) });
        return Object.freeze({ ...prepared!, document: createDocument({ id: 'wrong-size', name: 'Wrong', width: 2, height: 1, layers: prepared!.document.layers, layoutFrames: [] }) });
      });
      const result = await createCreativeStudioCanvasArtifactReviewV1(
        { readEnvironment: () => value.environment, createObjectUrl: vi.fn(() => 'blob:must-not-exist'), revokeObjectUrl: vi.fn() },
        { brief, brandPolicy: null, references },
      );
      expect(result.code).toBe('render-failed');
      expect(value.installLayerPixelsChecked).not.toHaveBeenCalled();
      expect(value.disposeLayerResource).not.toHaveBeenCalled();
    },
  );
});

/**
 * The QA verdict the evidence pack carries.
 *
 * This function used to return `text: pass`, `palette: pass` and `font: pass`
 * as literals: three verdicts about checks that never ran, shipped inside a
 * record whose entire purpose is to be believed. These tests exist so that
 * cannot come back — every `pass` below is one a measurement produced, and the
 * two classes that still cannot be measured say so out loud.
 */
describe('studio evidence QA', () => {
  const textStep = (x: number, y: number, width: number, height: number) => ({
    kind: 'add-editable-text-slot' as const, frame: { x, y, width, height },
  });
  const compiledWith = (...steps: ReturnType<typeof textStep>[]) =>
    ({ steps }) as unknown as Parameters<typeof studioEvidenceQaForV1>[0];

  /** A `width`x`height` sRGB field, with one rectangle painted in `ink`. */
  const renderWith = (
    width: number, height: number, ground: readonly [number, number, number],
    ink: readonly [number, number, number] | null,
    box: Readonly<{ x: number; y: number; w: number; h: number }> | null,
  ) => {
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let index = 0; index < width * height; index += 1) {
      const px = index % width;
      const py = Math.floor(index / width);
      const inside = ink && box && px >= box.x && px < box.x + box.w && py >= box.y && py < box.y + box.h;
      const [r, g, b] = inside && ink ? ink : ground;
      rgba[index * 4] = r; rgba[index * 4 + 1] = g; rgba[index * 4 + 2] = b; rgba[index * 4 + 3] = 255;
    }
    return { width, height, rgba };
  };

  const classOf = (qa: ReturnType<typeof studioEvidenceQaForV1>, id: string) =>
    qa.classes.find((entry) => entry.id === id)!;

  const brandWith = (fonts: readonly string[]) => ({
    version: 'creative-studio-v1' as const, kind: 'brand-policy' as const,
    summary: 'Test brand', allowedColors: ['#112233'] as readonly string[],
    allowedFontFamilies: fonts, rules: [] as readonly string[],
  }) as unknown as Parameters<typeof studioEvidenceQaForV1>[2];

  /**
   * Palette stays unmeasurable on purpose, and the reason is worth pinning so
   * nobody "fixes" it into a tautology: `colorFor` resolves `brand-primary` to
   * `brand.allowedColors[0]`, so checking the resolved colour against that same
   * list compares a value to where it was just read from. It cannot fail, which
   * makes a `pass` there meaningless.
   */
  it('never claims a palette verdict, because V1 reads the colour from the list it would check', () => {
    const withBrand = studioEvidenceQaForV1(compiledWith(textStep(1_000, 1_000, 8_000, 8_000)),
      renderWith(40, 40, [255, 255, 255], [0, 0, 0], { x: 4, y: 4, w: 32, h: 32 }),
      brandWith([CREATIVE_STUDIO_FONT_STACK_V1]));

    expect(classOf(withBrand, 'palette')).toMatchObject({ complete: false, status: 'unmeasurable' });
  });

  it('measures font conformance against the brand the operator actually supplied', () => {
    const render = renderWith(40, 40, [255, 255, 255], [0, 0, 0], { x: 4, y: 4, w: 32, h: 32 });
    const step = compiledWith(textStep(1_000, 1_000, 8_000, 8_000));

    // A brand that permits the stack the preparer paints.
    expect(classOf(studioEvidenceQaForV1(step, render, brandWith([CREATIVE_STUDIO_FONT_STACK_V1])), 'font'))
      .toMatchObject({ complete: true, status: 'pass' });

    // ...and one that does not. This is the direction that proves the check is
    // a check: a brand demanding its own face gets told the render ignored it.
    expect(classOf(studioEvidenceQaForV1(step, render, brandWith(['Sofia Pro, sans-serif'])), 'font'))
      .toMatchObject({ complete: true, status: 'warn' });
  });

  it('cannot measure font against no brand at all', () => {
    const qa = studioEvidenceQaForV1(compiledWith(textStep(1_000, 1_000, 8_000, 8_000)),
      renderWith(40, 40, [255, 255, 255], [0, 0, 0], { x: 4, y: 4, w: 32, h: 32 }), null);

    expect(classOf(qa, 'font')).toMatchObject({ complete: false, status: 'unmeasurable' });
  });

  it('measures real contrast and passes black type on white', () => {
    const qa = studioEvidenceQaForV1(compiledWith(textStep(1_000, 1_000, 8_000, 8_000)),
      renderWith(40, 40, [255, 255, 255], [0, 0, 0], { x: 6, y: 6, w: 28, h: 28 }));

    // 21:1, comfortably past the 4.5:1 body minimum.
    expect(classOf(qa, 'contrast')).toMatchObject({ complete: true, status: 'pass' });
    expect(classOf(qa, 'text')).toMatchObject({ complete: true, status: 'pass' });
  });

  it('warns on type that does not clear the body minimum', () => {
    // #949494 on #ffffff is about 3.0:1 — legible-ish, and below 4.5:1.
    const qa = studioEvidenceQaForV1(compiledWith(textStep(1_000, 1_000, 8_000, 8_000)),
      renderWith(40, 40, [255, 255, 255], [148, 148, 148], { x: 6, y: 6, w: 28, h: 28 }));

    expect(classOf(qa, 'contrast')).toMatchObject({ complete: true, status: 'warn' });
  });

  it('refuses to call an empty text slot a clean render', () => {
    // Uniform ground: nothing was painted where type was supposed to be.
    const qa = studioEvidenceQaForV1(compiledWith(textStep(1_000, 1_000, 8_000, 8_000)),
      renderWith(40, 40, [255, 255, 255], null, null));

    expect(classOf(qa, 'text')).toMatchObject({ complete: true, status: 'warn' });
    // ...and with no ink there is nothing whose contrast could be measured.
    expect(classOf(qa, 'contrast')).toMatchObject({ complete: false, status: 'unmeasurable' });
  });

  it('says unmeasurable rather than pass when there is no render at all', () => {
    const qa = studioEvidenceQaForV1(compiledWith(textStep(1_000, 1_000, 8_000, 8_000)), null);

    expect(classOf(qa, 'text')).toMatchObject({ complete: false, status: 'unmeasurable' });
    expect(classOf(qa, 'contrast')).toMatchObject({ complete: false, status: 'unmeasurable' });
  });

  it('still reports the geometric safe-area check it always could', () => {
    const outside = studioEvidenceQaForV1(compiledWith(textStep(0, 0, 9_000, 9_000)), null);
    expect(classOf(outside, 'safe-area')).toMatchObject({ complete: false, status: 'warn' });

    const inside = studioEvidenceQaForV1(compiledWith(textStep(1_000, 1_000, 8_000, 8_000)), null);
    expect(classOf(inside, 'safe-area')).toMatchObject({ complete: true, status: 'pass' });
  });
});
