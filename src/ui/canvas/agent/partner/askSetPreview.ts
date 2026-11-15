import type { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { askSetOperations, compileAskSetDocument, type AskSetMode, type AskSetPreview, type KeptAskLook } from '@/ui/automation/agentRun/creative/partner/askSetLook';
import { ASK_SET_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import { encodeAskStarterThumbnailUrl } from './askStarterThumbnails';

/** Uses the starter renderer's isolated source; no full-size scratch targets survive the call. */
export function previewAskSetLook(renderer: Compositor, before: Document, look?: KeptAskLook, mode: AskSetMode = 'same'): AskSetPreview | PhotoStatistics {
  const sampler = renderer.createDraftThumbnailSampler(before, 256);
  if (!sampler) throw new Error(ASK_SET_COPY.previewFailed);
  try {
    const plain = sampler.sample(before);
    const statistics = analysePhotoStatistics(plain.data);
    if (!statistics) throw new Error(ASK_SET_COPY.previewFailed);
    if (!look) return statistics;
    const operations = askSetOperations(look, mode, statistics);
    const after = compileAskSetDocument(before, look, operations);
    const url = encodeAskStarterThumbnailUrl(sampler.sample(after));
    const plainUrl = encodeAskStarterThumbnailUrl(plain);
    if (!url || !plainUrl) throw new Error(ASK_SET_COPY.previewFailed);
    return { before, after, url, plainUrl, operations };
  } finally { sampler.dispose(); }
}
