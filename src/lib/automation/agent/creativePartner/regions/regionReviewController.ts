import type { PointShape, RectShape } from '@/model/Selection';
import type { BrushSample, StrokeDirtyRect } from '@/tools/paint/brush';
import type { CreativeAssignmentFrameV1, CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentRegionAdoptionPortV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { regionDescriptorMatchesMaskV1, regionMaskIsAdmittedV1, regionSourcesMatchV1 } from './regionAdmission';
import { regionGridIsAdmittedV1, regionMaskSupportV1, regionRectangleMaskV1, regionRingMaskV1 } from './regionMaskAlgebra';
import { createRegionRefinementV1, type RegionBrushSettingsV1, type RegionRefinementV1, type RegionStrokeInputV1 } from './regionRefinement';

export type RegionLocalCandidateKindV1 = 'subject' | 'background' | 'skin' | 'sky-estimate';
export interface RegionLocalMatchPortV1 {
  match(ring: Uint8Array, signal: AbortSignal): Promise<Readonly<{ code: 'matched'; candidates: readonly Readonly<{
    kind: RegionLocalCandidateKindV1; alpha8: Uint8Array; ringCoverageBps: number;
  }>[]; suggested: RegionLocalCandidateKindV1 | null }> | Readonly<{ code: 'stale' }> | Readonly<{ code: 'unavailable' }>>;
  dispose(): void;
}
export type RegionReviewPhaseV1 = 'marking' | 'reviewing' | 'matching' | 'refining' | 'accepting' | 'accepted' | 'cancelled' | 'stale' | 'unavailable' | 'capacity';
export interface RegionReviewViewV1 {
  readonly phase: RegionReviewPhaseV1;
  readonly width: number;
  readonly height: number;
  readonly maskGeneration: number;
  readonly canAccept: boolean;
  readonly invalidGeometry: boolean;
  readonly canRestoreBoundary: boolean;
  readonly support: ReturnType<typeof regionMaskSupportV1> | null;
  readonly matchAvailable: boolean;
  readonly matchStatus: 'idle' | 'ready' | 'no-match' | 'unavailable';
  readonly candidates: readonly Readonly<{ kind: RegionLocalCandidateKindV1; ringCoverageBps: number }>[];
  readonly chosenCandidate: RegionLocalCandidateKindV1 | 'ring';
  readonly refinement: ReturnType<RegionRefinementV1['getState']> | null;
}
export interface RegionReviewControllerOptionsV1 extends CreativeAssignmentRegionAdoptionPortV1 {
  /** Exact object returned by the native host. Never clone this private lookup key. */
  readonly frame: CreativeAssignmentFrameV1;
  readonly retainedRegionCount: number;
  /**
   * How many retained bindings the running release admits. The host reads it from the
   * capability registry; the default keeps the one-area W1 bound for every caller that
   * does not state one, so a missing value can never widen the envelope.
   */
  readonly maximumRegionBindings?: number;
  readonly allocateId: (kind: 'region' | 'acceptance') => string;
  readonly localMatcher?: RegionLocalMatchPortV1;
}

/** This controller has no editor store, selection command, history or publication port. */
export function createRegionReviewControllerV1(options: RegionReviewControllerOptionsV1) {
  const frame = options.frame;
  const maximumPixels = frame.attempt.origin === 'local' ? Number.MAX_SAFE_INTEGER : undefined;
  const source = Object.freeze({ ...frame.attempt.source });
  const frameStamp = { frameId: frame.frameId, branchId: frame.branchId, graphDigest: frame.graphDigest,
    renderGeneration: frame.renderGeneration, attemptId: frame.attempt.attemptId, workEpoch: frame.attempt.workEpoch,
    intentRevision: frame.attempt.intentRevision, assignmentId: frame.attempt.assignmentId, sessionId: frame.attempt.sessionId };
  let mask: Uint8Array | null = null;
  let ring: Uint8Array | null = null;
  let provenance: CreativeAssignmentRegionV1['provenance'] = 'drawn';
  let refinement: RegionRefinementV1 | null = null;
  let refineOriginalProvenance: CreativeAssignmentRegionV1['provenance'] = 'drawn';
  let matching: AbortController | null = null;
  const candidates = new Map<RegionLocalCandidateKindV1, Uint8Array>();
  let replacementOwner: object | null = null;
  let recovery: Readonly<{
    mask: Uint8Array; ring: Uint8Array | null; provenance: CreativeAssignmentRegionV1['provenance'];
    candidates: ReadonlyMap<RegionLocalCandidateKindV1, Uint8Array>;
    support: RegionReviewViewV1['support']; rows: RegionReviewViewV1['candidates'];
    chosenCandidate: RegionReviewViewV1['chosenCandidate']; matchStatus: RegionReviewViewV1['matchStatus'];
  }> | null = null;
  let pending: AbortController | null = null;
  let disposed = false;
  const listeners = new Set<() => void>();
  const bound = options.maximumRegionBindings ?? 1;
  const phase: RegionReviewPhaseV1 = !Number.isSafeInteger(options.retainedRegionCount) || options.retainedRegionCount < 0
    || !Number.isSafeInteger(bound) || bound < 1
    ? 'unavailable' : options.retainedRegionCount >= bound ? 'capacity'
      : !regionGridIsAdmittedV1(source.width, source.height, maximumPixels) || frame.quality !== 'exact' ? 'unavailable' : 'marking';
  let view: RegionReviewViewV1 = Object.freeze({ phase, width: source.width, height: source.height,
    maskGeneration: 0, canAccept: false, invalidGeometry: false, canRestoreBoundary: false, support: null,
    matchAvailable: Boolean(options.localMatcher), matchStatus: 'idle', candidates: [], chosenCandidate: 'ring', refinement: null });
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
    const adoption = pending, match = matching;
    pending = null; matching = null; recovery = null; replacementOwner = null;
    view = Object.freeze({ ...view, phase: next, canAccept: false, canRestoreBoundary: false });
    mask = null; ring = null; candidates.clear(); refinement?.dispose(); refinement = null;
    adoption?.abort(); match?.abort(); options.localMatcher?.dispose();
    emit({ support: null, candidates: [], refinement: null });
  };
  // Recovery borrows the existing planes; replacement never retains refinement history.
  const retainBoundary = () => {
    if (recovery || !mask) return;
    recovery = { mask, ring, provenance, candidates: new Map(candidates), support: view.support,
      rows: view.candidates, chosenCandidate: view.chosenCandidate, matchStatus: view.matchStatus };
  };
  const beginMark = (): boolean => {
    if (disposed || !['marking', 'reviewing', 'matching'].includes(view.phase)) return false;
    if (!current()) { stop('stale'); return false; }
    const owner = {}; replacementOwner = owner;
    retainBoundary();
    const match = matching; matching = null;
    const changed = view.phase !== 'marking' || view.invalidGeometry || view.canRestoreBoundary !== Boolean(recovery);
    mask = null; ring = null; candidates.clear();
    if (changed) view = Object.freeze({ ...view, phase: 'marking', canAccept: false });
    match?.abort();
    if (disposed || view.phase !== 'marking' || replacementOwner !== owner) return false;
    if (changed) emit({ invalidGeometry: false, canRestoreBoundary: Boolean(recovery), support: recovery?.support ?? null,
      candidates: [], chosenCandidate: 'ring', matchStatus: 'idle' });
    return !disposed && view.phase === 'marking' && replacementOwner === owner;
  };
  const cancelMark = (): boolean => {
    if (disposed || view.phase !== 'marking') return false;
    if (!current()) { stop('stale'); return false; }
    const previous = recovery; recovery = null; replacementOwner = null;
    if (!previous) {
      emit({ invalidGeometry: false, canRestoreBoundary: false, maskGeneration: view.maskGeneration + 1 });
      return true;
    }
    mask = previous.mask; ring = previous.ring; provenance = previous.provenance;
    candidates.clear(); for (const [kind, alpha8] of previous.candidates) candidates.set(kind, alpha8);
    emit({ phase: 'reviewing', canAccept: true, invalidGeometry: false, canRestoreBoundary: false,
      maskGeneration: view.maskGeneration + 1, support: previous.support, candidates: previous.rows,
      chosenCandidate: previous.chosenCandidate, matchStatus: previous.matchStatus });
    return !disposed && mask === previous.mask && recovery === null && view.canAccept;
  };
  const stage = (candidate: Uint8Array | null, origin: CreativeAssignmentRegionV1['provenance'] = 'drawn'): boolean => {
    if (disposed || !['marking', 'reviewing'].includes(view.phase)) return false;
    if (!current()) { stop('stale'); return false; }
    retainBoundary(); replacementOwner = null;
    if (!candidate || !regionMaskIsAdmittedV1(candidate, source.width, source.height, maximumPixels)) {
      // An invalid replacement cannot leave an old mask silently acceptable.
      mask = null; ring = null; candidates.clear();
      emit({ phase: 'marking', canAccept: false, support: recovery?.support ?? null, invalidGeometry: true,
        canRestoreBoundary: Boolean(recovery), candidates: [], chosenCandidate: 'ring', matchStatus: 'idle' }); return false;
    }
    const stagedMask = candidate.slice(); mask = stagedMask;
    ring = candidate.slice(); provenance = origin; candidates.clear(); recovery = null;
    emit({ phase: 'reviewing', maskGeneration: view.maskGeneration + 1, canAccept: true,
      invalidGeometry: false, canRestoreBoundary: false, support: regionMaskSupportV1(mask), candidates: [], chosenCandidate: 'ring', matchStatus: 'idle' });
    return !disposed && mask === stagedMask && view.phase === 'reviewing' && view.canAccept;
  };
  const refreshRefinement = () => {
    if (!refinement) return;
    const state = refinement.getState();
    emit({ maskGeneration: view.maskGeneration + 1, refinement: state,
      canAccept: !state.activeStroke, invalidGeometry: false });
  };
  return Object.freeze({
    getView: () => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getPreviewMask: (): Uint8Array | null => refinement?.getSnapshot() ?? (mask ?? recovery?.mask)?.slice() ?? null,
    /**
     * Refresh only `rect` of a caller-retained preview plane. It exists so a viewer painting a
     * live refinement stroke does no work proportional to the whole mask on every pointer sample;
     * `false` (no refinement in flight) means the caller must fall back to `getPreviewMask()`.
     */
    readPreviewRegion: (target: Uint8Array, rect: StrokeDirtyRect | null): boolean =>
      refinement?.readRegion(target, rect) ?? false,
    beginMark,
    cancelMark,
    stageRing: (points: readonly PointShape[]): boolean => stage(regionRingMaskV1(points, source.width, source.height, maximumPixels)),
    stageRectangle: (rect: RectShape): boolean => stage(regionRectangleMaskV1(rect, source.width, source.height, maximumPixels)),
    /** MAGIC1 T. Stages a detached copy of an existing mask (the person's selection); acceptance is still `accept()`. */
    stageMask: (mask: Uint8Array): boolean => stage(mask instanceof Uint8Array && mask.length === source.width * source.height ? mask.slice() : null),
    /** Computed coverage retains its local origin when explicitly accepted. */
    stageLocalMask: (mask: Uint8Array): boolean => stage(mask instanceof Uint8Array && mask.length === source.width * source.height ? mask.slice() : null, 'local-match'),
    async findLocalMatch(): Promise<void> {
      if (disposed || view.phase !== 'reviewing' || !ring || !options.localMatcher) return;
      if (!current()) { stop('stale'); return; }
      const controller = new AbortController(); matching = controller;
      candidates.clear(); mask = ring.slice(); provenance = 'drawn';
      emit({ phase: 'matching', canAccept: false, candidates: [], chosenCandidate: 'ring',
        maskGeneration: view.maskGeneration + 1, support: regionMaskSupportV1(mask) });
      try {
        const result = await options.localMatcher.match(ring.slice(), controller.signal);
        if (matching !== controller || controller.signal.aborted || disposed) return;
        if (!current() || result.code === 'stale') { stop('stale'); return; }
        if (result.code === 'unavailable') { emit({ phase: 'reviewing', canAccept: true, matchStatus: 'unavailable' }); return; }
        const rows: { kind: RegionLocalCandidateKindV1; ringCoverageBps: number }[] = [];
        for (const candidate of result.candidates.slice(0, 4)) {
          if (candidates.has(candidate.kind) || !regionMaskIsAdmittedV1(candidate.alpha8, source.width, source.height, maximumPixels)) continue;
          candidates.set(candidate.kind, candidate.alpha8.slice());
          rows.push(Object.freeze({ kind: candidate.kind, ringCoverageBps: candidate.ringCoverageBps }));
        }
        const suggested = result.suggested && candidates.get(result.suggested);
        mask = suggested ? suggested.slice() : ring!.slice(); provenance = suggested ? 'local-match' : 'drawn';
        emit({ phase: 'reviewing', canAccept: true, candidates: Object.freeze(rows),
          chosenCandidate: suggested ? result.suggested! : 'ring', matchStatus: suggested ? 'ready' : 'no-match',
          maskGeneration: view.maskGeneration + 1, support: regionMaskSupportV1(mask) });
      } catch { if (matching === controller && !disposed) {
        if (!current()) stop('stale'); else emit({ phase: 'reviewing', canAccept: true, matchStatus: 'unavailable' });
      } }
      finally { if (matching === controller) matching = null; }
    },
    cancelMatching(): void {
      if (view.phase !== 'matching') return;
      matching?.abort(); matching = null; emit({ phase: 'reviewing', canAccept: Boolean(mask), matchStatus: 'idle' });
    },
    chooseCandidate(kind: RegionLocalCandidateKindV1 | 'ring'): boolean {
      if (disposed || view.phase !== 'reviewing') return false;
      if (!current()) { stop('stale'); return false; }
      const selected = kind === 'ring' ? ring : candidates.get(kind);
      if (!selected) return false;
      mask = selected.slice(); provenance = kind === 'ring' ? 'drawn' : 'local-match';
      emit({ chosenCandidate: kind, maskGeneration: view.maskGeneration + 1, support: regionMaskSupportV1(mask), canAccept: true }); return true;
    },
    beginRefinement(): boolean {
      if (disposed || view.phase !== 'reviewing' || !mask) return false;
      if (!current()) { stop('stale'); return false; }
      refinement = createRegionRefinementV1(mask, source.width, source.height);
      if (!refinement) return false;
      refineOriginalProvenance = provenance;
      emit({ phase: 'refining', canAccept: true, refinement: refinement.getState() }); return true;
    },
    configureBrush(settings: RegionBrushSettingsV1): boolean {
      const changed = refinement?.configure(settings) ?? false; if (changed) refreshRefinement(); return changed;
    },
    beginStroke(pointerId: number, point: BrushSample, input: RegionStrokeInputV1): boolean {
      if (!current()) { stop('stale'); return false; }
      const changed = refinement?.begin(pointerId, point, input) ?? false; refreshRefinement(); return changed;
    },
    extendStroke(pointerId: number, point: BrushSample): boolean {
      if (!current()) { stop('stale'); return false; }
      const changed = refinement?.extend(pointerId, point) ?? false; if (changed) refreshRefinement(); return changed;
    },
    endStroke(pointerId: number): boolean {
      if (!current()) { stop('stale'); return false; }
      const changed = refinement?.end(pointerId) ?? false; if (changed) provenance = 'refined'; refreshRefinement(); return changed;
    },
    cancelStroke(): void { refinement?.cancelStroke(); refreshRefinement(); },
    undoBoundary(): void { if (refinement?.undo()) { provenance = 'refined'; refreshRefinement(); } },
    redoBoundary(): void { if (refinement?.redo()) { provenance = 'refined'; refreshRefinement(); } },
    resetBoundary(): void { if (refinement?.reset()) { provenance = refineOriginalProvenance; refreshRefinement(); } },
    cancelRefinement(): void {
      if (!refinement) return;
      refinement.dispose(); refinement = null; provenance = refineOriginalProvenance;
      emit({ phase: 'reviewing', canAccept: Boolean(mask), refinement: null, maskGeneration: view.maskGeneration + 1 });
    },
    async accept(): Promise<CreativeAssignmentRegionV1 | null> {
      if (view.phase === 'refining' && refinement && !refinement.getState().activeStroke) {
        const revised = refinement.getSnapshot();
        if (!revised || !regionMaskIsAdmittedV1(revised, source.width, source.height, maximumPixels)) { emit({ invalidGeometry: true, canAccept: false }); return null; }
        mask = revised; refinement.dispose(); refinement = null;
        emit({ phase: 'reviewing', canAccept: true, refinement: null });
      }
      if (disposed || view.phase !== 'reviewing' || !view.canAccept || !mask) return null;
      if (!current()) { stop('stale'); return null; }
      const alpha8 = mask.slice();
      const digest = reviewedSelectionAlpha8DigestV1(source.width, source.height, alpha8);
      if (!digest) return null;
      const region: CreativeAssignmentRegionV1 = Object.freeze({ regionId: options.allocateId('region'),
        acceptanceId: options.allocateId('acceptance'), source, referenceBranchId: frame.branchId, referenceFrameId: frame.frameId,
        width: source.width, height: source.height, mapping: 'identity-v1', maskGeneration: view.maskGeneration,
        maskDigest: digest, provenance, polarity: 'edit-inside' });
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
          || !regionDescriptorMatchesMaskV1(result.region, alpha8, frame, maximumPixels)) {
          options.releaseRegion(result.region);
          if (!controller.signal.aborted && !disposed) stop('stale');
          return null;
        }
        recovery = null; replacementOwner = null; mask = null; ring = null; candidates.clear(); emit({ phase: 'accepted', canAccept: false, support: null, candidates: [] }); return result.region;
      } catch {
        if (!controller.signal.aborted && !disposed) emit({ phase: 'unavailable', canAccept: false });
        return null;
      } finally { if (pending === controller) pending = null; }
    },
    cancel() { if (!disposed && view.phase !== 'accepted') stop('cancelled'); },
    invalidate() { if (!disposed && view.phase !== 'accepted') stop('stale'); },
    dispose() { if (!disposed) { disposed = true; pending?.abort(); pending = null; matching?.abort(); matching = null;
      recovery = null; replacementOwner = null; mask = null; ring = null; candidates.clear(); refinement?.dispose(); refinement = null; options.localMatcher?.dispose(); listeners.clear(); } },
  });
}
export type RegionReviewControllerV1 = ReturnType<typeof createRegionReviewControllerV1>;
