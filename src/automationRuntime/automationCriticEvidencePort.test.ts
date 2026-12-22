import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentCheckpointDiffResultV1 } from '@/lib/automation/agent/agentObservationContractV2';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { AutomationCriticEvidenceIdentityV1 } from '@/lib/automation/recipe/runtime';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions, PrivateCheckpointBaselineHandleV1 } from '@/ui/canvas/CanvasActionsContext';

import { createCriticEvidencePort } from './useAutomationRuntime';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import {
  digestCreativeStudioArtifactV1,
  type StudioDigest,
  type StudioRuntimeSourceV1,
} from '@/lib/automation/studio/contracts';
import type { StudioEvidencePackV1 } from '@/lib/automation/studio/evidence';
import {
  approveCreativeStudioReviewV1,
  consumeCreativeStudioSelectedIntentV1,
  createCreativeStudioArtifactReviewV1,
  creativeStudioReviewCanvasSizeV1,
  markCreativeStudioEvidencePresentedV1,
  markCreativeStudioPreviewPresentedV1,
  releaseCreativeStudioReviewV1,
  releaseCreativeStudioSelectedMaterialV1,
  type CreativeStudioArtifactHostV1,
  type CreativeStudioCapturedSourceV1,
  type CreativeStudioHostCandidateReviewV1,
} from './creativeStudioArtifactController';

const DIFF: AgentCheckpointDiffResultV1 = {
  algorithm: 'srgb8-rgba-absolute-v1',
  baselinePreviewDigest: 'a'.repeat(64),
  baselineRevision: 3,
  documentHeight: 32,
  documentWidth: 32,
  metrics: { 'changed-pixel-coverage': 5000, 'mean-delta-e': 500 },
  previewDigest: 'b'.repeat(64),
  samplerVersion: 'automation-critic-evidence-v1',
  scope: 'document',
  version: 'checkpoint-diff-v1',
} as unknown as AgentCheckpointDiffResultV1;

function inspection(digest: string): AgentImageInspectionV1 {
  return Object.freeze({
    digest,
    metrics: Object.freeze({ clipping: Object.freeze({ highlights: 0, shadows: 0 }) }),
    sampleCount: 512,
    scope: 'document' as const,
    version: 'agent-image-inspection-v1' as const,
  });
}

function identity(revision: number): AutomationCriticEvidenceIdentityV1 {
  return {
    documentId: useEditorStore.getState().document?.id ?? 'missing',
    documentRevision: revision,
    leaseId: 'lease-1',
    metrics: ['clipping'],
  };
}

function actionsMock(overrides: Partial<CanvasActions> = {}) {
  const handle = Object.freeze(Object.create(null)) as PrivateCheckpointBaselineHandleV1;
  const digests: string[] = [];
  const released: PrivateCheckpointBaselineHandleV1[] = [];
  const capture = vi.fn(async (request: { previewDigest: string; mode: string }) => {
    digests.push(`${request.mode}:${request.previewDigest}`);
    return handle;
  });
  const diff = vi.fn(async (given: PrivateCheckpointBaselineHandleV1, request: { previewDigest: string; mode: string }) => {
    digests.push(`${request.mode}:${request.previewDigest}`);
    return given === handle ? DIFF : null;
  });
  const release = vi.fn((given: PrivateCheckpointBaselineHandleV1) => { released.push(given); });
  const inspectImage = vi.fn(async () => inspection('a'.repeat(64)));
  const actions = {
    capturePrivateCheckpointBaseline: capture,
    diffPrivateCheckpoint: diff,
    inspectImage,
    releasePrivateCheckpointBaseline: release,
    ...overrides,
  } as unknown as CanvasActions;
  return { actions, capture, diff, digests, handle, inspectImage, release, released };
}

describe('the production critic evidence port (cr8c)', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.getState().setDocument(createBlankDocument(32, 32, 'Jobs target'));
  });

  it('serves a real ΔE receipt through a baseline it owns privately', async () => {
    const revision = useEditorStore.getState().document?.revision ?? 0;
    const mock = actionsMock();
    const port = createCriticEvidencePort(mock.actions);

    const token = await port.begin(identity(revision));
    expect(token).not.toBeNull();
    const result = await port.finish(token!, identity(revision));

    expect(result?.diff).toBe(DIFF);
    expect(result?.before).not.toBeNull();
    expect(result?.after).not.toBeNull();
    // This target owns the baseline it later consumes.
    expect(mock.capture).toHaveBeenCalledOnce();
    expect(mock.diff).toHaveBeenCalledOnce();
    expect(mock.diff.mock.calls[0]?.[0]).toBe(mock.handle);
    expect(mock.digests).toEqual([`capture:${'a'.repeat(64)}`, `diff:${'a'.repeat(64)}`]);
  });

  it('degrades to diff: null when no private capability is available', async () => {
    const revision = useEditorStore.getState().document?.revision ?? 0;
    const mock = actionsMock({
      capturePrivateCheckpointBaseline: (async () => null) as CanvasActions['capturePrivateCheckpointBaseline'],
    });
    const port = createCriticEvidencePort(mock.actions);

    const token = await port.begin(identity(revision));
    const result = await port.finish(token!, identity(revision));

    // The before/after pair still lands, so six critics still measure.
    expect(result?.before).not.toBeNull();
    expect(result?.after).not.toBeNull();
    expect(result?.diff).toBeNull();
    expect(mock.diff).not.toHaveBeenCalled();
  });

  it('releases the capability rather than leaking it when the identity drifts', async () => {
    const revision = useEditorStore.getState().document?.revision ?? 0;
    const mock = actionsMock();
    const port = createCriticEvidencePort(mock.actions);

    const token = await port.begin(identity(revision));
    const result = await port.finish(token!, { ...identity(revision), leaseId: 'a-different-lease' });

    expect(result).toBeNull();
    expect(mock.released).toEqual([mock.handle]);
  });

  it('releases the capability on revoke, and the token is one-use', async () => {
    const revision = useEditorStore.getState().document?.revision ?? 0;
    const mock = actionsMock();
    const port = createCriticEvidencePort(mock.actions);

    const token = await port.begin(identity(revision));
    port.revoke(token!);
    expect(mock.released).toEqual([mock.handle]);
    expect(await port.finish(token!, identity(revision))).toBeNull();
  });

  it('a consumed token cannot be replayed onto a second target', async () => {
    const revision = useEditorStore.getState().document?.revision ?? 0;
    const mock = actionsMock();
    const port = createCriticEvidencePort(mock.actions);

    const token = await port.begin(identity(revision));
    expect(await port.finish(token!, identity(revision))).not.toBeNull();
    expect(await port.finish(token!, identity(revision))).toBeNull();
    expect(mock.diff).toHaveBeenCalledOnce();
  });

  it('captures nothing when the store document is not the identity it was asked about', async () => {
    const mock = actionsMock();
    const port = createCriticEvidencePort(mock.actions);

    // A revision the live store does not carry: the inspection itself refuses.
    expect(await port.begin({ ...identity(999), documentId: 'another-document' })).toBeNull();
    expect(mock.capture).not.toHaveBeenCalled();
  });
});

describe('creativeStudioArtifactController', () => {
  const d = (value: string): StudioDigest => value.repeat(64) as StudioDigest;
  const brief = Object.freeze({
    version: 'creative-studio-v1', kind: 'creative-studio-brief', objective: 'Launch with clarity', audience: 'Independent designers', deliverable: 'Campaign poster', hierarchy: ['Launch with clarity'], requiredCopy: ['Built locally'], constraints: ['Keep the source unchanged'], acceptanceCriteria: ['Required copy remains editable'],
  } as const);
  const brand = Object.freeze({
    version: 'creative-studio-v1', kind: 'brand-policy', summary: 'System palette', allowedColors: ['#ececf0', '#245fc7'], allowedFontFamilies: ['Inter, system-ui, sans-serif'], rules: ['Use only reviewed colors'],
  } as const);
  const references = Object.freeze({ version: 'creative-studio-v1', kind: 'reference-board', references: Object.freeze([]) } as const);

  async function evidenceFor(input: Readonly<{
    sourceDigest: StudioDigest;
    sourceRevision: number;
    briefDigest: StudioDigest;
    brandDigest: StudioDigest | null;
    referenceDigest: StudioDigest;
    directionDigest: StudioDigest;
    candidateDigest: StudioDigest;
    materializationDigest: StudioDigest;
    previewDigest: StudioDigest;
  }>): Promise<StudioEvidencePackV1> {
    const unsigned = Object.freeze({
      version: 'studio-evidence-v1' as const,
      sourceDigest: input.sourceDigest,
      sourceRevision: input.sourceRevision,
      briefDigest: input.briefDigest,
      brandDigest: input.brandDigest,
      referenceDigest: input.referenceDigest,
      directionDigest: input.directionDigest,
      candidateDigest: input.candidateDigest,
      materializationDigest: input.materializationDigest,
      previewDigest: input.previewDigest,
      images: Object.freeze([
        Object.freeze({ role: 'full' as const, cropOrdinal: null, digest: d('1'), width: 1, height: 1, byteLength: 70 }),
        Object.freeze({ role: 'before' as const, cropOrdinal: null, digest: d('2'), width: 1, height: 1, byteLength: 70 }),
        Object.freeze({ role: 'diff' as const, cropOrdinal: null, digest: d('3'), width: 1, height: 1, byteLength: 70 }),
      ]),
      qa: Object.freeze({ classes: Object.freeze([
        Object.freeze({ id: 'text' as const, complete: true, status: 'pass' as const }),
        Object.freeze({ id: 'contrast' as const, complete: false, status: 'unmeasurable' as const }),
        Object.freeze({ id: 'palette' as const, complete: true, status: 'pass' as const }),
        Object.freeze({ id: 'font' as const, complete: true, status: 'pass' as const }),
        Object.freeze({ id: 'safe-area' as const, complete: true, status: 'pass' as const }),
      ] as const) }),
      authority: 'read-only' as const,
    });
    return Object.freeze({ ...unsigned, digest: await digestCanonicalJson(unsigned, AUTOMATION_CORE_BUDGETS.parser, { domain: 'studio-evidence-v1' }) });
  }

  type EvidenceLineageField = 'sourceDigest' | 'sourceRevision' | 'briefDigest' | 'brandDigest' | 'referenceDigest' | 'previewDigest';

  function fixtureHost(options: Readonly<{
    driftAfterRender?: number;
    wrongEvidenceField?: EvidenceLineageField;
    previewUrl?: string;
    abortController?: AbortController;
    abortAfterRender?: number;
    abortOnFirstReview?: boolean;
    mutateCapturedAfterRender?: number;
    recoveryAfterRender?: number;
    recoveryRequired?: (runtime?: StudioRuntimeSourceV1) => boolean;
  }> = {}) {
    const sourceObject = Object.freeze({ source: true });
    const sourceHistoryObject = Object.freeze({ history: true });
    let current: StudioRuntimeSourceV1 | null = Object.freeze({ sourceObject, sourceHistoryObject, source: Object.freeze({ sourceDigest: d('a'), sourceRevision: 7 }), generation: 11, documentReplacementEpoch: 3 });
    let onReadCurrent = () => {};
    const runtime = Object.freeze({ ...current, readCurrentSource: () => { onReadCurrent(); return current; } });
    const sourceCapability = Object.freeze(Object.create(null));
    const candidateSet = Object.freeze(Object.create(null));
    const reviews = new Map<StudioDigest, CreativeStudioHostCandidateReviewV1>();
    const captured: CreativeStudioCapturedSourceV1 = { capability: sourceCapability, runtime, width: 1200, height: 800 };
    let prepared: Parameters<CreativeStudioArtifactHostV1['prepareCandidateSet']>[0] | null = null;
    let renderCount = 0;
    const releaseCandidateSet = vi.fn(); const releaseSource = vi.fn();
    const host: CreativeStudioArtifactHostV1 = {
      captureSource: vi.fn(async (): Promise<CreativeStudioCapturedSourceV1> => captured),
      recoveryRequired: options.recoveryRequired,
      prepareCandidateSet: vi.fn(async (input) => { prepared = input; return candidateSet; }),
      renderMaterialization: vi.fn(async (_set, input) => {
        if (!prepared) return null;
        renderCount += 1;
        const previewDigest = d(String(renderCount));
        const artifact = Object.freeze({
          version: 'creative-studio-v1' as const,
          kind: 'design-candidate-artifact' as const,
          candidateDigest: input.compiled.candidateDigest,
          materializationDigest: input.compiled.materializationDigest,
          source: input.expectedSource,
          previewDigest,
          previewWidth: 1,
          previewHeight: 1,
          previewByteLength: 70,
        });
        const index = prepared.compiled.findIndex((candidate) => candidate.candidateDigest === input.compiled.candidateDigest);
        const [briefDigest, brandDigest, referenceDigest] = await Promise.all([
          digestCreativeStudioArtifactV1(prepared.brief),
          prepared.brandPolicy ? digestCreativeStudioArtifactV1(prepared.brandPolicy) : Promise.resolve(null),
          digestCreativeStudioArtifactV1(prepared.references),
        ]);
        const evidenceInput = {
          sourceDigest: input.expectedSource.sourceDigest,
          sourceRevision: input.expectedSource.sourceRevision,
          briefDigest,
          brandDigest,
          referenceDigest,
          directionDigest: prepared.directions[index]!.directionDigest,
          candidateDigest: artifact.candidateDigest,
          materializationDigest: artifact.materializationDigest,
          previewDigest,
        };
        if (options.wrongEvidenceField === 'sourceRevision') evidenceInput.sourceRevision += 1;
        else if (options.wrongEvidenceField) evidenceInput[options.wrongEvidenceField] = d('f');
        const evidence = await evidenceFor(evidenceInput);
        reviews.set(artifact.candidateDigest, Object.freeze({ artifact, evidence, preview: Object.freeze({ objectUrl: options.previewUrl ?? `blob:${artifact.candidateDigest}`, width: 1, height: 1, byteLength: 70 }) }));
        if (options.driftAfterRender === renderCount) current = Object.freeze({ ...current!, source: Object.freeze({ ...current!.source, sourceRevision: current!.source.sourceRevision + 1 }) });
        if (options.recoveryAfterRender === renderCount) current = null;
        if (options.mutateCapturedAfterRender === renderCount) {
          (captured as { capability: CreativeStudioCapturedSourceV1['capability'] }).capability = Object.freeze(Object.create(null));
          (captured as { runtime: CreativeStudioCapturedSourceV1['runtime'] }).runtime = Object.freeze({ ...runtime, generation: runtime.generation + 100 });
        }
        if (options.abortAfterRender === renderCount) options.abortController?.abort();
        return artifact;
      }),
      takeCandidateReview: vi.fn((_set, candidateDigest) => {
        if (options.abortOnFirstReview) { options.abortController?.abort(); options = { ...options, abortOnFirstReview: false }; }
        return reviews.get(candidateDigest) ?? null;
      }),
      releaseCandidateSet,
      releaseSource,
    };
    return { host, runtime, sourceCapability, captured, releaseCandidateSet, releaseSource, setOnReadCurrent(callback: () => void) { onReadCurrent = callback; }, get renderCount() { return renderCount; } };
  }

  describe('Creative Studio artifact controller', () => {
    it('bounds high-resolution sources to a 2,048px review canvas without changing aspect ratio', () => {
      expect(creativeStudioReviewCanvasSizeV1(4_000, 3_000)).toEqual({ width: 2_048, height: 1_536 });
      expect(creativeStudioReviewCanvasSizeV1(1_200, 800)).toEqual({ width: 1_200, height: 800 });
      expect(creativeStudioReviewCanvasSizeV1(0, 800)).toBeNull();
    });

    it('builds exactly three verified candidates and burns approval before its async transition', async () => {
      const fixture = fixtureHost();
      const result = await createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references }, fixture.host);
      expect(result.code).toBe('review-ready');
      if (result.code !== 'review-ready') return;
      expect(result.review.candidates).toHaveLength(3);
      expect(result.review.synthesis).toMatchObject({ selection: null, requiresHumanSelection: true });
      expect(fixture.renderCount).toBe(3);
      const selected = result.review.candidates[1];
      expect(await approveCreativeStudioReviewV1(result.review.handle, selected.candidateDigest, 'Human reviewed')).toEqual({ code: 'not-presented' });
      expect(markCreativeStudioPreviewPresentedV1(result.review.handle, selected.candidateDigest, { currentSrc: selected.preview.objectUrl, naturalWidth: 1, naturalHeight: 1 })).toBe(true);
      expect(markCreativeStudioEvidencePresentedV1(result.review.handle, selected.candidateDigest, selected.evidence.digest)).toBe(true);
      const pending = approveCreativeStudioReviewV1(result.review.handle, selected.candidateDigest, 'Human reviewed');
      await expect(approveCreativeStudioReviewV1(result.review.handle, selected.candidateDigest, 'Double click')).resolves.toEqual({ code: 'invalid-review' });
      const approval = await pending;
      expect(approval.code).toBe('selected');
      if (approval.code !== 'selected') return;
      expect(approval.session).toMatchObject({ phase: 'selected', selectedCandidateDigest: selected.candidateDigest });
      const material = consumeCreativeStudioSelectedIntentV1(approval.intent);
      expect(material).toMatchObject({ artifact: { candidateDigest: selected.candidateDigest }, decision: { accepted: true } });
      expect(consumeCreativeStudioSelectedIntentV1(approval.intent)).toBeNull();
      expect(releaseCreativeStudioReviewV1(result.review.handle)).toBe(false);
      expect(material && releaseCreativeStudioSelectedMaterialV1(material)).toBe(true);
      expect(material && releaseCreativeStudioSelectedMaterialV1(material)).toBe(false);
      expect(fixture.releaseCandidateSet).toHaveBeenCalledOnce();
      expect(fixture.releaseSource).toHaveBeenCalledOnce();
    });

    it('fails the whole batch and releases both host capabilities on source drift', async () => {
      const fixture = fixtureHost({ driftAfterRender: 1 });
      await expect(createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references }, fixture.host)).resolves.toEqual({ code: 'source-stale' });
      expect(fixture.renderCount).toBe(1);
      expect(fixture.releaseCandidateSet).toHaveBeenCalledOnce();
      expect(fixture.releaseSource).toHaveBeenCalledOnce();
    });

    it.each<EvidenceLineageField>(['sourceDigest', 'sourceRevision', 'briefDigest', 'brandDigest', 'referenceDigest', 'previewDigest'])(
      'rejects a self-consistent host artifact with wrong %s lineage', async (wrongEvidenceField) => {
        const fixture = fixtureHost({ wrongEvidenceField });
        await expect(createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references }, fixture.host)).resolves.toEqual({ code: 'evidence-invalid' });
        expect(fixture.releaseCandidateSet).toHaveBeenCalledOnce();
        expect(fixture.releaseSource).toHaveBeenCalledOnce();
      },
    );

    it.each(['', 'https://example.test/preview.png', 'data:image/png;base64,AAAA'])(
      'rejects a non-local preview URL %j and cleans up', async (previewUrl) => {
        const fixture = fixtureHost({ previewUrl });
        await expect(createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references }, fixture.host)).resolves.toEqual({ code: 'evidence-invalid' });
        expect(fixture.releaseCandidateSet).toHaveBeenCalledOnce();
        expect(fixture.releaseSource).toHaveBeenCalledOnce();
      },
    );

    it('keeps close during approval terminal and releases host capabilities exactly once', async () => {
      const fixture = fixtureHost();
      const result = await createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references }, fixture.host);
      expect(result.code).toBe('review-ready');
      if (result.code !== 'review-ready') return;
      const selected = result.review.candidates[0];
      expect(markCreativeStudioPreviewPresentedV1(result.review.handle, selected.candidateDigest, { currentSrc: selected.preview.objectUrl, naturalWidth: 1, naturalHeight: 1 })).toBe(true);
      expect(markCreativeStudioEvidencePresentedV1(result.review.handle, selected.candidateDigest, selected.evidence.digest)).toBe(true);
      const pending = approveCreativeStudioReviewV1(result.review.handle, selected.candidateDigest, 'Reviewed');
      expect(releaseCreativeStudioReviewV1(result.review.handle)).toBe(true);
      await expect(pending).resolves.toEqual({ code: 'invalid-review' });
      expect(fixture.releaseCandidateSet).toHaveBeenCalledOnce();
      expect(fixture.releaseSource).toHaveBeenCalledOnce();
    });

    it('does not resurrect a review released reentrantly by the source reader during approval', async () => {
      const fixture = fixtureHost();
      const result = await createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references }, fixture.host);
      expect(result.code).toBe('review-ready');
      if (result.code !== 'review-ready') return;
      const selected = result.review.candidates[0];
      expect(markCreativeStudioPreviewPresentedV1(result.review.handle, selected.candidateDigest, { currentSrc: selected.preview.objectUrl, naturalWidth: 1, naturalHeight: 1 })).toBe(true);
      expect(markCreativeStudioEvidencePresentedV1(result.review.handle, selected.candidateDigest, selected.evidence.digest)).toBe(true);
      fixture.setOnReadCurrent(() => { fixture.setOnReadCurrent(() => {}); releaseCreativeStudioReviewV1(result.review.handle); });
      await expect(approveCreativeStudioReviewV1(result.review.handle, selected.candidateDigest, 'Reviewed')).resolves.toEqual({ code: 'invalid-review' });
      expect(fixture.releaseCandidateSet).toHaveBeenCalledOnce();
      expect(fixture.releaseSource).toHaveBeenCalledOnce();
    });

    it('does not transfer material after the source reader reentrantly releases a selected review', async () => {
      const fixture = fixtureHost();
      const result = await createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references }, fixture.host);
      expect(result.code).toBe('review-ready');
      if (result.code !== 'review-ready') return;
      const selected = result.review.candidates[0];
      markCreativeStudioPreviewPresentedV1(result.review.handle, selected.candidateDigest, { currentSrc: selected.preview.objectUrl, naturalWidth: 1, naturalHeight: 1 });
      markCreativeStudioEvidencePresentedV1(result.review.handle, selected.candidateDigest, selected.evidence.digest);
      const approval = await approveCreativeStudioReviewV1(result.review.handle, selected.candidateDigest, 'Reviewed');
      expect(approval.code).toBe('selected');
      if (approval.code !== 'selected') return;
      fixture.setOnReadCurrent(() => { fixture.setOnReadCurrent(() => {}); releaseCreativeStudioReviewV1(result.review.handle); });
      expect(consumeCreativeStudioSelectedIntentV1(approval.intent)).toBeNull();
      expect(fixture.releaseCandidateSet).toHaveBeenCalledOnce();
      expect(fixture.releaseSource).toHaveBeenCalledOnce();
    });

    it('stops after the first rendered candidate when cancellation arrives', async () => {
      const abortController = new AbortController();
      const fixture = fixtureHost({ abortController, abortAfterRender: 1 });
      await expect(createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references, signal: abortController.signal }, fixture.host)).resolves.toEqual({ code: 'source-stale' });
      expect(fixture.renderCount).toBe(1);
      expect(fixture.host.takeCandidateReview).not.toHaveBeenCalled();
    });

    it('stops evidence admission after cancellation and releases the batch', async () => {
      const abortController = new AbortController();
      const fixture = fixtureHost({ abortController, abortOnFirstReview: true });
      await expect(createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references, signal: abortController.signal }, fixture.host)).resolves.toEqual({ code: 'source-stale' });
      expect(fixture.host.takeCandidateReview).toHaveBeenCalledOnce();
      expect(fixture.releaseCandidateSet).toHaveBeenCalledOnce();
      expect(fixture.releaseSource).toHaveBeenCalledOnce();
    });

    it('detaches the captured capability and runtime from later host mutation', async () => {
      const fixture = fixtureHost({ mutateCapturedAfterRender: 1 });
      const result = await createCreativeStudioArtifactReviewV1({ brief, brandPolicy: null, references }, fixture.host);
      expect(result.code).toBe('review-ready');
      if (result.code !== 'review-ready') return;
      expect(releaseCreativeStudioReviewV1(result.review.handle)).toBe(true);
      expect(fixture.releaseSource).toHaveBeenCalledWith(fixture.sourceCapability);
    });

    it('rejects accessor-bearing captured source metadata without executing the accessor', async () => {
      const widthGetter = vi.fn(() => 1200);
      const fixture = fixtureHost();
      const captured = Object.create(null) as Record<string, unknown>;
      Object.defineProperties(captured, {
        capability: { value: fixture.sourceCapability, enumerable: true },
        runtime: { value: fixture.runtime, enumerable: true },
        width: { get: widthGetter, enumerable: true },
        height: { value: 800, enumerable: true },
      });
      const host: CreativeStudioArtifactHostV1 = { ...fixture.host, captureSource: vi.fn(async () => captured as unknown as CreativeStudioCapturedSourceV1) };
      await expect(createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references }, host)).resolves.toEqual({ code: 'source-unavailable' });
      expect(widthGetter).not.toHaveBeenCalled();
      expect(fixture.releaseSource).toHaveBeenCalledOnce();
      expect(fixture.releaseSource).toHaveBeenCalledWith(fixture.sourceCapability);
    });

    it('rejects an accessor-backed preview without reading or leaking its URL', async () => {
      const fixture = fixtureHost();
      const original = fixture.host.takeCandidateReview;
      const urlGetter = vi.fn(() => 'blob:accepted-once');
      const host: CreativeStudioArtifactHostV1 = {
        ...fixture.host,
        takeCandidateReview: vi.fn((set, digest) => {
          const review = original(set, digest);
          if (!review) return null;
          const preview = Object.create(null) as Record<string, unknown>;
          Object.defineProperties(preview, {
            objectUrl: { get: urlGetter, enumerable: true },
            width: { value: review.preview.width, enumerable: true },
            height: { value: review.preview.height, enumerable: true },
            byteLength: { value: review.preview.byteLength, enumerable: true },
          });
          return { artifact: review.artifact, evidence: review.evidence, preview } as unknown as CreativeStudioHostCandidateReviewV1;
        }),
      };
      await expect(createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references }, host)).resolves.toEqual({ code: 'evidence-invalid' });
      expect(urlGetter).not.toHaveBeenCalled();
    });

    it('reports compositor cleanup quarantine distinctly before any review can be created', async () => {
      const fixture = fixtureHost();
      const host: CreativeStudioArtifactHostV1 = {
        ...fixture.host,
        captureSource: vi.fn(async () => null),
        recoveryRequired: vi.fn(() => true),
      };
      await expect(createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references }, host))
        .resolves.toEqual({ code: 'studio-render-recovery-required' });
      expect(fixture.host.prepareCandidateSet).not.toHaveBeenCalled();
    });

    it('reports concurrent same-generation quarantine after capture but preserves a real source-stale result', async () => {
      const poisoned = fixtureHost({ recoveryAfterRender: 1, recoveryRequired: vi.fn(() => true) });
      await expect(createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references }, poisoned.host))
        .resolves.toEqual({ code: 'studio-render-recovery-required' });
      expect(poisoned.host.takeCandidateReview).not.toHaveBeenCalled();

      const stale = fixtureHost({ driftAfterRender: 1, recoveryRequired: vi.fn(() => false) });
      await expect(createCreativeStudioArtifactReviewV1({ brief, brandPolicy: brand, references }, stale.host))
        .resolves.toEqual({ code: 'source-stale' });
    });
  });
});
