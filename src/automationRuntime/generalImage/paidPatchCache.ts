import { sha256Bytes } from '@/lib/automation/core/digest';
import type { RgbCrop, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { notePaidResultDoubt, paidResultDoubtBits } from '@/lib/automation/generalImage/paidResultDoubt';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';

type GenerativeSource = Extract<Source, { generative: unknown }>;

export function createPaidPatchCache() {
  const patches = new Map<string, RgbCrop>();
  const accepted = new WeakSet<GenerativeSource>();
  const staged = new WeakMap<GenerativeSource, Readonly<{ key: string; patch: RgbCrop }>>();
  const surgicalAttempts = new Set<string>();
  return {
    claimSurgicalAttempt(sourceSha256: string, layerId: string) {
      const key = JSON.stringify([sourceSha256, layerId]);
      if (surgicalAttempts.has(key)) return false;
      surgicalAttempts.add(key);
      return true;
    },
    /** Whether the surgical call was claimed for this id on this photo; reading it never claims. */
    hasSurgicalAttempt: (sourceSha256: string, layerId: string) => surgicalAttempts.has(JSON.stringify([sourceSha256, layerId])),
    isAccepted: (source: GenerativeSource) => accepted.has(source),
    accept(source: GenerativeSource) {
      accepted.add(source);
      const checked = staged.get(source);
      if (!checked) return;
      staged.delete(source);
      // The same picture handed out again, unpaid, keeps the doubt it was shown with.
      notePaidResultDoubt(checked.patch, paidResultDoubtBits(source));
      patches.set(checked.key, checked.patch);
      if (patches.size > 4) patches.delete(patches.keys().next().value!);
    },
    discard: (source: GenerativeSource) => { staged.delete(source); },
    async run(
      input: Readonly<{
        sourceSha256: string;
        recipient: string;
        source: GenerativeSource;
        crop: RgbCrop;
        alpha: Uint8Array;
        ring: Uint8Array;
        isCurrent: () => boolean;
      }>,
      dispatch?: () => ReturnType<RunSourceFn>,
    ): Promise<RgbCrop> {
      const { sourceSha256, recipient, source, crop, alpha, ring, isCurrent } = input;
      const { x, y, width, height } = crop.roi;
      const header = new TextEncoder().encode(JSON.stringify([
        sourceSha256, recipient, source.generative.prompt, source.generative.refs,
        x, y, width, height, crop.width, crop.height, crop.data.length, alpha.length, ring.length,
      ]) + '\0');
      const bytes = new Uint8Array(header.length + crop.data.length + alpha.length + ring.length);
      bytes.set(header);
      bytes.set(crop.data, header.length);
      bytes.set(alpha, header.length + crop.data.length);
      bytes.set(ring, header.length + crop.data.length + alpha.length);
      const key = await sha256Bytes(bytes, { domain: 'general-image/session-paid-patch/v1' });
      if (!isCurrent()) throw new SourceUnavailableError('source:generative', 'The paid patch request is no longer current.');
      const cached = patches.get(key);
      if (cached) {
        notePaidResultDoubt(source, paidResultDoubtBits(cached));
        return { ...cached, roi: { ...cached.roi }, data: cached.data.slice() };
      }
      if (!dispatch) throw new SourceUnavailableError('source:generative', 'The checked paid patch is no longer cached.');
      // A superseded turn must settle independently. Sharing in-flight requests would couple their cancellation.
      const result = await dispatch();
      if (!isCurrent()) throw new SourceUnavailableError('source:generative', 'The paid patch request is no longer current.');
      // The flow admits reuse only after the candidate passes the return comparison.
      staged.set(source, { key, patch: { ...result, roi: { ...result.roi }, data: result.data.slice() } });
      return result;
    },
  };
}

export type PaidPatchCache = ReturnType<typeof createPaidPatchCache>;
