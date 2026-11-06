/** Buyer PDF from core-verified promotions and hash-bound originals; no release or filesystem authority. */
import { LIMITS, sha256 } from '../../graphicsPack/contract';
import { inspectSource } from '../../graphicsPack/decode';
import { planFit } from '../../graphicsPack/render';
import { encode, fittedPhoto } from '../../catalogCards/compose';
import { openSheetBrowser } from './browser';
import { CAPS, PHOTO, SheetHold, paginate, requireThat, snapshot,
  type SheetContext, type SheetPromotion, type SheetResult } from './contract';

export { SheetHold } from './contract';

export async function buildLineSheet(context: SheetContext, promotions: readonly SheetPromotion[],
  getPhoto: (p: SheetPromotion) => Promise<Buffer>): Promise<SheetResult> {
  const input = snapshot(context, promotions), pages = paginate(input.rows);
  const browser = await openSheetBrowser(input.context);
  let inputs = 0, images = 0, work = 0;
  const held: string[] = [], reasons = new Set<string>();
  try {
    await browser.begin(input.rows, pages);
    for (const p of input.rows) {
      try {
        await browser.checkRow(p);
        // Callback exceptions are source failures, even if the caller throws a content-hold class.
        const supplied = await browser.checked(() => getPhoto({ ...p })).catch((error: unknown) => {
          if (error instanceof SheetHold) throw new Error('sheet-photo-source-failed', { cause: error });
          throw error;
        });
        requireThat(Buffer.isBuffer(supplied), 'sheet-photo-bytes-required');
        if (supplied.length > LIMITS.sourceBytes) throw new SheetHold('sheet-photo-byte-limit', [p.id]);
        const original = Buffer.from(supplied);
        requireThat(sha256(original) === p.photoSha256, 'sheet-photo-digest-mismatch');
        inputs += original.length;
        requireThat(inputs <= CAPS.inputBytes, 'sheet-input-byte-budget');
        let fit;
        try { fit = planFit(inspectSource(original), PHOTO); }
        catch (error) {
          if (error instanceof Error && /^(source-|png-|jpeg-|upscale-required|projected-frame-below-one-pixel|resample-work-or-memory-limit)/u.test(error.message)) {
            throw new SheetHold('sheet-photo-not-admissible-at-print-size', [p.id]);
          }
          throw error;
        }
        work += fit.work;
        requireThat(work <= CAPS.work, 'sheet-resample-work-budget');
        const box = fit.transform.placedBox;
        if (Math.min(box.right - box.left, box.bottom - box.top) < 48) throw new SheetHold('sheet-photo-too-small-in-frame', [p.id]);
        // Only one original and its bounded resampling scratch are live in this loop.
        const pixels = await fittedPhoto(original, fit).catch((error: unknown) => {
          // These decoder messages identify malformed content; allocation and runtime failures remain fatal.
          if (error instanceof Error && (/^(Invalid PNG scanline filter\.|PNG (decoded data|palette index))/u.test(error.message)
            || /^(unexpected marker:|invalid huffman sequence|invalid ACn encoding|marker was not found|unknown JPEG marker|first unknown JPEG marker)/u.test(error.message)
            || error.message === 'The compressed data was not valid.')) {
            throw new SheetHold('sheet-photo-decode-invalid', [p.id]);
          }
          throw error;
        });
        if (!pixels) throw new SheetHold('sheet-photo-has-no-visible-content', [p.id]);
        const png = encode(PHOTO.width, PHOTO.height, pixels);
        images += png.length;
        requireThat(images <= CAPS.imageBytes, 'sheet-image-byte-budget');
        await browser.addPhoto(p.id, png);
      } catch (error) {
        if (!(error instanceof SheetHold)) throw error;
        held.push(...error.rowIds); reasons.add(error.message);
      }
    }
    if (held.length) throw new SheetHold([...reasons].join('; '), held);
    const bytes = await browser.finish();
    requireThat(bytes.length > 100 && bytes.length <= CAPS.pdfBytes && bytes.subarray(0, 5).toString('ascii') === '%PDF-'
      && /%%EOF\s*$/u.test(bytes.subarray(-64).toString('ascii')), 'sheet-pdf-output-invalid');
    return { bytes, pages };
  } finally { await browser.close(); }
}
