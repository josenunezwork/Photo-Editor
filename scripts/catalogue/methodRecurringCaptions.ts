import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  BRAND_MARK_RULES, buildApprovedMarginTextSetting, buildLocalMethodMarkEvidence, encodeApprovedMarginMarkPng,
  matchApprovedMarginMark, proposeDetachedMarginMarks, type BrandMarkRaster, type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { APPROVED_MARGIN_MARK_RULES } from '@/lib/marketplace/brandMarks';
import { validateLocalMethodMarkEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import { startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { decodeSourceSrgbCached } from './localMethod';
import { runOrderedMethodBatch } from './methodBatch';
import { readRegularMethodFile } from './methodFileIO';

export interface CaptionPhoto {
  readonly bytes: Uint8Array;
  readonly markSet?: BrandMarkSet;
}
/** One photo's share of caption discovery; everything that depends on earlier photos stays with the reducer. */
export type CaptionPhotoMeasure =
  | { readonly decoded: false }
  | {
    readonly decoded: true;
    readonly width: number;
    readonly height: number;
    readonly pixelDigest: string;
    readonly reason: string;
    readonly marks: ReturnType<typeof proposeDetachedMarginMarks>['marks'];
    /** The pixels the proposal was made on, present only when a mark must be matched against earlier photos. */
    readonly rgba?: Uint8Array;
  };
export interface CaptionWorker {
  caption(photo: CaptionPhoto, name: string): Promise<CaptionPhotoMeasure>;
}

/** Decode and propose for one photo. It reads nothing but its arguments, so any process may run it. */
export async function measureCaptionPhoto(
  photo: CaptionPhoto, colorDecoder: () => Promise<BrowserColorDecoder>,
): Promise<CaptionPhotoMeasure> {
  const decoded = await decodeSourceSrgbCached(photo.bytes, colorDecoder).catch(() => null);
  if (!decoded?.ok) return { decoded: false };
  let image: BrandMarkRaster = decoded.source;
  const { width, height } = image;
  const pixelDigest = createHash('sha256').update(image.rgba).digest('hex');
  if (photo.markSet) {
    const evidence = await buildLocalMethodMarkEvidence(image, photo.markSet, pixelDigest);
    const validated = validateLocalMethodMarkEvidence(image, pixelDigest, evidence);
    if (validated.ok && validated.mark?.cleanedRgba) image = { ...image, rgba: validated.mark.cleanedRgba };
  }
  const proposal = proposeDetachedMarginMarks(image);
  const reason = proposal.found ? 'proposed' : proposal.reasonIfRejected ?? 'not-proposed';
  return { decoded: true, width, height, pixelDigest, reason, marks: proposal.marks,
    ...(proposal.marks.some(mark => !mark.ambiguous) ? { rgba: image.rgba } : {}) };
}

/**
 * Recurrence supplies the catalogue policy; native proposal and erase guards still decide each photo.
 * Photos are measured on the given workers, or in this process without them, and reduced here in source order:
 * grouping compares each mark with the groups earlier photos opened, and the receipt is bound into `run.json`,
 * so the result must not depend on which photo finished first.
 */
export async function learnRecurringCatalogueCaptions(
  input: string, entries: readonly string[], maximumBytes: number, markSet?: BrandMarkSet, signal?: AbortSignal,
  workers: readonly (CaptionWorker | undefined)[] = [undefined],
) {
  const groups: { crop: BrandMarkRaster; witnesses: Set<string> }[] = [];
  let overflow = false;
  const sources: { source: string; sha256: string }[] = [];
  const reasons: Record<string, number> = {};
  let decoder = null as Promise<BrowserColorDecoder> | null;
  try {
    await runOrderedMethodBatch(entries, workers, async (source, worker) => {
      signal?.throwIfAborted();
      if (!/\.(png|jpe?g|webp)$/iu.test(source)) return undefined;
      const path = join(input, source);
      if (/hold[-_]?out|held[-_]?out/iu.test(path)) throw new Error('Caption discovery requires development or user input paths.');
      const bytes = await readRegularMethodFile(path, maximumBytes).catch(() => null);
      if (!bytes) return null;
      const photo = { bytes, ...(markSet ? { markSet } : {}) };
      return { sha256: createHash('sha256').update(bytes).digest('hex'), measure: worker ? await worker.caption(photo, source)
        : await measureCaptionPhoto(photo, () => decoder ??= startBrowserColorDecoder()) };
    }, (photo, source) => {
      // Undefined is an entry that is not a photo, while null is a photo that could not be read.
      if (photo === undefined) return;
      if (photo === null) { reasons['read-refused'] = (reasons['read-refused'] ?? 0) + 1; return; }
      sources.push({ source, sha256: photo.sha256 });
      const { measure } = photo;
      if (!measure.decoded) { reasons['decode-refused'] = (reasons['decode-refused'] ?? 0) + 1; return; }
      const { reason, pixelDigest } = measure;
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      const image = { width: measure.width, height: measure.height, rgba: measure.rgba ?? new Uint8Array() };
      for (const mark of measure.marks) {
        if (mark.ambiguous) { reasons.ambiguous = (reasons.ambiguous ?? 0) + 1; continue; }
        const group = groups.find(candidate => matchApprovedMarginMark(image, mark, candidate.crop));
        if (group) group.witnesses.add(`${image.width}x${image.height}:${pixelDigest}`);
        else if (groups.length < APPROVED_MARGIN_MARK_RULES.maxReviewableMarks) {
          groups.push({ crop: mark.crop, witnesses: new Set([`${image.width}x${image.height}:${pixelDigest}`]) });
        } else overflow = true;
      }
    });
  } finally { if (decoder) await (await decoder.catch(() => null))?.close(); }
  const recurring = groups.filter(group => group.witnesses.size >= BRAND_MARK_RULES.minimumWitnesses);
  let setting = null as Awaited<ReturnType<typeof buildApprovedMarginTextSetting>> | null;
  if (!overflow && recurring.length) {
    // Oversized template sets retain the original hold instead of changing storage limits.
    try { setting = await buildApprovedMarginTextSetting(await Promise.all(recurring.map(group => encodeApprovedMarginMarkPng(group.crop)))); }
    catch { reasons['template-storage-refused'] = 1; }
  }
  return { setting, receipt: { policy: 'recurring-margin-captions-v1', sources, reasons,
    groups: groups.length, recurringGroups: recurring.length, overflow, digest: setting?.leaveOut ?? null } };
}
