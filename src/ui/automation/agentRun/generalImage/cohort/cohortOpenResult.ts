import { sha256Bytes } from '@/lib/automation/core/digest';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { GENERAL_IMAGE_COHORT_LIMITS } from '@/lib/automation/generalImage/cohortTypes';
import type { GeneralImageCohortReadyResult, GeneralImageCohortStorePort } from '@/lib/automation/generalImage/cohortStoreTypes';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';

export type CohortOpenStatus = 'opened' | 'opened-unrecorded' | 'unavailable' | 'cancelled' | 'failed';
export interface CohortOpenInput {
  readonly projectId: string;
  readonly cohortId: string;
  readonly itemId: string;
  readonly name: string;
  readonly store: Pick<GeneralImageCohortStorePort, 'readReadyResult' | 'isReadyResultCurrent' | 'markOpened' | 'withLease'>;
  readonly openFile: (file: File, mode: 'open') => Promise<unknown>;
  readonly markOpened?: (result: GeneralImageCohortReadyResult) => Promise<boolean>;
}

/** A fresh call represents a fresh gesture; revoke invalidates all not-yet-dispatched opens. */
export function createCohortOpenGate(): Readonly<{ revoke(): void; open(input: CohortOpenInput): Promise<CohortOpenStatus> }> {
  let epoch = 0;
  return {
    revoke() { epoch += 1; },
    async open(input) {
      const admittedEpoch = epoch;
      let consumed = false;
      const valid = () => !consumed && admittedEpoch === epoch;
      let result: GeneralImageCohortReadyResult | null;
      try {
        result = await input.store.readReadyResult(input.projectId, input.cohortId, input.itemId);
        if (!valid()) return 'cancelled';
        if (!result || result.fence.projectId !== input.projectId || result.fence.cohortId !== input.cohortId || result.itemId !== input.itemId
          || result.identity.cohortId !== input.cohortId || result.identity.itemId !== input.itemId || !result.reviewReceiptId || result.png.type !== 'image/png') return 'unavailable';
        const bytes = new Uint8Array(await result.png.arrayBuffer());
        if (!valid()) return 'cancelled';
        if (bytes.length < 24 || bytes.length > GENERAL_IMAGE_COHORT_LIMITS.maxPixelsPerItem * 4 + 100_000) return 'unavailable';
        const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const width = header.getUint32(16); const height = header.getUint32(20);
        if (width < 1 || height < 1 || width * height > GENERAL_IMAGE_COHORT_LIMITS.maxPixelsPerItem) return 'unavailable';
        const pixels = await decodeRgba8Png(bytes);
        const [pngDigest, pixelDigest] = await Promise.all([sha256Bytes(bytes), digestGeneralImagePixelBytes(pixels.data)]);
        if (!valid()) return 'cancelled';
        if (pngDigest !== result.identity.candidatePngDigest || pixelDigest !== result.identity.candidatePixelDigest) return 'unavailable';
        const safeName = input.name.replace(/[\\/\x00-\x1f]/g, '_').replace(/\.[^.]*$/, '').slice(0, 220) || 'result';
        const file = new File([result.png], `${safeName}.png`, { type: 'image/png' });
        if (!await input.store.isReadyResultCurrent(result)) return valid() ? 'unavailable' : 'cancelled';
        if (!valid()) return 'cancelled';
        consumed = true;
        const opened = readExactDataRecord(await input.openFile(file, 'open'), { required: ['opened'] });
        if (opened?.opened !== true) return 'failed';
      } catch { return valid() ? 'unavailable' : consumed ? 'failed' : 'cancelled'; }
      if (input.markOpened) {
        try { if (await input.markOpened(result)) return 'opened'; } catch { /* The lease may have ended while the document opened. */ }
      }
      try {
        const recorded = await input.store.withLease(input.cohortId, async lease => { await input.store.markOpened(result, lease); return true; });
        return recorded === true ? 'opened' : 'opened-unrecorded';
      } catch { return 'opened-unrecorded'; }
    },
  };
}
