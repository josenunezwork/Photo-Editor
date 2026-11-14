import { describe, expect, it, vi } from 'vitest';
import type { CreativeAssignmentFrameV1, CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createRegionReviewControllerV1, type RegionLocalMatchPortV1, type RegionReviewControllerOptionsV1 } from './regionReviewController';

function fixture(overrides: Partial<RegionReviewControllerOptionsV1> = {}) {
  const source = { documentId: 'doc', revision: 1, replacementEpoch: 1, historyEpoch: 1, resourceGeneration: 1,
    rendererGeneration: 1, width: 4, height: 3, sourceDigest: 'source', sourceDigestAlgorithm: 'sha256-native-source-v1' as const, sourceTier: 'S0' as const };
  const frame: CreativeAssignmentFrameV1 = { frameId: 'frame', branchId: 'branch', graphDigest: 'graph', renderGeneration: 1, quality: 'exact',
    attempt: { sessionId: 'session', assignmentId: 'assignment', attemptId: 'attempt', intentRevision: 1, workEpoch: 1, source, parentBranchId: null, origin: 'local' } };
  const adoptRegion = vi.fn<RegionReviewControllerOptionsV1['adoptRegion']>(async ({ region }) => ({ code: 'accepted', region: { ...region, source: { ...region.source } } }));
  const releaseRegion = vi.fn();
  const options: RegionReviewControllerOptionsV1 = { frame, retainedRegionCount: 0, allocateId: kind => kind,
    isFrameCurrent: candidate => candidate === frame, adoptRegion, releaseRegion, ...overrides };
  return { controller: createRegionReviewControllerV1(options), frame, source, adoptRegion, releaseRegion };
}
const rect = { x: 0, y: 0, w: 2, h: 2 };

describe('one-area detached review lifecycle', () => {
  it('retains computed-mask provenance without accepting on stage', async () => {
    const f = fixture(), mask = new Uint8Array(12); mask[5] = 255;
    expect(f.controller.stageLocalMask(mask)).toBe(true);
    expect(f.adoptRegion).not.toHaveBeenCalled();
    expect(await f.controller.accept()).toMatchObject({ provenance: 'local-match' });
    const drawn = fixture(); drawn.controller.stageMask(mask);
    expect(await drawn.controller.accept()).toMatchObject({ provenance: 'drawn' });
    const invalid = fixture();
    expect(invalid.controller.stageLocalMask(new Uint8Array(12))).toBe(false);
    expect(await invalid.controller.accept()).toBeNull();
  });
  it('stages without native calls and uses the original frame key only on explicit acceptance', async () => {
    const f = fixture();
    expect(f.controller.stageRectangle(rect)).toBe(true);
    expect(f.adoptRegion).not.toHaveBeenCalled();
    const returned = await f.controller.accept();
    expect(returned).toMatchObject({ referenceBranchId: 'branch', referenceFrameId: 'frame', polarity: 'edit-inside', provenance: 'drawn' });
    expect(f.adoptRegion.mock.calls[0]![0].frame).toBe(f.frame);
    expect(await f.controller.accept()).toBeNull();
    expect(f.adoptRegion).toHaveBeenCalledTimes(1);
    expect(f.controller.getPreviewMask()).toBeNull();
  });
  it('returns copies for overlay access and prevents a proposed replacement accepting the old area', async () => {
    const f = fixture(); f.controller.stageRectangle(rect);
    f.controller.getPreviewMask()!.fill(255);
    expect(f.controller.getPreviewMask()![11]).toBe(0);
    f.controller.beginMark();
    expect(await f.controller.accept()).toBeNull();
    f.controller.stageRectangle(rect);
    expect(f.controller.stageRectangle({ ...rect, w: 9 })).toBe(false);
    expect(await f.controller.accept()).toBeNull();
    expect(f.adoptRegion).not.toHaveBeenCalled();
  });
  it('rejects empty/full masks and the W1 second-area capacity without deleting existing work', async () => {
    const f = fixture();
    expect(f.controller.stageRectangle({ x: 0, y: 0, w: 4, h: 3 })).toBe(false);
    const second = fixture({ retainedRegionCount: 1 });
    expect(second.controller.getView().phase).toBe('capacity');
    // The bound follows the release the build actually offers; a caller that states
    // none keeps the one-area W1 bound, so a missing value can never widen it.
    expect(fixture({ retainedRegionCount: 1, maximumRegionBindings: 3 }).controller.getView().phase).toBe('marking');
    expect(fixture({ retainedRegionCount: 3, maximumRegionBindings: 3 }).controller.getView().phase).toBe('capacity');
    expect(fixture({ retainedRegionCount: 0, maximumRegionBindings: 0 }).controller.getView().phase).toBe('unavailable');
    expect(second.controller.stageRectangle(rect)).toBe(false);
    expect(await second.controller.accept()).toBeNull();
    expect(second.releaseRegion).not.toHaveBeenCalled();
  });
  it.each(['revision', 'historyEpoch', 'replacementEpoch', 'resourceGeneration', 'rendererGeneration'] as const)('rejects changed %s with the same dimensions and digest', async key => {
      const f = fixture(); f.controller.stageRectangle(rect); f.source[key] += 1;
      expect(await f.controller.accept()).toBeNull();
      expect(f.controller.getView().phase).toBe('stale');
      expect(f.adoptRegion).not.toHaveBeenCalled();
    });
  it('rejects changed reference identity and progressive frames', async () => {
    const f = fixture(); f.controller.stageRectangle(rect);
    Object.assign(f.frame, { frameId: 'other' });
    expect(await f.controller.accept()).toBeNull();
    const progressive = fixture({ frame: { ...fixture().frame, quality: 'progressive' } });
    expect(progressive.controller.getView().phase).toBe('unavailable');
  });
  it.each(['cancel', 'invalidate', 'dispose'] as const)('releases a late accepted mask after %s and never emits success', async action => {
    let finish!: (value: Readonly<{ code: 'accepted'; region: CreativeAssignmentRegionV1 }>) => void;
    let input!: Parameters<RegionReviewControllerOptionsV1['adoptRegion']>[0];
    const f = fixture({ adoptRegion: value => { input = value; return new Promise(resolve => { finish = resolve; }); } });
    f.controller.stageRectangle(rect);
    const pending = f.controller.accept();
    expect(await f.controller.accept()).toBeNull();
    f.controller[action]();
    finish({ code: 'accepted', region: input.region });
    expect(await pending).toBeNull();
    expect(f.releaseRegion).toHaveBeenCalledWith(input.region);
  });
  it('refuses a native adapter that returns acceptance after mutating its supplied mask', async () => {
    const f = fixture({ adoptRegion: async ({ region, alpha8 }) => { alpha8[0] = 0; return { code: 'accepted', region }; } });
    f.controller.stageRectangle(rect);
    expect(await f.controller.accept()).toBeNull();
    expect(f.releaseRegion).toHaveBeenCalledTimes(1);
  });
  it('rejects private currentness failure even when inert frame fields still match', async () => {
    const f = fixture({ isFrameCurrent: () => false });
    expect(f.controller.stageRectangle(rect)).toBe(false);
    expect(await f.controller.accept()).toBeNull();
  });
  it('runs matching only explicitly; candidate choice is not acceptance and keeps a drawn fallback', async () => {
    const alpha8 = new Uint8Array(12); alpha8[0] = 255;
    const match = vi.fn<RegionLocalMatchPortV1['match']>(async () => ({ code: 'matched', candidates: [{ kind: 'skin', alpha8, ringCoverageBps: 7500 }], suggested: 'skin' }));
    const f = fixture({ localMatcher: { match, dispose: vi.fn() } }); f.controller.stageRectangle(rect);
    expect(match).not.toHaveBeenCalled();
    await f.controller.findLocalMatch(); alpha8.fill(255);
    expect(f.controller.getPreviewMask()![11]).toBe(0);
    expect(f.controller.getView().chosenCandidate).toBe('skin');
    expect(f.adoptRegion).not.toHaveBeenCalled();
    f.controller.chooseCandidate('ring'); expect(f.controller.getPreviewMask()![1]).toBe(255);
    f.controller.chooseCandidate('skin'); expect((await f.controller.accept())?.provenance).toBe('local-match');
  });
  it('discards matcher completion after a new ring without disturbing the new boundary', async () => {
    let finish!: (value: Awaited<ReturnType<RegionLocalMatchPortV1['match']>>) => void;
    const f = fixture({ localMatcher: { match: () => new Promise(resolve => { finish = resolve; }), dispose: vi.fn() } });
    f.controller.stageRectangle(rect); const matching = f.controller.findLocalMatch();
    f.controller.beginMark(); f.controller.stageRectangle({ x: 2, y: 1, w: 1, h: 1 });
    const latest = f.controller.getPreviewMask();
    finish({ code: 'unavailable' }); await matching;
    expect(f.controller.getPreviewMask()).toEqual(latest); expect(f.controller.getView().matchStatus).toBe('idle');
  });
  it('cancels refinement to the original candidate and adopts refined bytes only from Use This Area', async () => {
    const f = fixture(); f.controller.stageRectangle(rect); const drawn = f.controller.getPreviewMask();
    f.controller.beginRefinement(); f.controller.configureBrush({ mode: 'subtract', size: 1, softness: 0 });
    f.controller.beginStroke(1, { x: 0.5, y: 0.5, pressure: 1 }, 'pen');
    expect(await f.controller.accept()).toBeNull();
    f.controller.endStroke(1); const refined = f.controller.getPreviewMask();
    expect(refined).not.toEqual(drawn); expect(f.adoptRegion).not.toHaveBeenCalled();
    f.controller.cancelRefinement(); expect(f.controller.getPreviewMask()).toEqual(drawn);
    f.controller.beginRefinement(); f.controller.configureBrush({ mode: 'subtract', size: 1, softness: 0 });
    f.controller.beginStroke(-1, { x: 0.5, y: 0.5, pressure: 1 }, 'keyboard'); f.controller.endStroke(-1);
    expect(f.controller.getView().refinement?.lastInput).toBe('keyboard');
    const accepted = await f.controller.accept(); expect(accepted?.provenance).toBe('refined');
    expect(f.adoptRegion.mock.calls[0]![0].alpha8).toEqual(refined);
  });
});

describe('MAGIC1 T staging an existing mask (the person\'s selection)', () => {
  const area = () => Uint8Array.from({ length: 12 }, (_, index) => index % 4 < 2 ? (index < 4 ? 128 : 255) : 0);
  it('stages a detached copy and accepts it only through the explicit accept()', async () => {
    const f = fixture(); const mask = area();
    expect(f.controller.stageMask(mask)).toBe(true);
    mask.fill(0);
    expect(f.adoptRegion).not.toHaveBeenCalled();
    const region = await f.controller.accept();
    expect(region).toMatchObject({ polarity: 'edit-inside', provenance: 'drawn', referenceFrameId: 'frame' });
    expect([...f.adoptRegion.mock.calls[0]![0].alpha8]).toEqual([...area()]);
  });
  it('refuses a mask that covers nothing, everything, or another grid', () => {
    const f = fixture();
    expect(f.controller.stageMask(new Uint8Array(12))).toBe(false);
    expect(f.controller.stageMask(new Uint8Array(12).fill(255))).toBe(false);
    expect(f.controller.stageMask(new Uint8Array(11).fill(255))).toBe(false);
    expect(f.controller.getView().canAccept).toBe(false);
  });
});
