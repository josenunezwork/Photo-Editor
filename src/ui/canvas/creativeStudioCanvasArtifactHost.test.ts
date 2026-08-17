import { beforeEach, describe, expect, it, vi } from 'vitest';

import { consumeCreativeStudioSelectedIntentV1, releaseCreativeStudioSelectedMaterialV1 } from '@/app/creativeStudioArtifactController';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { verifyStudioEvidencePackV1 } from '@/lib/automation/studio/evidence';
import { digestStudioSourcePixelsV1 } from '@/lib/automation/studio/prepareCandidate';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { HistoryState } from '@/state/history';

const fixture = vi.hoisted(() => ({
  png: new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWP4z8DwHwAFAAH/e+m+7wAAAABJRU5ErkJggg==', 'base64')),
  prepare: vi.fn(),
  consume: vi.fn(),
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
  };
});

import {
  approveCreativeStudioCanvasReviewV1,
  createCreativeStudioCanvasArtifactReviewV1,
  markCreativeStudioCanvasEvidencePresentedV1,
  markCreativeStudioCanvasPreviewPresentedV1,
  releaseCreativeStudioCanvasReviewV1,
  type CreativeStudioCanvasEnvironmentV1,
} from './creativeStudioCanvasArtifactHost';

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
  const history = Object.freeze({ history: true }) as unknown as HistoryState;
  const resourceBridge = Object.freeze({ bridge: true });
  const sourcePixels = new Uint8Array([10, 20, 30, 255]);
  const samplePixels = new Uint8Array(sampleWidth * sampleHeight * 4).fill(255);
  const installLayerPixelsChecked = vi.fn(() => true);
  const disposeLayerResource = vi.fn();
  const captureCompositeSample = vi.fn(() => ({ width: sampleWidth, height: sampleHeight, data: samplePixels }));
  const compositor = {
    captureCompositeSample,
    disposeLayerResource,
    installLayerPixelsChecked,
    isContextLost: vi.fn(() => false),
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
