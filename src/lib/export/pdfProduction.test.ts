import { describe, expect, it } from 'vitest';
import {
  PDF_CROP_MARK_LENGTH_PT,
  PDF_CROP_MARK_OFFSET_PT,
  pdfBoxEntryV1,
  pdfCropMarkOperatorsV1,
} from './pdfProduction';
import { pdfProductionGeometryV1 } from './pdfProductionGeometry';
import { encodePdf } from './pdf';

const ASCII = new TextDecoder('latin1');

describe('PDF production geometry', () => {
  it('places the trim box on the bleed boundary at a known density', () => {
    // 3 mm bleed at 300 dpi is 35 px; an A3 media canvas is 3578 x 5031 px.
    const geometry = pdfProductionGeometryV1({
      mediaWidthPx: 3_578, mediaHeightPx: 5_031, bleedPx: 35, dpi: 300, cropMarks: false,
    });
    const pointsPerPixel = 72 / 300;
    expect(geometry.artworkWidthPt).toBeCloseTo(3_578 * pointsPerPixel, 4);
    expect(geometry.mediaBox).toEqual([0, 0, geometry.artworkWidthPt, geometry.artworkHeightPt]);
    expect(geometry.bleedBox).toEqual([0, 0, geometry.artworkWidthPt, geometry.artworkHeightPt]);
    // Trim is inset by exactly the bleed, in points.
    const bleedPt = 35 * pointsPerPixel;
    expect(geometry.trimBox[0]).toBeCloseTo(bleedPt, 4);
    expect(geometry.trimBox[2]).toBeCloseTo(geometry.artworkWidthPt - bleedPt, 4);
    // The trim is the finished page: 297 mm is 841.89 pt.
    expect(geometry.trimBox[2] - geometry.trimBox[0]).toBeCloseTo(841.9, 0);
    expect(geometry.artBox).toEqual(geometry.trimBox);
  });

  it('grows the media box by the crop-mark margin and offsets the artwork into it', () => {
    const plain = pdfProductionGeometryV1({
      mediaWidthPx: 1_000, mediaHeightPx: 800, bleedPx: 10, dpi: 72, cropMarks: false,
    });
    const marked = pdfProductionGeometryV1({
      mediaWidthPx: 1_000, mediaHeightPx: 800, bleedPx: 10, dpi: 72, cropMarks: true,
    });
    // The margin clears the bleed as well as the gap and the mark, so it is
    // derived from the bleed rather than being the bare 18 pt of mark furniture.
    const bleedPt = 10;
    const margin = bleedPt + PDF_CROP_MARK_OFFSET_PT + PDF_CROP_MARK_LENGTH_PT;
    expect(plain.artworkOffsetPt).toEqual([0, 0]);
    expect(marked.artworkOffsetPt).toEqual([margin, margin]);
    expect(marked.mediaBox[2]).toBeCloseTo(plain.mediaBox[2] + margin * 2, 4);
    // The artwork itself is the same size either way; only the page grew.
    expect(marked.artworkWidthPt).toBe(plain.artworkWidthPt);
    expect(marked.trimBox[0]).toBeCloseTo(plain.trimBox[0] + margin, 4);
  });

  it('draws eight marks that touch no printed pixel at a real 3 mm bleed', () => {
    // 3 mm at 300 dpi. Deliberately NOT the toy 2 px @ 72 dpi case: a bleed that
    // small is under PDF_CROP_MARK_OFFSET_PT, where drawing the marks from the
    // trim edge and from the bleed edge happen to agree. Every real print class
    // in the catalogue is above it, so a test that only exercises the toy case
    // cannot see a mark laid across the artwork.
    const bleedPx = Math.round((3 / 25.4) * 300);
    const geometry = pdfProductionGeometryV1({
      mediaWidthPx: 2_000, mediaHeightPx: 3_000, bleedPx, dpi: 300, cropMarks: true,
    });
    const bleedPt = (bleedPx * 72) / 300;
    expect(bleedPt).toBeGreaterThan(PDF_CROP_MARK_OFFSET_PT);

    const segments = pdfCropMarkOperatorsV1(geometry)
      .split('\n')
      .filter((line) => line.endsWith(' l S'))
      .map((line) => {
        const n = line.split(' ').filter((token) => /^-?[\d.]+$/u.test(token)).map(Number);
        return { x0: n[0]!, y0: n[1]!, x1: n[2]!, y1: n[3]! };
      });
    expect(segments).toHaveLength(8);

    const [bLeft, bBottom, bRight, bTop] = geometry.bleedBox;
    const [mLeft, mBottom, mRight, mTop] = geometry.mediaBox;
    const [tLeft, tBottom, tRight, tTop] = geometry.trimBox;
    for (const segment of segments) {
      // Sampled along its length, not just at its endpoints: a mark that crosses
      // a corner of the artwork has both ends outside it.
      for (let step = 0; step <= 20; step += 1) {
        const t = step / 20;
        const x = segment.x0 + (segment.x1 - segment.x0) * t;
        const y = segment.y0 + (segment.y1 - segment.y0) * t;
        // Never on printed artwork: the bleed box IS the ink.
        expect(x > bLeft && x < bRight && y > bBottom && y < bTop).toBe(false);
        // ...and never off the page either.
        expect(x).toBeGreaterThanOrEqual(mLeft);
        expect(x).toBeLessThanOrEqual(mRight);
        expect(y).toBeGreaterThanOrEqual(mBottom);
        expect(y).toBeLessThanOrEqual(mTop);
      }
      // Still collinear with a trim edge, or it is not a cut line.
      const horizontal = segment.y0 === segment.y1;
      const collinear = horizontal
        ? [tBottom, tTop].includes(segment.y0)
        : [tLeft, tRight].includes(segment.x0);
      expect(collinear).toBe(true);
    }
    // Two marks per corner: one horizontal, one vertical.
    expect(segments.filter((segment) => segment.y0 === segment.y1)).toHaveLength(4);
  });

  it('grows the page with the bleed, so marks never have to be squeezed onto ink', () => {
    const wide = pdfProductionGeometryV1({
      mediaWidthPx: 2_000, mediaHeightPx: 3_000, bleedPx: 100, dpi: 300, cropMarks: true,
    });
    const narrow = pdfProductionGeometryV1({
      mediaWidthPx: 2_000, mediaHeightPx: 3_000, bleedPx: 10, dpi: 300, cropMarks: true,
    });
    // Same artwork, same density: the ONLY difference is how much of it is bleed.
    expect(wide.artworkWidthPt).toBe(narrow.artworkWidthPt);
    // The margin has to clear the bleed, so the bigger bleed gets the bigger page.
    expect(wide.mediaBox[2]).toBeGreaterThan(narrow.mediaBox[2]);
    const bleedDeltaPt = ((100 - 10) * 72) / 300;
    expect(wide.mediaBox[2] - narrow.mediaBox[2]).toBeCloseTo(bleedDeltaPt * 2, 4);
  });

  it('draws dashed desk fold marks strictly outside the bleed box alongside corner crop marks', () => {
    const bleedPx = Math.round((3 / 25.4) * 300);
    const geometry = pdfProductionGeometryV1({
      mediaWidthPx: 2_000, mediaHeightPx: 3_000, bleedPx, dpi: 300, cropMarks: true, foldLineY: 1_465,
    });
    const ops = pdfCropMarkOperatorsV1(geometry);
    expect(ops).toContain('[2 2] 0 d');
    const segments = ops
      .split('\n')
      .filter((line) => line.endsWith(' l S'))
      .map((line) => {
        const n = line.split(' ').filter((token) => /^-?[\d.]+$/u.test(token)).map(Number);
        return { x0: n[0]!, y0: n[1]!, x1: n[2]!, y1: n[3]! };
      });
    // 8 corner crop marks + 2 horizontal score marks.
    expect(segments).toHaveLength(10);
    const [bLeft, bBottom, bRight, bTop] = geometry.bleedBox;
    const [mLeft, mBottom, mRight, mTop] = geometry.mediaBox;
    for (const seg of segments) {
      for (const [x, y] of [[seg.x0, seg.y0], [seg.x1, seg.y1]] as const) {
        expect(x > bLeft && x < bRight && y > bBottom && y < bTop).toBe(false);
        expect(x).toBeGreaterThanOrEqual(mLeft);
        expect(x).toBeLessThanOrEqual(mRight);
        expect(y).toBeGreaterThanOrEqual(mBottom);
        expect(y).toBeLessThanOrEqual(mTop);
      }
    }
    expect(() => pdfProductionGeometryV1({
      mediaWidthPx: 200, mediaHeightPx: 200, bleedPx: 10, dpi: 72, cropMarks: true, foldLineY: 180,
    })).toThrow(/fold line/u);
  });

  it('draws nothing when marks were not asked for', () => {
    const geometry = pdfProductionGeometryV1({
      mediaWidthPx: 400, mediaHeightPx: 300, bleedPx: 0, dpi: 72, cropMarks: false,
    });
    expect(pdfCropMarkOperatorsV1(geometry)).toBe('');
  });

  it('refuses a degenerate page rather than emitting one', () => {
    expect(() => pdfProductionGeometryV1({
      mediaWidthPx: 100, mediaHeightPx: 100, bleedPx: 50, dpi: 72, cropMarks: false,
    })).toThrow(/no trim area/u);
    expect(() => pdfProductionGeometryV1({
      mediaWidthPx: 100, mediaHeightPx: 100, bleedPx: 0, dpi: 0, cropMarks: false,
    })).toThrow(/positive density/u);
    expect(() => pdfProductionGeometryV1({
      mediaWidthPx: 0, mediaHeightPx: 100, bleedPx: 0, dpi: 72, cropMarks: false,
    })).toThrow(/whole positive pixel/u);
  });

  it('formats a box entry as a PDF array of reals', () => {
    expect(pdfBoxEntryV1('TrimBox', [0, 0, 10, 20.5])).toBe('/TrimBox [0 0 10 20.5]');
    // PDF reals have no exponent form and no trailing-zero noise.
    expect(pdfBoxEntryV1('MediaBox', [0, 0, 8.400_01, 1_000])).toBe('/MediaBox [0 0 8.4 1000]');
  });
});

describe('encodePdf with production geometry', () => {
  const pixels = {
    width: 20,
    height: 10,
    data: new Uint8Array(20 * 10 * 4).fill(200),
  };

  it('writes bleed, trim and art boxes beside the media box', async () => {
    const geometry = pdfProductionGeometryV1({
      mediaWidthPx: 20, mediaHeightPx: 10, bleedPx: 2, dpi: 72, cropMarks: true,
    });
    const bytes = await encodePdf({ kind: 'rgba', pixels }, { compressor: null, production: geometry });
    const text = ASCII.decode(bytes);
    expect(text).toContain(pdfBoxEntryV1('MediaBox', geometry.mediaBox));
    expect(text).toContain(pdfBoxEntryV1('BleedBox', geometry.bleedBox));
    expect(text).toContain(pdfBoxEntryV1('TrimBox', geometry.trimBox));
    expect(text).toContain(pdfBoxEntryV1('ArtBox', geometry.artBox));
    // The artwork is translated into the crop-mark margin rather than sitting at
    // the page origin. The offset is the geometry's own, not a typed constant:
    // it moves with the bleed, and hard-coding it is what let a wrong margin sit
    // in this file looking correct.
    const [offsetX, offsetY] = geometry.artworkOffsetPt;
    expect(offsetX).toBe(2 + PDF_CROP_MARK_OFFSET_PT + PDF_CROP_MARK_LENGTH_PT);
    expect(text).toContain(`20 0 0 10 ${offsetX.toString()} ${offsetY.toString()} cm`);
    expect(text).toContain(' l S');
  });

  it('leaves the page byte-identical to before when no production geometry is given', async () => {
    const bytes = await encodePdf({ kind: 'rgba', pixels }, { compressor: null });
    const text = ASCII.decode(bytes);
    expect(text).toContain('/MediaBox [0 0 20 10]');
    expect(text).not.toContain('/TrimBox');
    expect(text).toContain('20 0 0 10 0 0 cm');
  });

  it('refuses a geometry measured against a different render', async () => {
    const geometry = pdfProductionGeometryV1({
      mediaWidthPx: 40, mediaHeightPx: 10, bleedPx: 2, dpi: 72, cropMarks: false,
    });
    await expect(encodePdf({ kind: 'rgba', pixels }, { compressor: null, production: geometry }))
      .rejects.toThrow(/does not match the image dimensions/u);
  });
});
