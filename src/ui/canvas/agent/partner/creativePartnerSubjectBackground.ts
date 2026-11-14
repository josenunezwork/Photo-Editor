import { createSubjectBackgroundPreparation, type SubjectBackgroundPreparationPorts } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { CreativePartnerRegionReviewV1, CreativePartnerSubjectBackgroundControls } from './creativePartnerCanvasTypes';
import { SUBJECT_BACKGROUND_REFUSAL_COPY } from './creativePartnerSubjectBackgroundCopy';

export interface CreativePartnerSubjectBackgroundPorts extends SubjectBackgroundPreparationPorts {
  isLocal(): boolean;
  createReview(): CreativePartnerRegionReviewV1 | null;
  cancelReview(review: CreativePartnerRegionReviewV1): void;
}

/** A local proposal uses ordinary region review; no automatic acceptance or publication occurs. */
export function createCreativePartnerSubjectBackground(ports: CreativePartnerSubjectBackgroundPorts) {
  const cache = createSubjectBackgroundPreparation(ports);
  let disposed = false;
  const refused = (reason: keyof typeof SUBJECT_BACKGROUND_REFUSAL_COPY) => ({ code: 'refused' as const, reason, message: SUBJECT_BACKGROUND_REFUSAL_COPY[reason] });
  const prepare: CreativePartnerSubjectBackgroundControls['prepare'] = async () => {
    if (disposed || !ports.isLocal()) return 'unsupported';
    await cache.get('subject', 'local', new AbortController().signal);
    return cache.getStatus();
  };
  const propose: CreativePartnerSubjectBackgroundControls['propose'] = async target => {
    if (disposed || !ports.isLocal()) return refused('unsupported');
    const source = ports.read();
    const mask = await cache.get(target, 'local', new AbortController().signal);
    if (disposed || !ports.isLocal() || !source || ports.read()?.identity !== source.identity || ports.read()?.revision !== source.revision) {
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
  return { prepare, propose, invalidate: cache.invalidate, dispose() { disposed = true; cache.dispose(); } };
}
