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
  const markMargin = request.cropMarks ? PDF_CROP_MARK_OFFSET_PT + PDF_CROP_MARK_LENGTH_PT : 0;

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
  });
}

function pdfReal(value: number): string {
  const rounded = round4(value);
  return Number.isInteger(rounded) ? rounded.toString() : rounded.toFixed(4).replace(/0+$/, '');
}

export function pdfBoxEntryV1(name: string, box: PdfBoxV1): string {
  return `/${name} [${box.map(pdfReal).join(' ')}]`;
}

/**
 * The content-stream operators that draw crop marks, or `''` when none were
 * asked for.
 *
 * Eight marks, two per corner, drawn OUTSIDE the trim in the media margin and
 * stopping `PDF_CROP_MARK_OFFSET_PT` short of the trim line so they never touch
 * printed area. Black, hairline, butt caps — the shape a printer expects. The
 * marks are drawn in `/DeviceGray` 0, which is neutral in any output condition
 * and makes no colour claim of its own.
 */
export function pdfCropMarkOperatorsV1(geometry: PdfProductionGeometryV1): string {
  if (!geometry.cropMarks) return '';
  const [left, bottom, right, top] = geometry.trimBox;
  const offset = PDF_CROP_MARK_OFFSET_PT;
  const length = PDF_CROP_MARK_LENGTH_PT;
  const segments: Array<readonly [number, number, number, number]> = [
    // bottom-left
    [left - offset - length, bottom, left - offset, bottom],
    [left, bottom - offset - length, left, bottom - offset],
    // bottom-right
    [right + offset, bottom, right + offset + length, bottom],
    [right, bottom - offset - length, right, bottom - offset],
    // top-left
    [left - offset - length, top, left - offset, top],
    [left, top + offset, left, top + offset + length],
    // top-right
    [right + offset, top, right + offset + length, top],
    [right, top + offset, right, top + offset + length],
  ];
  const lines = segments.map(([x0, y0, x1, y1]) =>
    `${pdfReal(x0)} ${pdfReal(y0)} m ${pdfReal(x1)} ${pdfReal(y1)} l S`);
  return ['q', '0 G', `${pdfReal(PDF_CROP_MARK_WIDTH_PT)} w`, '0 J', ...lines, 'Q'].join('\n');
}
