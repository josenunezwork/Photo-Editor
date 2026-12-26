import { describe, expect, it } from 'vitest';

import { NO_COMMAND_FOR, SEARCH_ONLY_PHRASES } from '@/lib/command/searchWords';

import type { PdfBoxV1 } from './pdfProduction';
import { mirrorSampleIndex, renderPrintCellPixels } from './printBleed';
import { applyPaperSoftProof, applyPrintShadowLift } from './printPaperProof';
import { buildPrintPdf, pdfPtToMm, type PrintPdfImageAsset } from './printPdf';
import {
  computePrintDocumentPlan,
  defaultExactPresetId,
  evaluatePrintSharpness,
  formatPrinterMargin,
  packExactSlotsOnSheet,
  PRINT_BLEED_MM,
  PRINT_BLEED_SLUG_MM,
  printLiveDocExportSize,
  sheetOffsetToSourceOffset,
  sheetSizeMm,
  sourceOffsetToSheetOffset,
  type PrintDocumentPlan,
  type PrintPlanInput,
} from './printPlan';

const TINY_JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x01, 0x02, 0xff, 0xd9]);
const latin1 = new TextDecoder('latin1');

interface InspectedPdfPlacement {
  readonly xMm: number;
  readonly yMm: number;
  readonly wMm: number;
  readonly hMm: number;
  readonly name: string;
}

interface InspectedPdfPage {
  readonly mediaWidthMm: number;
  readonly mediaHeightMm: number;
  readonly bleedWidthMm: number;
  readonly bleedHeightMm: number;
  readonly trimWidthMm: number;
  readonly trimHeightMm: number;
  readonly images: readonly InspectedPdfPlacement[];
  readonly cropMarkCount: number;
  readonly captions: readonly string[];
}

function parsePdfBox(pageDict: string, name: string): PdfBoxV1 {
  const match = new RegExp(`/${name}\\s*\\[\\s*([-\\d.]+)\\s+([-\\d.]+)\\s+([-\\d.]+)\\s+([-\\d.]+)\\s*\\]`).exec(pageDict);
  if (!match) throw new Error(`PDF page is missing /${name}.`);
  return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
}

function inspectPrintPdf(bytes: Uint8Array): readonly InspectedPdfPage[] {
  const text = latin1.decode(bytes);
  const objectBodies = new Map<number, string>();
  const objRegex = /(\d+) 0 obj\n([\s\S]*?)\nendobj\n/g;
  let match: RegExpExecArray | null;
  while ((match = objRegex.exec(text)) !== null) objectBodies.set(Number(match[1]), match[2]!);

  const pages: InspectedPdfPage[] = [];
  for (const [, body] of objectBodies) {
    if (!body.includes('/Type /Page') || body.includes('/Type /Pages')) continue;
    const mediaBoxPt = parsePdfBox(body, 'MediaBox');
    const bleedBoxPt = parsePdfBox(body, 'BleedBox');
    const trimBoxPt = parsePdfBox(body, 'TrimBox');
    parsePdfBox(body, 'ArtBox');
    const contentsMatch = /\/Contents\s+(\d+)\s+0\s+R/.exec(body);
    const contentBody = contentsMatch ? (objectBodies.get(Number(contentsMatch[1])) ?? '') : '';
    const streamStart = contentBody.indexOf('stream\n');
    const streamEnd = contentBody.lastIndexOf('\nendstream');
    const stream = streamStart >= 0 && streamEnd > streamStart ? contentBody.slice(streamStart + 7, streamEnd) : '';

    const images: InspectedPdfPlacement[] = [];
    const imgRegex = /([-\d.]+)\s+0\s+0\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+cm\n\/(Im\d+)\s+Do/g;
    let imgMatch: RegExpExecArray | null;
    while ((imgMatch = imgRegex.exec(stream)) !== null) {
      images.push({
        wMm: pdfPtToMm(Number(imgMatch[1])),
        hMm: pdfPtToMm(Number(imgMatch[2])),
        xMm: pdfPtToMm(Number(imgMatch[3])),
        yMm: pdfPtToMm(Number(imgMatch[4])),
        name: imgMatch[5]!,
      });
    }

    const cropMarkCount = stream.match(/[-\d.]+\s+[-\d.]+\s+m\s+[-\d.]+\s+[-\d.]+\s+l\s+S/g)?.length ?? 0;
    const captions: string[] = [];
    const capRegex = /\(((?:\\.|[^\\)])*)\)\s+Tj/g;
    let capMatch: RegExpExecArray | null;
    while ((capMatch = capRegex.exec(stream)) !== null) {
      captions.push(capMatch[1]!.replace(/\\\(/g, '(').replace(/\\\)/g, ')').replace(/\\\\/g, '\\'));
    }

    pages.push({
      mediaWidthMm: pdfPtToMm(mediaBoxPt[2] - mediaBoxPt[0]),
      mediaHeightMm: pdfPtToMm(mediaBoxPt[3] - mediaBoxPt[1]),
      bleedWidthMm: pdfPtToMm(bleedBoxPt[2] - bleedBoxPt[0]),
      bleedHeightMm: pdfPtToMm(bleedBoxPt[3] - bleedBoxPt[1]),
      trimWidthMm: pdfPtToMm(trimBoxPt[2] - trimBoxPt[0]),
      trimHeightMm: pdfPtToMm(trimBoxPt[3] - trimBoxPt[1]),
      images,
      cropMarkCount,
      captions,
    });
  }
  return pages;
}

function buildPdfForPlan(plan: PrintDocumentPlan): Uint8Array {
  const assets: PrintPdfImageAsset[] = [];
  const cellAssetMap: Record<string, string> = {};
  const seen = new Map<string, string>();

  for (const page of plan.pages) {
    for (const cell of page.cells) {
      const key = `${cell.photoId}:${cell.rotationDeg}:${cell.targetBleedPixels.width}x${cell.targetBleedPixels.height}`;
      let assetId = seen.get(key);
      if (!assetId) {
        assetId = `a${assets.length.toString()}`;
        seen.set(key, assetId);
        assets.push({
          id: assetId,
          jpegBytes: TINY_JPEG,
          width: cell.targetBleedPixels.width,
          height: cell.targetBleedPixels.height,
        });
      }
      cellAssetMap[cell.cellId] = assetId;
    }
  }

  return buildPrintPdf({ plan, assets, cellAssetMap });
}

function baseInput(overrides: Partial<PrintPlanInput>): PrintPlanInput {
  return {
    photos: [{ id: 'p1', name: 'alpine-lake.jpg', widthPx: 4500, heightPx: 3000 }],
    sheet: 'a4',
    orientation: 'landscape',
    arrangement: 'single',
    mode: 'fit',
    printerMarginMm: 4,
    fitMarginMm: 10,
    exactWidthMm: 150,
    exactHeightMm: 100,
    copies: 1,
    contactCols: 4,
    contactRows: 5,
    contactShowNames: true,
    bleed: false,
    cutMarks: false,
    displayUnit: 'cm',
    ...overrides,
  };
}

describe('printPdf and printPlan across eight physical layouts', () => {
  it('1. 10 × 15 cm borderless fill with 3 mm bleed and crop marks produces exact MediaBox, BleedBox, and TrimBox', () => {
    const plan = computePrintDocumentPlan(baseInput({
      sheet: 'photo-10-15',
      orientation: 'landscape',
      arrangement: 'single',
      mode: 'fill',
      printerMarginMm: 0,
      bleed: true,
      cutMarks: true,
    }));
    const pages = inspectPrintPdf(buildPdfForPlan(plan));
    expect(pages).toHaveLength(1);
    const p = pages[0]!;
    expect(p.trimWidthMm).toBeCloseTo(150, 2);
    expect(p.trimHeightMm).toBeCloseTo(100, 2);
    expect(p.bleedWidthMm).toBeCloseTo(150 + PRINT_BLEED_MM * 2, 2);
    expect(p.bleedHeightMm).toBeCloseTo(100 + PRINT_BLEED_MM * 2, 2);
    expect(p.mediaWidthMm).toBeCloseTo(150 + (PRINT_BLEED_MM + PRINT_BLEED_SLUG_MM) * 2, 2);
    expect(p.mediaHeightMm).toBeCloseTo(100 + (PRINT_BLEED_MM + PRINT_BLEED_SLUG_MM) * 2, 2);
    expect(p.images).toHaveLength(1);
    expect(p.images[0]!.wMm).toBeCloseTo(156, 2);
    expect(p.images[0]!.hMm).toBeCloseTo(106, 2);
    expect(p.cropMarkCount).toBe(8);
  });

  it('2. 4 × 6 in borderless fill with moved crop produces exact 152.4 × 101.6 mm sheet', () => {
    const plan = computePrintDocumentPlan(baseInput({
      photos: [{ id: 'p1', name: 'portrait-crop.jpg', widthPx: 4000, heightPx: 3000 }],
      sheet: 'photo-4-6',
      orientation: 'landscape',
      arrangement: 'single',
      mode: 'fill',
      printerMarginMm: 0,
      cropOffsets: { p1: { x: 0, y: 0.8 } },
      displayUnit: 'in',
    }));
    expect(plan.isCropped).toBe(true);
    const cell = plan.pages[0]!.cells[0]!;
    // Moving cropOffset.y toward +1 shifts the top of the photo downward into the trim frame.
    expect(cell.imgRect.y).toBeGreaterThan(-2);
    expect(cell.imgRect.y).toBeLessThanOrEqual(0.01);

    const pages = inspectPrintPdf(buildPdfForPlan(plan));
    expect(pages).toHaveLength(1);
    expect(pages[0]!.mediaWidthMm).toBeCloseTo(152.4, 2);
    expect(pages[0]!.mediaHeightMm).toBeCloseTo(101.6, 2);
    expect(pages[0]!.images[0]!.wMm).toBeCloseTo(152.4, 2);
    expect(pages[0]!.images[0]!.hMm).toBeCloseTo(101.6, 2);
  });

  it('3. 13 × 18 cm fit respects printer margin and fit margin symmetrically', () => {
    const plan = computePrintDocumentPlan(baseInput({
      sheet: 'photo-13-18',
      orientation: 'landscape',
      arrangement: 'single',
      mode: 'fit',
      printerMarginMm: 4,
      fitMarginMm: 10,
    }));
    const pages = inspectPrintPdf(buildPdfForPlan(plan));
    expect(pages).toHaveLength(1);
    const p = pages[0]!;
    expect(p.mediaWidthMm).toBeCloseTo(180, 2);
    expect(p.mediaHeightMm).toBeCloseTo(130, 2);
    expect(p.images).toHaveLength(1);
    // 3:2 photo fitted inside 160 × 110 mm => 160 × 106.67 mm centered symmetrically.
    expect(p.images[0]!.wMm).toBeCloseTo(160, 2);
    expect(p.images[0]!.hMm).toBeCloseTo(106.67, 1);
    expect(p.images[0]!.xMm).toBeCloseTo(10, 2);
    expect(p.images[0]!.yMm).toBeCloseTo((130 - 106.6667) / 2, 1);
  });

  it('4. Square 15 × 15 cm print-shop PDF with 3 mm bleed and crop marks has exact square TrimBox and BleedBox', () => {
    const plan = computePrintDocumentPlan(baseInput({
      sheet: 'square-15',
      orientation: 'portrait',
      arrangement: 'single',
      mode: 'exact',
      exactWidthMm: 150,
      exactHeightMm: 150,
      printerMarginMm: 0,
      bleed: true,
      cutMarks: true,
    }));
    const pages = inspectPrintPdf(buildPdfForPlan(plan));
    expect(pages).toHaveLength(1);
    const p = pages[0]!;
    expect(p.trimWidthMm).toBeCloseTo(150, 2);
    expect(p.trimHeightMm).toBeCloseTo(150, 2);
    expect(p.bleedWidthMm).toBeCloseTo(156, 2);
    expect(p.bleedHeightMm).toBeCloseTo(156, 2);
    expect(p.images[0]!.wMm).toBeCloseTo(156, 2);
    expect(p.images[0]!.hMm).toBeCloseTo(156, 2);
    expect(p.cropMarkCount).toBe(8);
  });

  it('5. A4 exact 10 × 15 cm two copies on one sheet with cutting lines reuses one JPEG XObject', () => {
    const plan = computePrintDocumentPlan(baseInput({
      sheet: 'a4',
      orientation: 'portrait',
      arrangement: 'copies',
      mode: 'exact',
      exactWidthMm: 150,
      exactHeightMm: 100,
      copies: 2,
      printerMarginMm: 4,
      cutMarks: true,
    }));
    const pages = inspectPrintPdf(buildPdfForPlan(plan));
    expect(pages).toHaveLength(1);
    const p = pages[0]!;
    expect(p.mediaWidthMm).toBeCloseTo(210, 2);
    expect(p.mediaHeightMm).toBeCloseTo(297, 2);
    expect(p.images).toHaveLength(2);
    for (const img of p.images) {
      expect(img.wMm).toBeCloseTo(150, 2);
      expect(img.hMm).toBeCloseTo(100, 2);
    }
    expect(p.images[0]!.name).toBe(p.images[1]!.name);
    expect(p.cropMarkCount).toBeGreaterThan(0);
  });

  it('6. A3 exact 10 × 15 cm fill-sheet packs 5 prints via mixed-orientation shelf packing onto one A3 sheet', () => {
    const slots = packExactSlotsOnSheet(412, 289, 100, 150, 6, true);
    expect(slots.length).toBe(5);

    const plan = computePrintDocumentPlan(baseInput({
      sheet: 'a3',
      orientation: 'landscape',
      arrangement: 'copies',
      mode: 'exact',
      exactWidthMm: 100,
      exactHeightMm: 150,
      copies: 'fill-sheet',
      printerMarginMm: 4,
      cutMarks: true,
    }));
    const pages = inspectPrintPdf(buildPdfForPlan(plan));
    expect(pages).toHaveLength(1);
    const p = pages[0]!;
    expect(p.mediaWidthMm).toBeCloseTo(420, 2);
    expect(p.mediaHeightMm).toBeCloseTo(297, 2);
    expect(p.images).toHaveLength(5);
    for (const img of p.images) {
      const short = Math.min(img.wMm, img.hMm);
      const long = Math.max(img.wMm, img.hMm);
      expect(short).toBeCloseTo(100, 2);
      expect(long).toBeCloseTo(150, 2);
    }
  });

  it('7. A4 chosen project photos (6 photos) pack onto fewest sheets (3 sheets of 2 × 10×15 cm)', () => {
    const sixPhotos = Array.from({ length: 6 }, (_, i) => ({
      id: `proj-${i.toString()}`,
      name: `shot-${(i + 1).toString()}.jpg`,
      widthPx: i % 2 === 0 ? 4500 : 3000,
      heightPx: i % 2 === 0 ? 3000 : 4500,
    }));
    const plan = computePrintDocumentPlan(baseInput({
      photos: sixPhotos,
      sheet: 'a4',
      orientation: 'portrait',
      autoSheetOrientation: true,
      arrangement: 'pack',
      mode: 'exact',
      exactWidthMm: 150,
      exactHeightMm: 100,
      printerMarginMm: 4,
      cutMarks: true,
    }));
    const pages = inspectPrintPdf(buildPdfForPlan(plan));
    expect(pages).toHaveLength(3);
    for (const p of pages) {
      expect(p.mediaWidthMm).toBeCloseTo(210, 2);
      expect(p.mediaHeightMm).toBeCloseTo(297, 2);
      expect(p.images).toHaveLength(2);
      for (const img of p.images) {
        expect(Math.min(img.wMm, img.hMm)).toBeCloseTo(100, 2);
        expect(Math.max(img.wMm, img.hMm)).toBeCloseTo(150, 2);
      }
    }
  });

  it('8. A4 contact sheet 4 × 5 with 23 project photos spans 2 pages (20 + 3) with photo names', () => {
    const photos = Array.from({ length: 23 }, (_, i) => ({
      id: `c-${i.toString()}`,
      name: `product-${(i + 1).toString().padStart(2, '0')}.jpg`,
      widthPx: 3000,
      heightPx: 2000,
    }));
    const plan = computePrintDocumentPlan(baseInput({
      photos,
      sheet: 'a4',
      orientation: 'portrait',
      arrangement: 'contact',
      mode: 'fit',
      contactCols: 4,
      contactRows: 5,
      contactShowNames: true,
      projectTitle: 'Autumn Lookbook',
    }));
    const pages = inspectPrintPdf(buildPdfForPlan(plan));
    expect(pages).toHaveLength(2);
    expect(pages[0]!.mediaWidthMm).toBeCloseTo(210, 2);
    expect(pages[0]!.mediaHeightMm).toBeCloseTo(297, 2);
    expect(pages[0]!.images).toHaveLength(20);
    expect(pages[1]!.images).toHaveLength(3);
    expect(pages[0]!.captions).toContain('product-01.jpg');
    expect(pages[0]!.captions).toContain('product-20.jpg');
    expect(pages[1]!.captions).toContain('product-21.jpg');
    expect(pages[1]!.captions).toContain('product-23.jpg');
    expect(pages[0]!.captions.some((c) => c.includes('Autumn Lookbook'))).toBe(true);
    expect(pages[0]!.captions.some((c) => c.includes('Â'))).toBe(false);
  });
});

describe('mirrored bleed, sharpness verdicts, paper proof, and command search', () => {
  it('uses real photo overhang first and mirrors photo edges where no more photo remains', () => {
    expect(mirrorSampleIndex(-1, 4)).toBe(0);
    expect(mirrorSampleIndex(-2, 4)).toBe(1);
    expect(mirrorSampleIndex(4, 4)).toBe(3);
    expect(mirrorSampleIndex(5, 4)).toBe(2);

    // 18 × 10 photo placed into a 10 × 10 mm square with 3 mm bleed =>
    // left/right bleed has real photo pixels (cols 1..3 and 14..16), top/bottom bleed mirrors rows!
    const w = 18;
    const h = 10;
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const off = (y * w + x) * 4;
        data[off] = x * 10; // encodes source x
        data[off + 1] = y * 20; // encodes source y
        data[off + 2] = 100;
        data[off + 3] = 255;
      }
    }

    const rendered = renderPrintCellPixels(
      { width: w, height: h, data },
      {
        cellId: 'test',
        photoId: 'p',
        photoName: 'p.jpg',
        sourceWidthPx: w,
        sourceHeightPx: h,
        trimRect: { x: 3, y: 3, w: 10, h: 10 },
        bleedRect: { x: 0, y: 0, w: 16, h: 16 },
        imgRect: { x: -1, y: 3, w: 18, h: 10 },
        rotationDeg: 0,
        cropOffset: { x: 0, y: 0 },
        isCropped: true,
        effectiveDpi: 25.4,
        targetBleedPixels: { width: 16, height: 16 },
      },
    );

    // At center row y=8 (source y=5): x=0 corresponds to source x=1 (real overhang pixel => R=10, not mirrored R=40!).
    const leftBleedOff = (8 * 16 + 0) * 4;
    expect(rendered.data[leftBleedOff]).toBe(10);
    // At center col x=8 (source x=9): y=0 corresponds to source y=-3 => mirrors to source y=2 (G=40).
    const topBleedOff = (0 * 16 + 8) * 4;
    expect(rendered.data[topBleedOff + 1]).toBe(40);
    // Row y=2 (source y=-1) mirrors source y=0 (G=0).
    const nearTopBleedOff = (2 * 16 + 8) * 4;
    expect(rendered.data[nearTopBleedOff + 1]).toBe(0);
  });

  it('reports Sharp, Fine from an arm\'s length, and Too small with largest good size at 200 ppi', () => {
    const sharpPlan = computePrintDocumentPlan(baseInput({
      photos: [{ id: 'p1', name: 'hi.jpg', widthPx: 4500, heightPx: 3000 }],
      sheet: 'photo-10-15',
      mode: 'fill',
      printerMarginMm: 0,
    }));
    expect(sharpPlan.sharpness.tier).toBe('sharp');
    expect(sharpPlan.sharpness.headline).toBe('Sharp');

    const armsPlan = computePrintDocumentPlan(baseInput({
      photos: [{ id: 'p1', name: 'mid.jpg', widthPx: 1100, heightPx: 733 }],
      sheet: 'photo-10-15',
      mode: 'fill',
      printerMarginMm: 0,
    }));
    expect(armsPlan.sharpness.tier).toBe('arms-length');
    expect(armsPlan.sharpness.headline).toBe("Fine from an arm's length");

    // 850 × 567 px printed at 30 × 20 cm => 72 ppi, good up to 10.8 × 7.2 cm at 200 ppi.
    const smallPlan = computePrintDocumentPlan(baseInput({
      photos: [{ id: 'p1', name: 'tiny.jpg', widthPx: 850, heightPx: 567 }],
      sheet: 'a3',
      mode: 'exact',
      exactWidthMm: 300,
      exactHeightMm: 200,
      printerMarginMm: 0,
    }));
    const verdict = evaluatePrintSharpness(smallPlan.pages[0]!.cells, 'cm');
    expect(verdict.tier).toBe('too-small');
    expect(verdict.headline).toBe('Too small for this size: 72 of 200 points per inch');
    expect(verdict.detail).toBe('Good up to 10.8 × 7.2 cm');
  });

  it('lifts dark shadows without washing out blacks/highlights, amplifying near-black chroma noise, or mutating input, and simulates glossy/matt/plain paper', () => {
    const source = {
      width: 5,
      height: 1,
      data: Uint8Array.from([
        30, 30, 30, 255, // deep shadow
        128, 128, 128, 255, // midtone
        250, 250, 250, 255, // highlight
        0, 0, 0, 255, // pure black stays anchored
        1, 3, 1, 255, // near-black JPEG chroma noise must not bloom
      ]),
    };
    const snapshot = Uint8Array.from(source.data);

    const liftedPlain = applyPrintShadowLift(source, 'plain');
    expect(Array.from(source.data)).toEqual(Array.from(snapshot)); // pure: source untouched
    expect(liftedPlain.data[0]!).toBeGreaterThan(50); // shadow meaningfully opened
    expect(liftedPlain.data[8]!).toBeGreaterThanOrEqual(249); // highlight anchored
    expect(liftedPlain.data[12]!).toBe(0); // pure black stays pure black (not milky grey)
    expect(liftedPlain.data[17]! - liftedPlain.data[16]!).toBeLessThanOrEqual(4); // no green chroma noise bloom

    const glossy = applyPaperSoftProof(source, 'glossy');
    const matt = applyPaperSoftProof(source, 'matt');
    const plain = applyPaperSoftProof(source, 'plain');
    // Uncoated paper has higher black floor (duller blacks) and lower white reflectance than glossy.
    expect(plain.data[0]!).toBeGreaterThan(matt.data[0]!);
    expect(matt.data[0]!).toBeGreaterThan(glossy.data[0]!);
    expect(glossy.data[8]!).toBeGreaterThan(matt.data[8]!);
    expect(matt.data[8]!).toBeGreaterThan(plain.data[8]!);
  });

  it('removes bleed and soft proof from NO_COMMAND_FOR and routes both to File > Print', () => {
    const absentWords = NO_COMMAND_FOR.flatMap((entry) => entry.words);
    expect(absentWords).not.toContain('bleed');
    expect(absentWords).not.toContain('soft proof');
    expect(SEARCH_ONLY_PHRASES['bleed']).toEqual(['File > Print']);
    expect(SEARCH_ONLY_PHRASES['soft proof']).toEqual(['File > Print']);
  });

  it('exports 90-degree rotated prints of the open photo at full 300 dpi rather than downscaling by the wrong axis', () => {
    const plan = computePrintDocumentPlan(baseInput({
      photos: [{ id: 'p1', name: 'wide.jpg', widthPx: 6000, heightPx: 4000 }],
      sheet: 'a4',
      orientation: 'landscape',
      arrangement: 'copies',
      mode: 'exact',
      exactWidthMm: 150,
      exactHeightMm: 100,
      copies: 'fill-sheet',
      printerMarginMm: 4,
    }));
    const rotatedCells = plan.pages[0]!.cells.filter((c) => c.rotationDeg === 90);
    expect(rotatedCells.length).toBeGreaterThan(0);
    // 100 × 150 mm at 300 dpi needs 1181 × 1772 rotated => 1772 × 1181 unrotated (NOT 1181 × 787).
    const exportSize = printLiveDocExportSize(6000, 4000, rotatedCells);
    expect(exportSize).toEqual({ width: 1772, height: 1181 });
  });

  it('keeps custom paper width and height verbatim without silently swapping on orientation', () => {
    expect(sheetSizeMm('custom', 'portrait', { widthMm: 300, heightMm: 200 })).toEqual({ widthMm: 300, heightMm: 200 });
    const plan = computePrintDocumentPlan(baseInput({
      sheet: 'custom',
      customSheetMm: { widthMm: 300, heightMm: 200 },
      orientation: 'portrait',
    }));
    expect(plan.sheetWidthMm).toBe(300);
    expect(plan.sheetHeightMm).toBe(200);
    expect(plan.sheetOrientation).toBe('landscape');
  });

  it('applies source-axis crop offsets identically across unrotated and 90-degree rotated mixed-orientation copies', () => {
    // 4:3 photo packed onto A3 with copies='fill-sheet' at 10 × 15 cm -> 2 unrotated + 3 rotated 90° CW cells.
    const plan = computePrintDocumentPlan(baseInput({
      photos: [{ id: 'p1', name: 'four-three.jpg', widthPx: 4000, heightPx: 3000 }],
      sheet: 'a3',
      orientation: 'landscape',
      arrangement: 'copies',
      mode: 'exact',
      exactWidthMm: 150,
      exactHeightMm: 100,
      copies: 'fill-sheet',
      printerMarginMm: 4,
      cropOffsets: { p1: { x: 0, y: 1 } },
    }));
    const cells = plan.pages[0]!.cells;
    const unrotated = cells.find((c) => c.rotationDeg === 0)!;
    const rotated = cells.find((c) => c.rotationDeg === 90)!;
    expect(unrotated).toBeDefined();
    expect(rotated).toBeDefined();

    // Source top edge (sy = 0) aligns with unrotated trim top (imgY == trimY) AND rotated trim right (imgX + imgW == trimX + trimW).
    expect(unrotated.imgRect.y).toBeCloseTo(unrotated.trimRect.y, 4);
    expect(rotated.imgRect.x + rotated.imgRect.w).toBeCloseTo(rotated.trimRect.x + rotated.trimRect.w, 4);

    // Verify at pixel level: top row of source is red (240, 10, 10), bottom row is green (10, 240, 10).
    const sw = 16;
    const sh = 12;
    const data = new Uint8Array(sw * sh * 4);
    for (let y = 0; y < sh; y += 1) {
      for (let x = 0; x < sw; x += 1) {
        const off = (y * sw + x) * 4;
        data[off] = y === 0 ? 240 : 10;
        data[off + 1] = y === sh - 1 ? 240 : 10;
        data[off + 2] = 10;
        data[off + 3] = 255;
      }
    }
    const smallRotCell = { ...rotated, targetBleedPixels: { width: 10, height: 15 } };
    const renderedRot = renderPrintCellPixels({ width: sw, height: sh, data }, smallRotCell);
    // Rightmost column of rotated output corresponds to source top row (red), leftmost column is NOT bottom row (green cropped off).
    const rightMidOff = (7 * 10 + 9) * 4;
    const leftMidOff = (7 * 10 + 0) * 4;
    expect(renderedRot.data[rightMidOff]).toBeGreaterThan(180);
    expect(renderedRot.data[leftMidOff + 1]).toBeLessThan(80);

    // Round-trip coordinate transform for both orientations.
    const sample = { x: 0.4, y: -0.7 };
    expect(sheetOffsetToSourceOffset(sourceOffsetToSheetOffset(sample, 90), 90)).toEqual(sample);
  });

  it('computes "Good up to" from the requested frame when an exact print overflows the paper', () => {
    const plan = computePrintDocumentPlan(baseInput({
      photos: [{ id: 'p1', name: 'small.jpg', widthPx: 1200, heightPx: 800 }],
      sheet: 'a4',
      orientation: 'landscape',
      arrangement: 'single',
      mode: 'exact',
      exactWidthMm: 450,
      exactHeightMm: 300,
      printerMarginMm: 4,
    }));
    expect(plan.overflowsPaper).toBe(true);
    // 1200 × 800 px at 200 ppi = 15.24 × 10.16 cm -> "Good up to 15.2 × 10.2 cm" (not paper-clipped A4).
    expect(plan.sharpness.detail).toBe('Good up to 15.2 × 10.2 cm');
  });

  it('aligns regional default presets, inch/mm printer margin formatting, and Flate-compressed ICC streams', () => {
    expect(defaultExactPresetId('in')).toBe('photo-4-6');
    expect(defaultExactPresetId('cm')).toBe('photo-10-15');
    expect(formatPrinterMargin(0, 'in', 'Borderless')).toBe('Borderless');
    expect(formatPrinterMargin(3.81, 'in', 'Borderless')).toBe('0.15 in');
    expect(formatPrinterMargin(4, 'cm', 'Borderless')).toBe('4 mm');

    const plan = computePrintDocumentPlan(baseInput({ sheet: 'photo-10-15', mode: 'fill', printerMarginMm: 0 }));
    const bytes = buildPrintPdf({
      plan,
      assets: [{ id: 'a0', jpegBytes: TINY_JPEG, width: 100, height: 100 }],
      cellAssetMap: { [plan.pages[0]!.cells[0]!.cellId]: 'a0' },
      colorProfile: Uint8Array.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]),
      colorProfileFlate: true,
    });
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text).toContain('/N 3 /Filter /FlateDecode');
  });
});
