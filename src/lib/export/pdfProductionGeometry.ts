/** The four boxes of a print-shop page. Apart from `pdfProduction.ts`, which every export loads: only a window that lays out such a page calls this. */
import {
  PDF_CROP_MARK_LENGTH_PT, PDF_CROP_MARK_OFFSET_PT, PDF_POINTS_PER_INCH, round4, type PdfBoxV1, type PdfProductionGeometryV1,
} from './pdfProduction';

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
