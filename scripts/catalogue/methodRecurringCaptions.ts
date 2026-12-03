import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  BRAND_MARK_RULES, buildApprovedMarginTextSetting, buildLocalMethodMarkEvidence, encodeApprovedMarginMarkPng,
  matchApprovedMarginMark, proposeDetachedMarginMarks, type BrandMarkRaster, type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { APPROVED_MARGIN_MARK_RULES } from '@/lib/marketplace/brandMarks';
import { validateLocalMethodMarkEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { readRegularMethodFile } from './methodFileIO';

/** Recurrence supplies the catalogue policy; native proposal and erase guards still decide each photo. */
export async function learnRecurringCatalogueCaptions(
  input: string, entries: readonly string[], maximumBytes: number, markSet?: BrandMarkSet, signal?: AbortSignal,
) {
  const groups: { crop: BrandMarkRaster; witnesses: Set<string> }[] = [];
  let overflow = false;
  const sources: { source: string; sha256: string }[] = [];
  const reasons: Record<string, number> = {};
  let decoder = null as Promise<BrowserColorDecoder> | null;
  try {
    for (const source of entries) {
      signal?.throwIfAborted();
      if (!/\.(png|jpe?g|webp)$/iu.test(source)) continue;
      const path = join(input, source);
      if (/hold[-_]?out|held[-_]?out/iu.test(path)) throw new Error('Caption discovery requires development or user input paths.');
      const bytes = await readRegularMethodFile(path, maximumBytes).catch(() => null);
      if (!bytes) { reasons['read-refused'] = (reasons['read-refused'] ?? 0) + 1; continue; }
      const digest = createHash('sha256').update(bytes).digest('hex');
      sources.push({ source, sha256: digest });
      const decoded = await decodeSourceSrgb(bytes, () => decoder ??= startBrowserColorDecoder()).catch(() => null);
      if (!decoded?.ok) { reasons['decode-refused'] = (reasons['decode-refused'] ?? 0) + 1; continue; }
      let image = decoded.source;
      const pixelDigest = createHash('sha256').update(image.rgba).digest('hex');
      if (markSet) {
        const evidence = await buildLocalMethodMarkEvidence(image, markSet, pixelDigest);
        const validated = validateLocalMethodMarkEvidence(image, pixelDigest, evidence);
        if (validated.ok && validated.mark?.cleanedRgba) image = { ...image, rgba: validated.mark.cleanedRgba };
      }
      const proposal = proposeDetachedMarginMarks(image);
      const reason = proposal.found ? 'proposed' : proposal.reasonIfRejected ?? 'not-proposed';
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      for (const mark of proposal.marks) {
        if (mark.ambiguous) { reasons.ambiguous = (reasons.ambiguous ?? 0) + 1; continue; }
        const group = groups.find(candidate => matchApprovedMarginMark(image, mark, candidate.crop));
        if (group) group.witnesses.add(`${image.width}x${image.height}:${pixelDigest}`);
        else if (groups.length < APPROVED_MARGIN_MARK_RULES.maxReviewableMarks) {
          groups.push({ crop: mark.crop, witnesses: new Set([`${image.width}x${image.height}:${pixelDigest}`]) });
        } else overflow = true;
      }
    }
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
