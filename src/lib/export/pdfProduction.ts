/**
 * Production page geometry for the PDF writer: media / bleed / trim / art boxes
 * and crop marks (DT7).
 *
 * The shipped writer emits one `/MediaBox` the size of the image and nothing
 * else, which is correct for a screen PDF and useless to a printer: there is no
 * statement of where the page gets cut, and no marks to cut it by.
 *
 * Two facts make this honest rather than decorative.
 *
 * 1. **The bleed has to exist in the pixels.** A trim box inset from a MediaBox
 *    that is only as big as the artwork does not create bleed — it just declares
 *    that some of the artwork will be thrown away. So the caller states how many
 *    pixels of the supplied image ARE bleed, and the trim box is placed on that
 *    boundary. `DeliverableGeometryV1` sizes its media canvas as
 *    `trim + 2 * bleed` precisely so this number is real.
 * 2. **Crop marks need somewhere to be drawn.** They sit outside the bleed, so
 *    the media box grows by a mark margin and the artwork is offset into it.
 *    Without that margin the marks would be drawn over the bleed, i.e. over
 *    artwork that gets printed.
 *
 * Not a PDF/X conformance claim, and deliberately not: PDF/X requires an output
 * intent with a real ICC profile and a colour pipeline this build does not have.
 * The colour space stays `/DeviceRGB` (or an `/ICCBased` sRGB profile when one is
 * supplied). Nothing here converts to CMYK, applies a device link, or names a
 * spot colour.
 */

import { concatenateBytes as concatenate } from '@/lib/bytes';

/** PDF user space is 72 units to the inch, by definition. */
export const PDF_POINTS_PER_INCH = 72 as const;

/** Default distance from the trim to the near end of a crop mark, in points. */
export const PDF_CROP_MARK_OFFSET_PT = 6 as const;
/** Default drawn length of one crop mark, in points. */
export const PDF_CROP_MARK_LENGTH_PT = 12 as const;
/** Default crop-mark stroke width, in points. Hairline, as a printer expects. */
export const PDF_CROP_MARK_WIDTH_PT = 0.25 as const;

export interface PdfProductionRequestV1 {
  /** Full image width in pixels, INCLUDING bleed on both edges. */
  readonly mediaWidthPx: number;
  readonly mediaHeightPx: number;
  /** Bleed included in the image on every edge, in pixels. May be 0. */
  readonly bleedPx: number;
  /** Authoring density; fixes the points-per-pixel of every box below. */
  readonly dpi: number;
  readonly cropMarks: boolean;
  /**
   * Optional horizontal fold/score line measured in trim pixels from the top of
   * the trim box (e.g. a foldable desk calendar's horizontal midline). Drawn as
   * hairline dashed score marks strictly outside `bleedBox` when `cropMarks` is true.
   */
  readonly foldLineY?: number;
}

/** A PDF box as `[x0, y0, x1, y1]` in points, origin bottom-left. */
export type PdfBoxV1 = readonly [number, number, number, number];

export interface PdfProductionGeometryV1 {
  /** The whole page, including the crop-mark margin when marks are drawn. */
  readonly mediaBox: PdfBoxV1;
  /** The artwork rectangle: trim plus bleed. */
  readonly bleedBox: PdfBoxV1;
  /** Where the page is cut. */
  readonly trimBox: PdfBoxV1;
  /** The meaningful content; equal to the trim box here, and stated, not implied. */
  readonly artBox: PdfBoxV1;
  /** Where the artwork's bottom-left corner sits inside the media box, in points. */
  readonly artworkOffsetPt: readonly [number, number];
  readonly artworkWidthPt: number;
  readonly artworkHeightPt: number;
  /**
   * The pixel dimensions this geometry was computed for. Carried so the PDF
   * writer can refuse an image that is not the page it was measured against —
   * without them, a trim box computed for one render and applied to another would
   * put the cut line somewhere nobody chose and nothing would notice.
   */
  readonly mediaWidthPx: number;
  readonly mediaHeightPx: number;
  readonly bleedPx: number;
  readonly dpi: number;
  readonly cropMarks: boolean;
  readonly foldLineY?: number;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/**
 * Compute the four boxes.
 *
 * Throws rather than returning a degenerate page: a caller that asked for a
 * 0-dpi page or a bleed wider than the artwork has a bug, and a silently
 * repaired box would be a printed page cut in the wrong place.
 */
export function pdfProductionGeometryV1(request: PdfProductionRequestV1): PdfProductionGeometryV1 {
  const { mediaWidthPx, mediaHeightPx, bleedPx, dpi } = request;
  if (!Number.isFinite(dpi) || dpi <= 0) throw new Error('PDF production geometry needs a positive density.');
  if (!Number.isInteger(mediaWidthPx) || !Number.isInteger(mediaHeightPx)
    || mediaWidthPx < 1 || mediaHeightPx < 1) {
    throw new Error('PDF production geometry needs whole positive pixel dimensions.');
  }
  if (!Number.isInteger(bleedPx) || bleedPx < 0) {
    throw new Error('PDF production bleed must be a whole number of pixels.');
  }
  if (bleedPx * 2 >= mediaWidthPx || bleedPx * 2 >= mediaHeightPx) {
    throw new Error('PDF production bleed leaves no trim area.');
  }

  const pointsPerPixel = PDF_POINTS_PER_INCH / dpi;
  const artworkWidthPt = round4(mediaWidthPx * pointsPerPixel);
  const artworkHeightPt = round4(mediaHeightPx * pointsPerPixel);
  const bleedPt = round4(bleedPx * pointsPerPixel);
  // Marks live outside the bleed, so the page has to be bigger than the artwork
  // by the offset plus the mark length; anything less draws them onto ink.
  // The margin is measured from the BLEED edge, not the trim edge, so it has to
  // clear the bleed as well as the gap and the mark. A fixed 18 pt margin looks
  // right and is wrong for every real print class: a 3 mm bleed is 8.5 pt, so
  // marks measured from the trim would end 2.5 pt INSIDE the bleed — painted over
  // artwork, in the one artifact whose job is to say where the paper is cut.
  const markMargin = request.cropMarks
    ? round4(bleedPt + PDF_CROP_MARK_OFFSET_PT + PDF_CROP_MARK_LENGTH_PT)
    : 0;

  const originX = markMargin;
  const originY = markMargin;
  const mediaBox: PdfBoxV1 = [
    0, 0,
    round4(artworkWidthPt + markMargin * 2),
    round4(artworkHeightPt + markMargin * 2),
  ];
  const bleedBox: PdfBoxV1 = [
    originX, originY,
    round4(originX + artworkWidthPt), round4(originY + artworkHeightPt),
  ];
  const trimBox: PdfBoxV1 = [
    round4(originX + bleedPt), round4(originY + bleedPt),
    round4(originX + artworkWidthPt - bleedPt), round4(originY + artworkHeightPt - bleedPt),
  ];

  const trimHeightPx = mediaHeightPx - bleedPx * 2;
  if (request.foldLineY !== undefined
    && (!Number.isFinite(request.foldLineY) || request.foldLineY <= 0 || request.foldLineY >= trimHeightPx)) {
    throw new Error('PDF production fold line must lie inside the trim area.');
  }

  return Object.freeze({
    mediaBox,
    bleedBox,
    trimBox,
    artBox: trimBox,
    artworkOffsetPt: Object.freeze([originX, originY]) as readonly [number, number],
    artworkWidthPt,
    artworkHeightPt,
    mediaWidthPx,
    mediaHeightPx,
    bleedPx,
    dpi,
    cropMarks: request.cropMarks,
    ...(request.foldLineY !== undefined ? { foldLineY: request.foldLineY } : {}),
  });
}

/**
 * A PDF real: fixed notation, four decimals, trailing zeros trimmed.
 *
 * Unlike `pdf.ts`'s `pdfNumber` — which validates a page DIMENSION and so
 * demands a positive value — this formats a COORDINATE, which is legitimately
 * zero (no crop-mark margin) or negative (a mark drawn left of the origin).
 *
 * `Number.isInteger(x) ? x.toString()` is not a safe fast path on its own: at
 * 1e21 and above `toString` switches to exponent form, which PDF has no syntax
 * for and which would produce a file a reader rejects. Both branches are guarded.
 */
export function pdfRealV1(value: number): string {
  const rounded = round4(value);
  if (!Number.isFinite(rounded)) throw new Error('PDF reals must be finite.');
  if (Math.abs(rounded) >= 1e21) throw new Error('PDF reals have no exponent form.');
  return Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(4).replace(/0+$/, '');
}

const pdfReal = pdfRealV1;

export function pdfBoxEntryV1(name: string, box: PdfBoxV1): string {
  return `/${name} [${box.map(pdfReal).join(' ')}]`;
}

/**
 * The content-stream operators that draw crop marks, or `''` when none were
 * asked for.
 *
 * Eight marks, two per corner. Each mark is COLLINEAR WITH A TRIM EDGE — that is
 * what makes it a cut line a printer can align to — but its drawn extent is
 * measured outward from the BLEED edge, so it stops `PDF_CROP_MARK_OFFSET_PT`
 * clear of the artwork rather than `PDF_CROP_MARK_OFFSET_PT` clear of the cut.
 *
 * Those two are the same thing only when the bleed is zero, which is the one
 * case a print deliverable never is. Measuring the extent from the trim instead
 * lays every mark across the bleed — ink that is printed and then cut away —
 * and the page still opens and still looks plausible, which is precisely why it
 * has to be got right here rather than noticed on press.
 *
 * Black, hairline, butt caps — the shape a printer expects. Drawn in
 * `/DeviceGray` 0, which is neutral in any output condition and makes no colour
 * claim of its own.
 */
export function pdfCropMarkOperatorsV1(geometry: PdfProductionGeometryV1): string {
  if (!geometry.cropMarks) return '';
  const [left, bottom, right, top] = geometry.trimBox;
  // The perpendicular extent runs from the bleed edge outward; the collinear
  // coordinate stays on the trim edge.
  const [bleedLeft, bleedBottom, bleedRight, bleedTop] = geometry.bleedBox;
  const offset = PDF_CROP_MARK_OFFSET_PT;
  const length = PDF_CROP_MARK_LENGTH_PT;
  const segments: Array<readonly [number, number, number, number]> = [
    // bottom-left
    [bleedLeft - offset - length, bottom, bleedLeft - offset, bottom],
    [left, bleedBottom - offset - length, left, bleedBottom - offset],
    // bottom-right
    [bleedRight + offset, bottom, bleedRight + offset + length, bottom],
    [right, bleedBottom - offset - length, right, bleedBottom - offset],
    // top-left
    [bleedLeft - offset - length, top, bleedLeft - offset, top],
    [left, bleedTop + offset, left, bleedTop + offset + length],
    // top-right
    [bleedRight + offset, top, bleedRight + offset + length, top],
    [right, bleedTop + offset, right, bleedTop + offset + length],
  ];
  const lines = segments.map(([x0, y0, x1, y1]) =>
    `${pdfReal(x0)} ${pdfReal(y0)} m ${pdfReal(x1)} ${pdfReal(y1)} l S`);
  const operators = ['q', '0 G', `${pdfReal(PDF_CROP_MARK_WIDTH_PT)} w`, '0 J', ...lines];
  if (geometry.foldLineY !== undefined) {
    const foldPdfY = round4(top - geometry.foldLineY * (PDF_POINTS_PER_INCH / geometry.dpi));
    if (foldPdfY > bottom && foldPdfY < top) {
      // Dashed hairline score ticks outside the bleed box distinguish a fold line from corner cut marks.
      operators.push(
        '[2 2] 0 d',
        `${pdfReal(bleedLeft - offset - length)} ${pdfReal(foldPdfY)} m ${pdfReal(bleedLeft - offset)} ${pdfReal(foldPdfY)} l S`,
        `${pdfReal(bleedRight + offset)} ${pdfReal(foldPdfY)} m ${pdfReal(bleedRight + offset + length)} ${pdfReal(foldPdfY)} l S`,
      );
    }
  }
  operators.push('Q');
  return operators.join('\n');
}

const pdfTextEncoder = new TextEncoder();
export const pdfAscii = (value: string): Uint8Array => pdfTextEncoder.encode(value);
export const pdfJpegLooksValid = (b: Uint8Array): boolean =>
  b.byteLength >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[b.byteLength - 2] === 0xff && b[b.byteLength - 1] === 0xd9;
export const pdfIndirectObject = (num: number, body: readonly Uint8Array[]): Uint8Array =>
  concatenate([pdfAscii(`${num.toString()} 0 obj\n`), ...body, pdfAscii('\nendobj\n')]);
export const pdfStreamObject = (num: number, dict: string, stream: Uint8Array): Uint8Array =>
  pdfIndirectObject(num, [pdfAscii(`<< ${dict ? `${dict} ` : ''}/Length ${stream.byteLength.toString()} >>\nstream\n`), stream, pdfAscii('\nendstream')]);

/** Classic PDF 1.7 file container assembly with 10-digit xref overflow guard. */
export function assemblePdfDocument(objects: readonly Uint8Array[], infoObjectNumber?: number | null): Uint8Array {
  const chunks: Uint8Array[] = [pdfAscii('%PDF-1.7\n%'), Uint8Array.from([0xe2, 0xe3, 0xcf, 0xd3, 0x0a])];
  const offsets = [0];
  let byteLength = chunks[0]!.byteLength + chunks[1]!.byteLength;
  for (const obj of objects) { offsets.push(byteLength); chunks.push(obj); byteLength += obj.byteLength; }
  const xref = [`xref\n0 ${(objects.length + 1).toString()}\n`, '0000000000 65535 f\r\n', ...offsets.slice(1).map((o) => {
    if (o > 9_999_999_999) throw new Error('PDF is too large for a classic cross-reference table.');
    return `${o.toString().padStart(10, '0')} 00000 n\r\n`;
  })].join('');
  const info = infoObjectNumber ? ` /Info ${infoObjectNumber.toString()} 0 R` : '';
  chunks.push(pdfAscii(xref), pdfAscii(`trailer\n<< /Size ${(objects.length + 1).toString()} /Root 1 0 R${info} >>\nstartxref\n${byteLength.toString()}\n%%EOF\n`));
  return concatenate(chunks);
}
