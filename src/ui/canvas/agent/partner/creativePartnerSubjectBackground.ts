import type { FloorShadowParams } from '@/lib/selection/floorShadowMap';
import { createSubjectBackgroundPreparation, type SubjectBackgroundPreparationPorts } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import { askPreparationWorkerAvailable, askPreparationWorkerClient } from './askPreparationWorkerClient';
import type { SubjectBackgroundTarget } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import type { CreativePartnerRegionReviewV1, CreativePartnerSubjectBackgroundControls } from './creativePartnerCanvasTypes';
import { SUBJECT_BACKGROUND_REFUSAL_COPY, type AskRefusalCause } from './creativePartnerSubjectBackgroundCopy';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';

export interface CreativePartnerSubjectBackgroundPorts extends SubjectBackgroundPreparationPorts {
  isLocal(): boolean;
  isAdmitted?(): boolean;
  createReview(): CreativePartnerRegionReviewV1 | null;
  cancelReview(review: CreativePartnerRegionReviewV1): void;
}

export interface ResolvedSubjectBackgroundMask {
  readonly alpha8: Uint8Array;
  readonly precomputed?: Readonly<{
    digest: string;
    flippedFloatMask: Float32Array | null;
    ownedAlpha8: boolean;
  }>;
}

const WORKER_MASK_EXPANSION_MIN_PIXELS = 1_000_000;

/** Source-bound inference is shared by starter tiles, typed drafts and explicit region review. */
export function createCreativePartnerSubjectBackground(ports: CreativePartnerSubjectBackgroundPorts) {
  const cache = createSubjectBackgroundPreparation(ports);
  let disposed = false;
  let failure: string | null = null;
  const admitted = () => ports.isAdmitted ? ports.isAdmitted() : ports.read() !== null;
  const refused = <T extends keyof typeof SUBJECT_BACKGROUND_REFUSAL_COPY>(reason: T) => ({ code: 'refused' as const, reason, message: SUBJECT_BACKGROUND_REFUSAL_COPY[reason] });
  const recordMissingMaskFailure = (sourceTier: NonNullable<ReturnType<CreativePartnerSubjectBackgroundPorts['read']>>['sourceTier']) => {
    if (cache.isWebCutoutRefused()) return;
    if (cache.getRefusalReason() === 'more-than-one-product') {
      failure = SUBJECT_BACKGROUND_REFUSAL_COPY['more-than-one-product'];
      return;
    }
    const status = cache.getStatus();
    if (cache.needsConnection()) { failure = MODEL_START_COPY.message; return; }
    failure = status === 'no-subject' || status === 'too-large' || status === 'unavailable'
      ? SUBJECT_BACKGROUND_REFUSAL_COPY[status]
      : status === 'translucent' ? SUBJECT_BACKGROUND_REFUSAL_COPY.translucent
        : sourceTier === 'S4' ? SUBJECT_BACKGROUND_REFUSAL_COPY.layered : SUBJECT_BACKGROUND_REFUSAL_COPY.unsupported;
  };
  /** Why the last product matte is missing. A mark on the photo does not help there, so its sentences never ask for one. */
  const missingProductCause = (): AskRefusalCause | null => {
    switch (cache.getStatus()) {
      case 'no-subject': return 'no-product';
      case 'too-large': return 'product-too-large';
      case 'translucent': return 'nothing-visible';
      case 'unavailable': return cache.needsConnection() ? 'needs-connection' : 'detection-failed';
      default: return null;
    }
  };
  async function resolve(target: SubjectBackgroundTarget, signal: AbortSignal) {
    failure = null;
    if (disposed || !ports.isLocal() || signal.aborted || !admitted()) return null;
    const source = ports.read();
    const mask = await cache.get(target, 'local', signal);
    if (disposed || signal.aborted || !ports.isLocal()) return null;
    if (!admitted() || !source || ports.read()?.identity !== source.identity || ports.read()?.revision !== source.revision) {
      failure = SUBJECT_BACKGROUND_REFUSAL_COPY['stale-source']; return null;
    }
    if ((target === 'subject' || target === 'background') && cache.subjectNeedsPick()) {
      return null;
    }
    if (!mask) {
      const status = cache.getStatus();
      // When no face is found on an otherwise valid photo, leave `failure` clear so Ask's conversation
      // hint can ask for one drag over the face instead of printing a generic subject refusal banner.
      if (target === 'face' && status !== 'translucent' && status !== 'too-large' && status !== 'unavailable' && source.sourceTier !== 'S4') {
        return null;
      }
      recordMissingMaskFailure(source.sourceTier);
    }
    return mask;
  }
  async function resolvePrepared(target: SubjectBackgroundTarget, signal: AbortSignal, buildFlippedFloatMask = true): Promise<ResolvedSubjectBackgroundMask | null> {
    failure = null;
    if (disposed || !ports.isLocal() || signal.aborted || !admitted()) return null;
    const source = ports.read();
    if (!source) return null;
    // The face mask is its own on-device detection; only the subject matte and its complement expand in the worker.
    if (
      target !== 'face'
      && source.width * source.height >= WORKER_MASK_EXPANSION_MIN_PIXELS
      && askPreparationWorkerAvailable()
      && !cache.hasRefinedMask()
    ) {
      const working = await cache.getWorking(signal);
      if (disposed || signal.aborted || !ports.isLocal()) return null;
      if (!admitted() || ports.read()?.identity !== source.identity || ports.read()?.revision !== source.revision) {
        failure = SUBJECT_BACKGROUND_REFUSAL_COPY['stale-source'];
        return null;
      }
      if (!working) {
        recordMissingMaskFailure(source.sourceTier);
        return null;
      }
      if (cache.subjectNeedsPick()) {
        return null;
      }
      const expanded = await askPreparationWorkerClient.expandAndDigestMask({
        workingAlpha: working.alpha,
        workingWidth: working.width,
        workingHeight: working.height,
        width: source.width,
        height: source.height,
        complement: target === 'background',
        buildFlippedFloatMask,
        signal,
      });
      if (disposed || signal.aborted || !ports.isLocal()) return null;
      if (!admitted() || ports.read()?.identity !== source.identity || ports.read()?.revision !== source.revision) {
        failure = SUBJECT_BACKGROUND_REFUSAL_COPY['stale-source'];
        return null;
      }
      if (expanded && expanded.admitted && expanded.digest) {
        return {
          alpha8: expanded.alpha8,
          precomputed: {
            digest: expanded.digest,
            flippedFloatMask: expanded.flippedFloatMask,
            ownedAlpha8: true,
          },
        };
      }
    }
    const mask = await resolve(target, signal);
    return mask ? { alpha8: mask } : null;
  }
  const prepare: CreativePartnerSubjectBackgroundControls['prepare'] = async () => {
    if (disposed || !ports.isLocal()) return 'unsupported';
    if (!admitted()) { cache.invalidate(); return 'idle'; }
    await cache.get('subject', 'local', new AbortController().signal);
    return admitted() ? cache.getStatus() : 'idle';
  };
  const propose: CreativePartnerSubjectBackgroundControls['propose'] = async target => {
    if (disposed || !ports.isLocal() || !admitted()) return refused('unsupported');
    const source = ports.read();
    const mask = await cache.get(target, 'local', new AbortController().signal);
    if (disposed || !ports.isLocal() || !admitted() || !source || ports.read()?.identity !== source.identity || ports.read()?.revision !== source.revision) {
      return refused('stale-source');
    }
    if (!mask) {
      if (cache.getRefusalReason() === 'more-than-one-product') {
        return { code: 'refused' as const, reason: 'no-subject' as const, message: SUBJECT_BACKGROUND_REFUSAL_COPY['more-than-one-product'] };
      }
      const status = cache.getStatus();
      return refused(status === 'no-subject' || status === 'too-large' || status === 'unavailable' ? status : 'unsupported');
    }
    const review = ports.createReview();
    if (!review) return refused('needs-draft');
    if (!review.controller.stageLocalMask(mask)) { ports.cancelReview(review); return refused('stale-source'); }
    return { code: 'proposed', review };
  };
  return {
    prepare,
    propose,
    resolve,
    resolvePrepared,
    async resolveReplacementBackground(signal: AbortSignal, transparent = false): Promise<(ResolvedSubjectBackgroundMask & {
      forKeep: (signal: AbortSignal) => Promise<Uint8Array | null>;
      floorShadow: FloorShadowParams | null;
    }) | null> {
      failure = null;
      if (disposed || !ports.isLocal() || signal.aborted || !admitted()) return null;
      const source = ports.read();
      if (!source) return null;
      const current = () => {
        const live = ports.read();
        return !disposed && ports.isLocal() && admitted() && live?.identity === source.identity && live.revision === source.revision
          && live.versionKey === source.versionKey;
      };
      const draft = await cache.getReplacementBackgroundDraft(signal, transparent);
      if (disposed || signal.aborted || !ports.isLocal()) return null;
      if (!current()) {
        failure = SUBJECT_BACKGROUND_REFUSAL_COPY['stale-source']; return null;
      }
      if (!draft) {
        if (cache.isWebCutoutRefused()) return null;
        // A see-through photo's own alpha is the product: it gives no background only when no pixel of it is solid.
        if (cache.isSourceAlphaCutout()) failure = SUBJECT_BACKGROUND_REFUSAL_COPY['faded-product'];
        else if (cache.getStatus() === 'ready' && !cache.replacementNeedsSubjectConfirmation()) failure = SUBJECT_BACKGROUND_REFUSAL_COPY['hard-to-tell'];
        else if (!cache.replacementNeedsSubjectConfirmation()) recordMissingMaskFailure(source.sourceTier);
        return null;
      }
      const forKeep = async (keepSignal: AbortSignal) => {
        if (keepSignal.aborted || !current()) return null;
        const alpha = await cache.getReplacementBackground(keepSignal, transparent);
        return !keepSignal.aborted && current() ? alpha : null;
      };
      if (draft.width === source.width && draft.height === source.height) return { alpha8: draft.alpha, forKeep, floorShadow: draft.floorShadow };
      // The admitted region still uses the document grid. Generate that carrier off-thread while
      // the full edge refinement stays behind the explicit Keep action.
      const expanded = await askPreparationWorkerClient.expandAndDigestMask({
        workingAlpha: draft.alpha, workingWidth: draft.width, workingHeight: draft.height,
        width: source.width, height: source.height, complement: false, buildFlippedFloatMask: true, signal,
      });
      if (!expanded?.admitted || !expanded.digest || signal.aborted || !current()) return null;
      return { alpha8: expanded.alpha8, forKeep, floorShadow: draft.floorShadow, precomputed: {
        digest: expanded.digest, flippedFloatMask: expanded.flippedFloatMask, ownedAlpha8: true,
      } };
    },
    peekWorking: (reliableProductOnly = false) => (!disposed && ports.isLocal() ? cache.peekWorking(reliableProductOnly) : null),
    prepareWorking: (signal: AbortSignal, quickOnly = false) => (!disposed && ports.isLocal() ? cache.getWorking(signal, quickOnly) : Promise.resolve(null)),
    async prepareProductMatte(signal: AbortSignal) {
      if (disposed || !ports.isLocal() || !admitted()) return null;
      const working = await cache.getProductWorking(signal);
      return working && !cache.subjectNeedsPick() ? working : null;
    },
    forKeepProduct: (signal: AbortSignal) => cache.getProductForKeep(signal),
    /** Checks the same working-resolution replacement gate execution uses, without allocating a full-size mask or setting `failure`. */
    async canReplaceBackgroundDraft(signal: AbortSignal, quickOnly = false): Promise<boolean> {
      if (disposed || !ports.isLocal() || signal.aborted) return false;
      if (cache.replacementNeedsSubjectConfirmation() || cache.getRefusalReason() === 'more-than-one-product') return false;
      return (await cache.getReplacementBackgroundDraft(signal, false, quickOnly)) !== null;
    },
    getStatus: () => cache.getStatus(),
    missingProductCause,
    getRefusalReason: () => cache.getRefusalReason(),
    hasFace: () => cache.hasFace(),
    isSubjectLowConfidence: () => cache.isSubjectLowConfidence(),
    hasMultipleProducts: () => cache.hasMultipleProducts(),
    wasFinderUnavailable: () => cache.wasFinderUnavailable(),
    isDoubtfulForFinder: () => cache.isDoubtfulForFinder(),
    setMultiProductFailure: () => { failure = SUBJECT_BACKGROUND_REFUSAL_COPY['more-than-one-product']; },
    subjectNeedsPick: () => cache.subjectNeedsPick(),
    replacementNeedsSubjectConfirmation: () => cache.replacementNeedsSubjectConfirmation(),
    isBackgroundFeatureless: () => cache.isBackgroundFeatureless(),
    isSourceAlphaCutout: () => cache.isSourceAlphaCutout(),
    isWebCutoutRefused: () => cache.isWebCutoutRefused(),
    clearWebCutoutRefused: () => cache.clearWebCutoutRefused(),
    allowSimplerCutoutForNextTurn: () => cache.allowSimplerCutoutForNextTurn(),
    forKeep: (target: SubjectBackgroundTarget, signal: AbortSignal) => cache.forKeep(target, 'local', signal),
    clearFailure: () => { failure = null; },
    getFailure: () => failure,
    invalidate(clearCachedVersion = false) { failure = null; cache.invalidate(clearCachedVersion); },
    dispose() { disposed = true; cache.dispose(); },
  };
}
