import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createHistoryState } from '@/state/history';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerAdapterAuditionV1, CreativePartnerCandidateAdapterDependenciesV1, CreativePartnerCandidateAdapterV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1, createCreativePartnerCanvasSessionV1, type CreativePartnerCanvasDependenciesV1,
  type CreativePartnerCanvasSessionWithProgressiveV1 } from './creativePartnerCanvasHost';

const mocked = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@/ui/canvas/agent/creativePartnerCandidateAdapter', () => ({ createCreativePartnerCandidateAdapterV1: mocked.create }));
// Like the real preparation, the working cutout is a new wrapper around one alpha plane on every read.
const subjectAlpha = new Uint8Array(4 * 4).fill(0);
subjectAlpha.fill(255, 5, 7);
vi.mock('@/ui/canvas/agent/partner/creativePartnerSubjectBackground', () => ({ createCreativePartnerSubjectBackground: () => ({
  prepare: async () => 'ready' as const, peekWorking: () => ({ width: 4, height: 4, alpha: subjectAlpha, backgroundFeatureless: false }),
  invalidate: () => undefined, dispose: () => undefined, getFailure: () => null, clearFailure: () => undefined,
}) }));
const sessions: CreativePartnerCanvasSessionWithProgressiveV1[] = [];
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { for (const session of sessions.splice(0)) session.dispose(); vi.clearAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function adapterFor(documentId: string, revision: number) {
  const source = { ...creativeAssignmentSourceFixtureV1(), documentId, revision };
  const refusedAsync = async () => ({ code: 'refused' as const, reason: 'unsupported' as const });
  let current = true;
  const audition: CreativePartnerAdapterAuditionV1 = { code: 'auditioning', isShowing: () => true, clear: vi.fn(async () => 'cleared' as const) };
  const adapter = {
    inspectAcceptedRegion: vi.fn(() => ({ code: 'refused' as const, reason: 'stale-region' as const })), readOnlyKeptGraph: () => null,
    prepareManualDemonstration: vi.fn(refusedAsync), acceptManualDemonstration: vi.fn(refusedAsync), admitDraftGraph: vi.fn(refusedAsync),
    captureProviderImage: vi.fn(refusedAsync), captureComparison: vi.fn(refusedAsync), getSource: () => source, isFrameCurrent: () => false,
    getSubjectBackgroundCapability: () => undefined,
    adoptLocalSubjectBackground: vi.fn<CreativePartnerCandidateAdapterV1['adoptLocalSubjectBackground']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    adoptRegion: vi.fn(refusedAsync), releaseRegion: vi.fn(), freezeProtection: vi.fn(refusedAsync), releaseProtection: vi.fn(() => false),
    native: { prepare: vi.fn(refusedAsync), show: vi.fn(refusedAsync), dismissPreview: vi.fn(() => true), release: vi.fn(), isCurrent: () => false },
    preparePublicationReview: vi.fn(() => ({ code: 'refused' as const, reason: 'stale-frame' as const })),
    keep: vi.fn(async (review: { reviewId: string }) => ({ code: 'refused' as const, reason: 'publication-refused' as const, reviewId: review.reviewId })),
    dismissPreview: vi.fn(() => true), recoveryRequired: () => false, dispose: vi.fn(),
    sourceIsCurrent: vi.fn(() => current), audition: vi.fn(() => audition),
  } as unknown as CreativePartnerCandidateAdapterV1;
  return { adapter, audition, stale: () => { current = false; } };
}

function fixture(deferPreparation = false) {
  let document = createBlankDocument(9, 5);
  const renderer = { invalidate: vi.fn(), captureCompositeSample: vi.fn((_document: unknown, edge: number) => {
    const scale = Math.min(1, edge / 9), width = Math.max(1, Math.round(9 * scale)), height = Math.max(1, Math.round(5 * scale));
    return { width, height, data: new Uint8Array(width * height * 4).fill(200) };
  }) } as unknown as Compositor;
  let environment = { document, history: createHistoryState(), bridge: {} as LayerResourceBridge, renderer, documentEpoch: 0, contextGeneration: 1 };
  let available = true;
  useEditorStore.setState({ document, viewport: { zoom: 0.5, panX: 10, panY: 20 }, canvasSize: { width: 800, height: 600, dpr: 2 } });
  const created: { deps: CreativePartnerCandidateAdapterDependenciesV1; resolve: (adapter: CreativePartnerCandidateAdapterV1 | null) => void; made: ReturnType<typeof adapterFor> }[] = [];
  mocked.create.mockImplementation((deps: CreativePartnerCandidateAdapterDependenciesV1) => new Promise(resolve => {
    created.push({ deps, resolve, made: adapterFor(deps.expectedDocument.id, deps.expectedDocument.revision) });
  }));
  const ports: CreativePartnerCanvasDependenciesV1 = { deferPreparation, readEnvironment: () => available ? environment : null,
    previewTransientDocument: vi.fn(() => ({ code: 'stale' as const })), previewTransientResources: vi.fn(() => ({ code: 'unavailable' as const })), awaitDisplayedTransientFrame: vi.fn(async () => null),
    liveFrame: () => null, markDirty: vi.fn(), requestRegion: vi.fn(async () => null), previewRegion: vi.fn(), subscribeRuntimeInvalidation: () => () => undefined };
  const session = createCreativePartnerCanvasSessionV1(ports); sessions.push(session);
  const settle = (index: number, value: 'adapter' | null = 'adapter') => { const entry = created[index]!; entry.resolve(value === 'adapter' ? entry.made.adapter : null); return entry.made; };
  const changePhoto = () => {
    document = createBlankDocument(9, 5); environment = { ...environment, document };
    useEditorStore.setState({ document });
  };
  return { session, created, settle, renderer, ports, document: () => document, changePhoto, setAvailable: (value: boolean) => { available = value; } };
}
const wholePhoto = (): CreativeAssignmentGraphV1 => ({ version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
  operations: [{ instanceId: 'warm', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: 200, tintPermille: 0 }] });

describe('MAGIC1 S1 background admission', () => {
  it('prepares the open photo in the background without binding anything to the assignment', async () => {
    const f = fixture();
    expect(mocked.create).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1);
    expect(mocked.create).toHaveBeenCalledTimes(1);
    expect(f.created[0]!.deps.expectedDocument).toBe(f.document());
    f.settle(0); await vi.advanceTimersByTimeAsync(0);
    // Prepared, not admitted: the assignment has no source and nothing was dispatched.
    expect(f.session.client.getView().source).toBeNull();
    expect(f.created[0]!.made.adapter.dispose).not.toHaveBeenCalled();
  });

  it('a send after preparation binds that preparation instead of reading the photo again', async () => {
    const f = fixture();
    await vi.advanceTimersByTimeAsync(CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1); f.settle(0);
    expect(await f.session.admitSource(f.document())).toEqual({ code: 'admitted' });
    expect(mocked.create).toHaveBeenCalledTimes(1);
    expect(f.session.client.getView().source?.documentId).toBe(f.document().id);
  });

  it('a send during preparation awaits it rather than starting a second', async () => {
    const f = fixture();
    await vi.advanceTimersByTimeAsync(CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1);
    const admitting = f.session.admitSource(f.document());
    await vi.advanceTimersByTimeAsync(0);
    expect(mocked.create).toHaveBeenCalledTimes(1);
    f.settle(0);
    expect(await admitting).toEqual({ code: 'admitted' });
    expect(mocked.create).toHaveBeenCalledTimes(1);
  });

  it('a photo change discards the stale preparation and prepares the new photo', async () => {
    const f = fixture();
    await vi.advanceTimersByTimeAsync(CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1);
    f.changePhoto();
    const stale = f.settle(0); await vi.advanceTimersByTimeAsync(0);
    expect(stale.adapter.dispose).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1);
    expect(mocked.create).toHaveBeenCalledTimes(2);
    expect(f.created[1]!.deps.expectedDocument).toBe(f.document());
    f.settle(1);
    expect(await f.session.admitSource(f.document())).toEqual({ code: 'admitted' });
    expect(mocked.create).toHaveBeenCalledTimes(2);
  });

  it('a preparation that went stale before the send is disposed and the send admits afresh', async () => {
    const f = fixture();
    await vi.advanceTimersByTimeAsync(CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1);
    const prepared = f.settle(0); prepared.stale();
    const admitting = f.session.admitSource(f.document());
    await vi.advanceTimersByTimeAsync(0);
    expect(prepared.adapter.dispose).toHaveBeenCalledTimes(1);
    expect(mocked.create).toHaveBeenCalledTimes(2);
    f.settle(1);
    expect(await admitting).toEqual({ code: 'admitted' });
  });

  it('reads nothing back while an edit is in progress, and tries again after the edit commits', async () => {
    const f = fixture(); f.setAvailable(false);
    await vi.advanceTimersByTimeAsync(CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1 * 3);
    expect(mocked.create).not.toHaveBeenCalled();
    f.setAvailable(true); f.changePhoto();
    await vi.advanceTimersByTimeAsync(CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1);
    expect(mocked.create).toHaveBeenCalledTimes(1);
  });

  it('disposal discards an in-flight preparation', async () => {
    const f = fixture();
    await vi.advanceTimersByTimeAsync(CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1);
    f.session.dispose();
    const made = f.settle(0); await vi.advanceTimersByTimeAsync(0);
    expect(made.adapter.dispose).toHaveBeenCalledTimes(1);
  });

  it('never starts a competing capture when prepareSource fires during foreground admitSource or a stale stream is still draining', async () => {
    const f = fixture(true);
    let activeCaptures = 0;
    let overlapDetected = false;
    mocked.create.mockImplementation((deps: CreativePartnerCandidateAdapterDependenciesV1) => {
      activeCaptures += 1;
      if (activeCaptures > 1) overlapDetected = true;
      return new Promise(resolve => {
        f.created.push({
          deps,
          made: adapterFor(deps.expectedDocument.id, deps.expectedDocument.revision),
          resolve: adapter => {
            activeCaptures -= 1;
            resolve(overlapDetected ? null : adapter);
          },
        });
      });
    });

    // Clicking a starter before prior pointer hover starts `admitSource` synchronously, then
    // the React interaction effect calls `prepareSource()` while `admitSource` is still streaming.
    const admitting = f.session.admitSource(f.document());
    f.session.prepareSource?.();
    await vi.advanceTimersByTimeAsync(CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1 * 2);
    expect(mocked.create).toHaveBeenCalledTimes(1);
    expect(overlapDetected).toBe(false);
    f.settle(0);
    expect(await admitting).toEqual({ code: 'admitted' });

    // Changing the photo starts background preparation; an immediate send on a third photo must
    // wait for that discarded stream to finish before opening its own capture.
    f.changePhoto();
    f.session.prepareSource?.();
    await vi.advanceTimersByTimeAsync(CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1);
    expect(mocked.create).toHaveBeenCalledTimes(2);
    f.changePhoto();
    const secondAdmit = f.session.admitSource(f.document());
    await vi.advanceTimersByTimeAsync(0);
    expect(mocked.create).toHaveBeenCalledTimes(2);
    expect(overlapDetected).toBe(false);
    const discarded = f.settle(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(discarded.adapter.dispose).toHaveBeenCalledTimes(1);
    expect(mocked.create).toHaveBeenCalledTimes(3);
    expect(overlapDetected).toBe(false);
    f.settle(2);
    expect(await secondAdmit).toEqual({ code: 'admitted' });
  });
});

describe('MAGIC1 S3 ports on the canvas session', () => {
  it('auditions before native preparation without binding a source or waiting for its digest', async () => {
    const f = fixture(true);
    f.setAvailable(false);
    expect(await f.session.audition(wholePhoto())).toEqual({ code: 'refused', reason: 'needs-source' });
    f.setAvailable(true);
    vi.mocked(f.ports.previewTransientDocument).mockImplementation(request => request.kind === 'show'
      ? { code: 'shown', leaseToken: 'starter-lease' } : { code: 'cleared' });
    const handle = await f.session.audition(wholePhoto(), { presentation: { visualLabel: 'Warmer', announceShown: '', announceCleared: '' } });
    expect(handle.code).toBe('auditioning');
    expect(mocked.create).not.toHaveBeenCalled();
    expect(f.renderer.captureCompositeSample).not.toHaveBeenCalled();
    expect(f.ports.previewTransientDocument).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'show', sourceDocument: f.document(),
      presentation: { visualLabel: 'Warmer', announceShown: '', announceCleared: '', previewAtViewport: true },
    }));
    if (handle.code !== 'auditioning') throw new Error(handle.reason);
    expect(handle.isShowing()).toBe(true);
    expect(await handle.clear()).toBe('cleared');
    expect(f.session.client.getView().source).toBeNull();
    expect(useEditorStore.getState().document).toBe(f.document());
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('captures the photo without the draft at the displayed size and placement', async () => {
    const f = fixture();
    const bitmap = { close: vi.fn() };
    const makeBitmap = vi.fn(async (_data: unknown) => bitmap);
    vi.stubGlobal('createImageBitmap', makeBitmap);
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
    const before = await f.session.captureBeforeImage();
    if (before.code !== 'captured') throw new Error(before.reason);
    // 9 x 5 photo at zoom 0.5 on a 2x display occupies 9 x 5 device pixels: the photo's own size.
    expect(vi.mocked(f.renderer.captureCompositeSample)).toHaveBeenCalledWith(f.document(), 9);
    expect(before).toMatchObject({ image: bitmap, width: 9, height: 5, placement: { left: 10, top: 20, width: 4.5, height: 2.5 }, documentId: f.document().id });
    expect(before.isCurrent()).toBe(true);
    useEditorStore.setState({ viewport: { zoom: 0.5, panX: 11, panY: 20 } });
    expect(before.isCurrent()).toBe(false);
    useEditorStore.setState({ viewport: { zoom: 0.25, panX: 10, panY: 20 } });
    const smaller = await f.session.captureBeforeImage();
    expect(vi.mocked(f.renderer.captureCompositeSample)).toHaveBeenLastCalledWith(f.document(), 5);
    expect(smaller).toMatchObject({ width: 5, height: 3 });
    f.changePhoto(); expect(before.isCurrent()).toBe(false);
  });

  it('refuses a before image while an edit is in progress, when cancelled or without bitmap support', async () => {
    const f = fixture();
    expect(await f.session.captureBeforeImage()).toEqual({ code: 'refused', reason: 'unsupported' });
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close: vi.fn() })));
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
    const controller = new AbortController(); controller.abort();
    expect(await f.session.captureBeforeImage(controller.signal)).toEqual({ code: 'refused', reason: 'cancelled' });
    f.setAvailable(false);
    expect(await f.session.captureBeforeImage()).toEqual({ code: 'refused', reason: 'stale-source' });
  });
});

it('reads current cached statistics synchronously without a capture or wait', async () => {
  const f = fixture();
  expect(f.session.peekPhotoStatistics?.()).toBeNull();
  expect(f.renderer.captureCompositeSample).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(0);
  const captureCount = vi.mocked(f.renderer.captureCompositeSample).mock.calls.length;
  expect(f.session.peekPhotoStatistics?.()).not.toBeNull();
  expect(vi.mocked(f.renderer.captureCompositeSample).mock.calls.length).toBe(captureCount);
  f.changePhoto();
  expect(f.session.peekPhotoStatistics?.()).toBeNull();
  expect(vi.mocked(f.renderer.captureCompositeSample).mock.calls.length).toBe(captureCount);
});

it('returns one statistics snapshot while the photo and its subject cutout are unchanged', async () => {
  const f = fixture();
  await vi.advanceTimersByTimeAsync(0);
  const whole = f.session.peekPhotoStatistics?.();
  expect(whole).not.toBeNull();
  expect(await f.session.subjectBackground?.prepare()).toBe('ready');
  const withSubject = f.session.peekPhotoStatistics?.();
  // The cutout adds the subject's bounds, so this is a derived object; React's external-store read needs it to repeat.
  expect(withSubject).not.toBe(whole);
  expect(withSubject?.subjectBounds).toBeDefined();
  expect(f.session.peekPhotoStatistics?.()).toBe(withSubject);
});
