import { describe, expect, it } from 'vitest';
import {
  PDF_CROP_MARK_LENGTH_PT,
  PDF_CROP_MARK_OFFSET_PT,
  pdfBoxEntryV1,
  pdfCropMarkOperatorsV1,
  pdfProductionGeometryV1,
} from './pdfProduction';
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
    const margin = PDF_CROP_MARK_OFFSET_PT + PDF_CROP_MARK_LENGTH_PT;
    expect(plain.artworkOffsetPt).toEqual([0, 0]);
    expect(marked.artworkOffsetPt).toEqual([margin, margin]);
    expect(marked.mediaBox[2]).toBeCloseTo(plain.mediaBox[2] + margin * 2, 4);
    // The artwork itself is the same size either way; only the page grew.
    expect(marked.artworkWidthPt).toBe(plain.artworkWidthPt);
    expect(marked.trimBox[0]).toBeCloseTo(plain.trimBox[0] + margin, 4);
  });

  it('draws eight marks, all of them outside the trim and clear of it', () => {
    const geometry = pdfProductionGeometryV1({
      mediaWidthPx: 400, mediaHeightPx: 300, bleedPx: 8, dpi: 72, cropMarks: true,
    });
    const operators = pdfCropMarkOperatorsV1(geometry);
    const lines = operators.split('\n').filter((line) => line.endsWith(' l S'));
    expect(lines).toHaveLength(8);
    const [left, bottom, right, top] = geometry.trimBox;
    for (const line of lines) {
      const numbers = line.split(' ').filter((token) => /^-?[\d.]+$/u.test(token)).map(Number);
      const [x0, y0, x1, y1] = numbers as [number, number, number, number];
      const horizontal = y0 === y1;
      if (horizontal) {
        // A horizontal mark sits on a trim edge and lives entirely outside it.
        expect([y0 === bottom, y0 === top]).toContain(true);
        expect(Math.max(x0, x1) <= left - PDF_CROP_MARK_OFFSET_PT
          || Math.min(x0, x1) >= right + PDF_CROP_MARK_OFFSET_PT).toBe(true);
      } else {
        expect([x0 === left, x0 === right]).toContain(true);
        expect(Math.max(y0, y1) <= bottom - PDF_CROP_MARK_OFFSET_PT
          || Math.min(y0, y1) >= top + PDF_CROP_MARK_OFFSET_PT).toBe(true);
      }
    }
    // Marks never intrude on the printed area.
    expect(operators).toContain('0 G');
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
    // the page origin.
    expect(text).toContain('20 0 0 10 18 18 cm');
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
