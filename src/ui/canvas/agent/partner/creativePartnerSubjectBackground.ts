import { createSubjectBackgroundPreparation, type SubjectBackgroundPreparationPorts } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { SubjectBackgroundTarget } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import type { CreativePartnerRegionReviewV1, CreativePartnerSubjectBackgroundControls } from './creativePartnerCanvasTypes';
import { SUBJECT_BACKGROUND_REFUSAL_COPY } from './creativePartnerSubjectBackgroundCopy';

export interface CreativePartnerSubjectBackgroundPorts extends SubjectBackgroundPreparationPorts {
  isLocal(): boolean;
  isAdmitted?(): boolean;
  createReview(): CreativePartnerRegionReviewV1 | null;
  cancelReview(review: CreativePartnerRegionReviewV1): void;
}

/** Source-bound inference is shared by starter tiles, typed drafts and explicit region review. */
export function createCreativePartnerSubjectBackground(ports: CreativePartnerSubjectBackgroundPorts) {
  const cache = createSubjectBackgroundPreparation(ports);
  let disposed = false;
  let failure: string | null = null;
  const admitted = () => ports.isAdmitted ? ports.isAdmitted() : ports.read() !== null;
  const refused = <T extends keyof typeof SUBJECT_BACKGROUND_REFUSAL_COPY>(reason: T) => ({ code: 'refused' as const, reason, message: SUBJECT_BACKGROUND_REFUSAL_COPY[reason] });
  async function resolve(target: SubjectBackgroundTarget, signal: AbortSignal) {
    failure = null;
    if (disposed || !ports.isLocal() || signal.aborted || !admitted()) return null;
    const source = ports.read();
    const mask = await cache.get(target, 'local', signal);
    if (disposed || signal.aborted || !ports.isLocal()) return null;
    if (!admitted() || !source || ports.read()?.identity !== source.identity || ports.read()?.revision !== source.revision) {
      failure = SUBJECT_BACKGROUND_REFUSAL_COPY['stale-source']; return null;
    }
    if (!mask) {
      const status = cache.getStatus();
      // When no face is found on an otherwise valid photo, leave `failure` clear so Ask's conversation
      // hint can ask for one drag over the face instead of printing a generic subject refusal banner.
      if (target === 'face' && status !== 'translucent' && status !== 'too-large' && status !== 'unavailable' && source.sourceTier !== 'S4') {
        return null;
      }
      failure = status === 'no-subject' || status === 'too-large' || status === 'unavailable'
        ? SUBJECT_BACKGROUND_REFUSAL_COPY[status]
        : source.sourceTier === 'S4' ? SUBJECT_BACKGROUND_REFUSAL_COPY.layered
          : status === 'translucent' ? SUBJECT_BACKGROUND_REFUSAL_COPY.translucent : SUBJECT_BACKGROUND_REFUSAL_COPY.unsupported;
    }
    return mask;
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
    async resolveReplacementBackground(signal: AbortSignal) {
      failure = null;
      if (disposed || !ports.isLocal() || signal.aborted || !admitted()) return null;
      const source = ports.read();
      const mask = await cache.getReplacementBackground(signal);
      if (disposed || signal.aborted || !ports.isLocal()) return null;
      if (!admitted() || !source || ports.read()?.identity !== source.identity || ports.read()?.revision !== source.revision) {
        failure = SUBJECT_BACKGROUND_REFUSAL_COPY['stale-source']; return null;
      }
      if (!mask) {
        const status = cache.getStatus();
        failure = status === 'no-subject' || status === 'too-large' || status === 'unavailable'
          ? SUBJECT_BACKGROUND_REFUSAL_COPY[status]
          : source.sourceTier === 'S4' ? SUBJECT_BACKGROUND_REFUSAL_COPY.layered
            : status === 'translucent' ? SUBJECT_BACKGROUND_REFUSAL_COPY.translucent : SUBJECT_BACKGROUND_REFUSAL_COPY.unsupported;
      }
      return mask;
    },
    peekWorking: () => (!disposed && ports.isLocal() ? cache.peekWorking() : null),
    prepareWorking: (signal: AbortSignal) => (!disposed && ports.isLocal() ? cache.getWorking(signal) : Promise.resolve(null)),
    getStatus: () => cache.getStatus(),
    hasFace: () => cache.hasFace(),
    isBackgroundFeatureless: () => cache.isBackgroundFeatureless(),
    forKeep: (target: SubjectBackgroundTarget, signal: AbortSignal) => cache.forKeep(target, 'local', signal),
    clearFailure: () => { failure = null; },
    getFailure: () => failure,
    invalidate() { failure = null; cache.invalidate(); },
    dispose() { disposed = true; cache.dispose(); },
  };
}
