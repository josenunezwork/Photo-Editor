import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { createId } from '@/model/Layer';
import { createCreativeRetainedDirectionsV1, reduceCreativeRetainedDirectionsV1 } from '@/lib/automation/agent/creative/creativeRetainedDirections';
import { selectCreativeDistinctDirectionsV1 } from '@/lib/automation/agent/creative/candidateDerivationDirectionsV1';
import { CREATIVE_FIRST_SESSION_MAX_PIXELS_V1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { CreativeDirectionIdV1, CreativeRetainedDirectionV1, CreativeRetainedDirectionsEventV1,
  CreativeRetainedDirectionsStateV1, CreativeWholePhotoTreatmentV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';

/** Every callback remains bound to this exact immutable source/reference epoch. */
export interface RetainedDirectionsWorkspaceHostV1 {
  readonly contextKey: string;
  readonly referenceCandidateId: string;
  isCurrent(): boolean;
  /** Actual full-size compositor RGBA8. null requests the immutable reference.
   * Account retainedBytes before allocating and retire native scratch before returning. */
  captureDirectionFrame(treatment: CreativeWholePhotoTreatmentV1 | null, signal: AbortSignal,
    retainedBytes: number): Promise<ReadbackPixels | null>;
  /** An unauthorizing audition: no reference reset, document mutation, or history entry. */
  auditionDirection(direction: CreativeRetainedDirectionV1, signal: AbortSignal): Promise<boolean>;
  compare(reference: boolean, signal: AbortSignal): Promise<boolean>;
  /** Only this explicitly labelled action may establish a new reference epoch. */
  useDirectionAsReference(direction: CreativeRetainedDirectionV1, signal: AbortSignal): Promise<boolean>;
  /** Release only this deck's still-owned transient audition, never a newer owner. */
  release(): void;
}
export type RetainedDirectionsWorkspaceStatusV1 = 'idle' | 'screening' | 'ready' | 'working' | 'unavailable' | 'stale';
export interface RetainedDirectionsWorkspaceSnapshotV1 {
  readonly status: RetainedDirectionsWorkspaceStatusV1;
  readonly offers: readonly CreativeRetainedDirectionV1[];
  readonly retained: CreativeRetainedDirectionsStateV1;
  readonly previewReadyCandidateId: string | null;
  readonly showingReference: boolean;
  readonly screenedDirectionCount: number;
}
const validFrame = (frame: ReadbackPixels): boolean => Number.isSafeInteger(frame.width) && frame.width > 0
  && Number.isSafeInteger(frame.height) && frame.height > 0 && frame.width * frame.height <= CREATIVE_FIRST_SESSION_MAX_PIXELS_V1
  && frame.data instanceof Uint8Array && frame.data.length === frame.width * frame.height * 4;
const directionIds: readonly CreativeDirectionIdV1[] = Object.freeze(['warm-color', 'tonal-contrast', 'soft-detail']);

/** Small ephemeral presentation controller. No pixel array survives screening. */
export function createRetainedDirectionsWorkspaceControllerV1(host: RetainedDirectionsWorkspaceHostV1,
  createCandidateId: () => string = () => createId('creative-direction')) {
  const retained = createCreativeRetainedDirectionsV1(host.referenceCandidateId);
  if (!retained) throw new Error('Invalid creative direction reference');
  let snapshot: RetainedDirectionsWorkspaceSnapshotV1 = Object.freeze({ status: 'idle', offers: Object.freeze([]),
    retained, previewReadyCandidateId: null, showingReference: false, screenedDirectionCount: 0 });
  const listeners = new Set<() => void>();
  let request: AbortController | null = null;
  let lastAuditionId: string | null = null;
  const emit = (patch: Partial<RetainedDirectionsWorkspaceSnapshotV1>): void => {
    snapshot = Object.freeze({ ...snapshot, ...patch });
    for (const listener of listeners) listener();
  };
  const current = (signal?: AbortSignal): boolean => !signal?.aborted && host.isCurrent();
  const busy = () => snapshot.status === 'screening' || snapshot.status === 'working';
  const begin = (): AbortController | null => {
    if (busy() || snapshot.status === 'stale') return null;
    if (!current()) { emit({ status: 'stale', previewReadyCandidateId: null }); return null; }
    request?.abort(); request = new AbortController(); return request;
  };
  const known = (direction: CreativeRetainedDirectionV1) => snapshot.offers.find(offer =>
    offer.candidateId === direction.candidateId && offer.referenceCandidateId === direction.referenceCandidateId
    && offer.parentCandidateId === direction.parentCandidateId && offer.directionId === direction.directionId
    && offer.sequence === direction.sequence);
  const finish = (active: AbortController, ok: boolean, patch: Partial<RetainedDirectionsWorkspaceSnapshotV1> = {}) => {
    if (request !== active || active.signal.aborted) return false;
    if (!current()) { emit({ status: 'stale', previewReadyCandidateId: null }); return false; }
    emit({ status: ok ? 'ready' : 'unavailable', ...patch }); return ok;
  };
  const audition = async (direction: CreativeRetainedDirectionV1): Promise<boolean> => {
    if (!known(direction)) return false;
    const active = begin(); if (!active) return false;
    emit({ status: 'working', previewReadyCandidateId: null });
    try {
      const shown = await host.auditionDirection(direction, active.signal);
      if (!finish(active, shown, { previewReadyCandidateId: shown ? direction.candidateId : null, showingReference: false })) return false;
      lastAuditionId = direction.candidateId; return true;
    } catch { return finish(active, false, { previewReadyCandidateId: null }); }
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async screen(): Promise<boolean> {
      const active = begin(); if (!active) return false;
      emit({ status: 'screening', offers: Object.freeze([]), retained: createCreativeRetainedDirectionsV1(host.referenceCandidateId)!,
        previewReadyCandidateId: null, showingReference: false, screenedDirectionCount: 0 });
      const frames = new Map<string, ReadbackPixels>();
      let reference: ReadbackPixels | null = null;
      try {
        reference = await host.captureDirectionFrame(null, active.signal, 0);
        if (!reference || !validFrame(reference) || !current(active.signal)) return finish(active, false);
        const offers = directionIds.map((directionId, sequence): CreativeRetainedDirectionV1 => Object.freeze({
          candidateId: createCandidateId(), referenceCandidateId: host.referenceCandidateId,
          parentCandidateId: host.referenceCandidateId, directionId, sequence,
        }));
        for (const offer of offers) {
          if (!current(active.signal)) return finish(active, false);
          const retainedBytes = reference.data.byteLength + [...frames.values()].reduce((sum, frame) => sum + frame.data.byteLength, 0);
          const frame = await host.captureDirectionFrame({ templateId: offer.directionId }, active.signal, retainedBytes);
          if (!current(active.signal)) return finish(active, false);
          if (frame && validFrame(frame) && frame.width === reference.width && frame.height === reference.height) frames.set(offer.candidateId, frame);
        }
        const selected = selectCreativeDistinctDirectionsV1(host.referenceCandidateId, reference, offers, frames);
        return finish(active, selected.length > 0 || frames.size === directionIds.length, { offers: selected, screenedDirectionCount: frames.size, retained: createCreativeRetainedDirectionsV1(host.referenceCandidateId)! });
      } catch { return finish(active, false); }
      finally { frames.clear(); reference = null; }
    },
    audition,
    event(event: CreativeRetainedDirectionsEventV1) {
      if (busy() || !current()) return;
      if (event.type === 'retain' && (!known(event.direction) || snapshot.previewReadyCandidateId !== event.direction.candidateId)) return;
      emit({ retained: reduceCreativeRetainedDirectionsV1(snapshot.retained, event) });
    },
    async toggleReference(): Promise<boolean> {
      if (snapshot.showingReference && lastAuditionId) {
        const direction = snapshot.offers.find(offer => offer.candidateId === lastAuditionId);
        if (direction) return audition(direction);
      }
      const active = begin(); if (!active) return false;
      const show = !snapshot.showingReference;
      emit({ status: 'working', previewReadyCandidateId: null });
      try {
        const shown = await host.compare(show, active.signal);
        return finish(active, shown, { showingReference: shown && show });
      }
      catch { return finish(active, false); }
    },
    async useAsReference(direction: CreativeRetainedDirectionV1): Promise<boolean> {
      if (!known(direction) || snapshot.showingReference || snapshot.previewReadyCandidateId !== direction.candidateId) return false;
      const active = begin(); if (!active) return false;
      emit({ status: 'working', previewReadyCandidateId: null });
      try {
        const accepted = await host.useDirectionAsReference(direction, active.signal);
        // A successful explicit reset deliberately makes this old epoch no longer current.
        if (request !== active || active.signal.aborted) return false;
        if (accepted) { emit({ status: 'stale', previewReadyCandidateId: null }); return true; }
        return finish(active, false);
      } catch { return finish(active, false); }
    },
    cancel() {
      request?.abort(); request = null; lastAuditionId = null;
      host.release();
      emit({ status: 'idle', offers: Object.freeze([]), retained: createCreativeRetainedDirectionsV1(host.referenceCandidateId)!,
        previewReadyCandidateId: null, showingReference: false, screenedDirectionCount: 0 });
    },
  };
}
