import type { PointShape, RectShape } from '@/model/Selection';
import type { CreativeAssignmentFrameV1, CreativeAssignmentRefusedV1, CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { regionDescriptorMatchesMaskV1, regionMaskIsAdmittedV1, regionSourcesMatchV1 } from './regionAdmission';
import { regionGridIsAdmittedV1, regionMaskSupportV1, regionRectangleMaskV1, regionRingMaskV1 } from './regionMaskAlgebra';

export type RegionReviewPhaseV1 = 'marking' | 'reviewing' | 'accepting' | 'accepted' | 'cancelled' | 'stale' | 'unavailable' | 'capacity';
export interface RegionReviewViewV1 {
  readonly phase: RegionReviewPhaseV1;
  readonly width: number;
  readonly height: number;
  readonly maskGeneration: number;
  readonly canAccept: boolean;
  readonly invalidGeometry: boolean;
  readonly support: ReturnType<typeof regionMaskSupportV1> | null;
}
export interface RegionReviewControllerOptionsV1 {
  /** Exact object returned by the native host. Never clone this private lookup key. */
  readonly frame: CreativeAssignmentFrameV1;
  readonly retainedRegionCount: number;
  readonly allocateId: (kind: 'region' | 'acceptance') => string;
  readonly isFrameCurrent: (frame: CreativeAssignmentFrameV1) => boolean;
  readonly adoptRegion: (input: Readonly<{ region: CreativeAssignmentRegionV1; alpha8: Uint8Array; frame: CreativeAssignmentFrameV1 }>, signal: AbortSignal) => Promise<Readonly<{ code: 'accepted'; region: CreativeAssignmentRegionV1 }> | CreativeAssignmentRefusedV1>;
  readonly releaseRegion: (region: CreativeAssignmentRegionV1) => void;
}

/** This controller has no editor store, selection command, history or publication port. */
export function createRegionReviewControllerV1(options: RegionReviewControllerOptionsV1) {
  const frame = options.frame;
  const source = Object.freeze({ ...frame.attempt.source });
  const frameStamp = { frameId: frame.frameId, branchId: frame.branchId, graphDigest: frame.graphDigest,
    renderGeneration: frame.renderGeneration, attemptId: frame.attempt.attemptId, workEpoch: frame.attempt.workEpoch,
    intentRevision: frame.attempt.intentRevision, assignmentId: frame.attempt.assignmentId, sessionId: frame.attempt.sessionId };
  let mask: Uint8Array | null = null;
  let pending: AbortController | null = null;
  let disposed = false;
  const listeners = new Set<() => void>();
  const phase: RegionReviewPhaseV1 = !Number.isSafeInteger(options.retainedRegionCount) || options.retainedRegionCount < 0
    ? 'unavailable' : options.retainedRegionCount >= 1 ? 'capacity'
      : !regionGridIsAdmittedV1(source.width, source.height) || frame.quality !== 'exact' ? 'unavailable' : 'marking';
  let view: RegionReviewViewV1 = Object.freeze({ phase, width: source.width, height: source.height,
    maskGeneration: 0, canAccept: false, invalidGeometry: false, support: null });
  const emit = (next: Partial<RegionReviewViewV1>) => {
    view = Object.freeze({ ...view, ...next });
    for (const listener of listeners) listener();
  };
  const current = () => !disposed && frame.quality === 'exact' && regionSourcesMatchV1(source, frame.attempt.source)
    && frame.frameId === frameStamp.frameId && frame.branchId === frameStamp.branchId && frame.graphDigest === frameStamp.graphDigest
    && frame.renderGeneration === frameStamp.renderGeneration && frame.attempt.attemptId === frameStamp.attemptId
    && frame.attempt.workEpoch === frameStamp.workEpoch && frame.attempt.intentRevision === frameStamp.intentRevision
    && frame.attempt.assignmentId === frameStamp.assignmentId && frame.attempt.sessionId === frameStamp.sessionId
    && options.isFrameCurrent(frame);
  const stop = (next: 'cancelled' | 'stale') => {
    pending?.abort(); pending = null; mask = null;
    emit({ phase: next, canAccept: false, support: null });
  };
  const stage = (candidate: Uint8Array | null): boolean => {
    if (disposed || !['marking', 'reviewing'].includes(view.phase)) return false;
    if (!current()) { stop('stale'); return false; }
    if (!candidate || !regionMaskIsAdmittedV1(candidate, source.width, source.height)) {
      // An invalid replacement cannot leave an old mask silently acceptable.
      mask = null; emit({ phase: 'marking', canAccept: false, support: null, invalidGeometry: true }); return false;
    }
    mask = candidate.slice();
    emit({ phase: 'reviewing', maskGeneration: view.maskGeneration + 1, canAccept: true,
      invalidGeometry: false, support: regionMaskSupportV1(mask) }); return true;
  };
  return Object.freeze({
    getView: () => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getPreviewMask: (): Uint8Array | null => mask?.slice() ?? null,
    beginMark(): void {
      if (!disposed && (view.phase === 'marking' || view.phase === 'reviewing')) {
        mask = null; emit({ phase: 'marking', canAccept: false, invalidGeometry: false, support: null });
      }
    },
    stageRing: (points: readonly PointShape[]): boolean => stage(regionRingMaskV1(points, source.width, source.height)),
    stageRectangle: (rect: RectShape): boolean => stage(regionRectangleMaskV1(rect, source.width, source.height)),
    async accept(): Promise<CreativeAssignmentRegionV1 | null> {
      if (disposed || view.phase !== 'reviewing' || !view.canAccept || !mask) return null;
      if (!current()) { stop('stale'); return null; }
      const alpha8 = mask.slice();
      const digest = reviewedSelectionAlpha8DigestV1(source.width, source.height, alpha8);
      if (!digest) return null;
      const region: CreativeAssignmentRegionV1 = Object.freeze({ regionId: options.allocateId('region'),
        acceptanceId: options.allocateId('acceptance'), source, referenceBranchId: frame.branchId, referenceFrameId: frame.frameId,
        width: source.width, height: source.height, mapping: 'identity-v1', maskGeneration: view.maskGeneration,
        maskDigest: digest, provenance: 'drawn', polarity: 'edit-inside' });
      if (!region.regionId || !region.acceptanceId) { emit({ phase: 'unavailable', canAccept: false }); return null; }
      const controller = new AbortController(); pending = controller;
      emit({ phase: 'accepting', canAccept: false });
      try {
        const result = await options.adoptRegion({ region, alpha8, frame }, controller.signal);
        if (result.code !== 'accepted') {
          if (pending === controller && !controller.signal.aborted) {
            if (!current()) stop('stale'); else emit({ phase: 'unavailable', canAccept: false });
          }
          return null;
        }
        if (controller.signal.aborted || pending !== controller || !current()
          || result.region.regionId !== region.regionId || result.region.acceptanceId !== region.acceptanceId
          || result.region.maskGeneration !== region.maskGeneration || result.region.provenance !== region.provenance
          || !regionDescriptorMatchesMaskV1(result.region, alpha8, frame)) {
          options.releaseRegion(result.region);
          if (!controller.signal.aborted && !disposed) stop('stale');
          return null;
        }
        mask = null; emit({ phase: 'accepted', canAccept: false, support: null }); return result.region;
      } catch {
        if (!controller.signal.aborted && !disposed) emit({ phase: 'unavailable', canAccept: false });
        return null;
      } finally { if (pending === controller) pending = null; }
    },
    cancel() { if (!disposed && view.phase !== 'accepted') stop('cancelled'); },
    invalidate() { if (!disposed && view.phase !== 'accepted') stop('stale'); },
    dispose() { if (!disposed) { disposed = true; pending?.abort(); pending = null; mask = null; listeners.clear(); } },
  });
}
export type RegionReviewControllerV1 = ReturnType<typeof createRegionReviewControllerV1>;
