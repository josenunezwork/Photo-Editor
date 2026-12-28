import type { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { analysePhotoRegionStatistics } from '@/lib/automation/agent/creativePartner/photoCorrection';
import { askSetOperations, askSetStyling, compileAskSetDocument, type AskSetReferenceStatistics, type AskSetMode, type AskSetPreview, type KeptAskLook } from '@/ui/automation/agentRun/creative/partner/askSetLook';
import { ASK_SET_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import { encodeAskStarterThumbnailUrl } from './askStarterThumbnails';

/** Uses the starter renderer's isolated source; no full-size scratch targets survive the call. The window lives while it reads. */
export async function previewAskSetLook(renderer: Compositor, before: Document, look?: KeptAskLook, mode: AskSetMode = 'same'): Promise<AskSetPreview | AskSetReferenceStatistics> {
  const sampler = renderer.createDraftThumbnailSampler(before, 256);
  if (!sampler) throw new Error(ASK_SET_COPY.previewFailed);
  try {
    const read = async (variant: Document) => {
      const sample = sampler.sampleAsync ? await sampler.sampleAsync(variant) : sampler.sample(variant);
      if (!sample) throw new Error(ASK_SET_COPY.previewFailed);
      return sample;
    };
    const plain = await read(before);
    const withBackdrop = (sample: typeof plain): AskSetReferenceStatistics | null => {
      const whole = analysePhotoStatistics(sample.data);
      if (!whole) return null;
      const strip = analysePhotoRegionStatistics(sample, { x: 0, y: 0, width: 1, height: .08 });
      const backdrop = strip && strip.sampleCount >= 32 && strip.medianLuminance > .03
        && strip.highLuminance - strip.lowLuminance < .18 && strip.medianSaturation < .25 ? strip : null;
      return { ...whole, backdrop };
    };
    const statistics = withBackdrop(plain);
    if (!statistics) throw new Error(ASK_SET_COPY.previewFailed);
    if (!look) return statistics;
    const styled = mode === 'match' ? compileAskSetDocument(before, look, askSetStyling(look)) : before;
    const measured = mode === 'match' ? withBackdrop(await read(styled)) : statistics;
    if (!measured) throw new Error(ASK_SET_COPY.previewFailed);
    const operations = askSetOperations(look, mode, measured);
    const after = compileAskSetDocument(before, look, operations);
    const url = encodeAskStarterThumbnailUrl(await read(after));
    const plainUrl = encodeAskStarterThumbnailUrl(plain);
    if (!url || !plainUrl) throw new Error(ASK_SET_COPY.previewFailed);
    return { before, after, url, plainUrl, operations };
  } finally { sampler.dispose(); }
}
