import { describe, expect, it } from 'vitest';

import { NO_COMMAND_FOR, SEARCH_ONLY_PHRASES } from '@/lib/command/searchWords';

import type { PdfBoxV1 } from './pdfProduction';
import { buildPrintPdf, pdfFontCanSpell, pdfPtToMm, printTextKey, type PrintPdfImageAsset } from './printPdf';
import { applyPaperSoftProof, applyPrintShadowLift, mirrorSampleIndex, renderPrintCellPixels } from './printPixels';
import {
  computePrintDocumentPlan, defaultExactPresetId, evaluatePrintSharpness, formatPrinterMargin,
  packExactSlotsOnSheet, PRINT_BLEED_MM, PRINT_BLEED_SLUG_MM, printLiveDocExportSize,
  sheetOffsetToSourceOffset, sheetSizeMm, sourceOffsetToSheetOffset,
  type PrintDocumentPlan, type PrintPlanInput,
} from './printPlan';

const TINY_JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x01, 0x02, 0xff, 0xd9]);
const latin1 = new TextDecoder('latin1');

function parseBox(dict: string, name: string): PdfBoxV1 {
  const m = new RegExp(`/${name}\\s*\\[\\s*([-\\d.]+)\\s+([-\\d.]+)\\s+([-\\d.]+)\\s+([-\\d.]+)\\s*\\]`).exec(dict);
  if (!m) throw new Error(`Missing /${name}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
}

function inspectPdf(bytes: Uint8Array) {
  const text = latin1.decode(bytes), objs = new Map<number, string>();
  for (const m of text.matchAll(/(\d+) 0 obj\n([\s\S]*?)\nendobj\n/g)) objs.set(Number(m[1]), m[2]!);
  return [...objs.values()].filter((b) => b.includes('/Type /Page') && !b.includes('/Type /Pages')).map((body) => {
    const [media, bleed, trim] = (['MediaBox', 'BleedBox', 'TrimBox'] as const).map((n) => parseBox(body, n)) as [PdfBoxV1, PdfBoxV1, PdfBoxV1];
    parseBox(body, 'ArtBox');
    const cBody = objs.get(Number(/\/Contents\s+(\d+)\s+0\s+R/.exec(body)?.[1] ?? -1)) ?? '';
    const s0 = cBody.indexOf('stream\n'), s1 = cBody.lastIndexOf('\nendstream');
    const stream = s0 >= 0 && s1 > s0 ? cBody.slice(s0 + 7, s1) : '';
    const images = [...stream.matchAll(/([-\d.]+)\s+0\s+0\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+cm\n\/(Im\d+)\s+Do/g)]
      .map((m) => ({ wMm: pdfPtToMm(Number(m[1])), hMm: pdfPtToMm(Number(m[2])), xMm: pdfPtToMm(Number(m[3])), yMm: pdfPtToMm(Number(m[4])), name: m[5]! }));
    const captions = [...stream.matchAll(/\(((?:\\.|[^\\)])*)\)\s+Tj/g)]
      .map((m) => m[1]!.replace(/\\\(/g, '(').replace(/\\\)/g, ')').replace(/\\\\/g, '\\'));
    return {
      mediaW: pdfPtToMm(media[2] - media[0]), mediaH: pdfPtToMm(media[3] - media[1]),
      bleedW: pdfPtToMm(bleed[2] - bleed[0]), bleedH: pdfPtToMm(bleed[3] - bleed[1]),
      trimW: pdfPtToMm(trim[2] - trim[0]), trimH: pdfPtToMm(trim[3] - trim[1]),
      images, cropMarks: stream.match(/[-\d.]+\s+[-\d.]+\s+m\s+[-\d.]+\s+[-\d.]+\s+l\s+S/g)?.length ?? 0, captions,
    };
  });
}

function buildPdfFor(plan: PrintDocumentPlan): Uint8Array {
  const assets: PrintPdfImageAsset[] = [], map: Record<string, string> = {}, seen = new Map<string, string>();
  for (const cell of plan.pages.flatMap((p) => p.cells)) {
    const k = `${cell.photoId}:${cell.rotationDeg}:${cell.targetBleedPixels.width}x${cell.targetBleedPixels.height}`;
    let id = seen.get(k);
    if (!id) { id = `a${assets.length.toString()}`; seen.set(k, id); assets.push({ id, jpegBytes: TINY_JPEG, width: cell.targetBleedPixels.width, height: cell.targetBleedPixels.height }); }
    map[cell.cellId] = id;
  }
  return buildPrintPdf({ plan, assets, cellAssetMap: map });
}

const baseInput = (overrides: Partial<PrintPlanInput>): PrintPlanInput => ({
  photos: [{ id: 'p1', name: 'alpine-lake.jpg', widthPx: 4500, heightPx: 3000 }],
  sheet: 'a4', orientation: 'landscape', arrangement: 'single', mode: 'fit',
  printerMarginMm: 4, fitMarginMm: 10, exactWidthMm: 150, exactHeightMm: 100,
  copies: 1, contactCols: 4, contactRows: 5, contactShowNames: true,
  bleed: false, cutMarks: false, displayUnit: 'cm', ...overrides,
});

describe('printPdf and printPlan across eight physical layouts', () => {
  it('1. 10×15 cm full-bleed with 3 mm bleed and crop marks sets exact Media/Bleed/Trim boxes', () => {
    const p = inspectPdf(buildPdfFor(computePrintDocumentPlan(baseInput({ sheet: 'photo-10-15', mode: 'fill', printerMarginMm: 0, bleed: true, cutMarks: true }))))[0]!;
    expect(p.trimW).toBeCloseTo(150, 2); expect(p.trimH).toBeCloseTo(100, 2);
    expect(p.bleedW).toBeCloseTo(150 + PRINT_BLEED_MM * 2, 2); expect(p.bleedH).toBeCloseTo(100 + PRINT_BLEED_MM * 2, 2);
    expect(p.mediaW).toBeCloseTo(150 + (PRINT_BLEED_MM + PRINT_BLEED_SLUG_MM) * 2, 2);
    expect(p.mediaH).toBeCloseTo(100 + (PRINT_BLEED_MM + PRINT_BLEED_SLUG_MM) * 2, 2);
    expect(p.images[0]!.wMm).toBeCloseTo(156, 2); expect(p.images[0]!.hMm).toBeCloseTo(106, 2);
    expect(p.cropMarks).toBe(8);
  });

  it('2. 4×6 in borderless fill with moved crop stays 152.4×101.6 mm', () => {
    const plan = computePrintDocumentPlan(baseInput({ photos: [{ id: 'p1', name: 'p.jpg', widthPx: 4000, heightPx: 3000 }], sheet: 'photo-4-6', mode: 'fill', printerMarginMm: 0, cropOffsets: { p1: { x: 0, y: 0.8 } }, displayUnit: 'in' }));
    expect(plan.isCropped).toBe(true);
    expect(plan.pages[0]!.cells[0]!.imgRect.y).toBeGreaterThan(-2);
    const p = inspectPdf(buildPdfFor(plan))[0]!;
    expect(p.mediaW).toBeCloseTo(152.4, 2); expect(p.mediaH).toBeCloseTo(101.6, 2);
    expect(p.images[0]!.wMm).toBeCloseTo(152.4, 2); expect(p.images[0]!.hMm).toBeCloseTo(101.6, 2);
  });

  it('3. 13×18 cm fit centers photo symmetrically inside margin', () => {
    const p = inspectPdf(buildPdfFor(computePrintDocumentPlan(baseInput({ sheet: 'photo-13-18', mode: 'fit', printerMarginMm: 4, fitMarginMm: 10 }))))[0]!;
    expect(p.mediaW).toBeCloseTo(180, 2); expect(p.mediaH).toBeCloseTo(130, 2);
    expect(p.images[0]!.wMm).toBeCloseTo(160, 2); expect(p.images[0]!.hMm).toBeCloseTo(106.67, 1);
    expect(p.images[0]!.xMm).toBeCloseTo(10, 2);
  });

  it('4. Square 15×15 cm print-shop PDF with 3 mm bleed and crop marks has exact square boxes', () => {
    const p = inspectPdf(buildPdfFor(computePrintDocumentPlan(baseInput({ sheet: 'square-15', orientation: 'portrait', mode: 'exact', exactWidthMm: 150, exactHeightMm: 150, printerMarginMm: 0, bleed: true, cutMarks: true }))))[0]!;
    expect(p.trimW).toBeCloseTo(150, 2); expect(p.trimH).toBeCloseTo(150, 2);
    expect(p.bleedW).toBeCloseTo(156, 2); expect(p.images[0]!.wMm).toBeCloseTo(156, 2);
    expect(p.cropMarks).toBe(8);
  });

  it('5. A4 exact 10×15 cm 2-up reuses one JPEG XObject and draws cut marks', () => {
    const p = inspectPdf(buildPdfFor(computePrintDocumentPlan(baseInput({ orientation: 'portrait', arrangement: 'copies', mode: 'exact', copies: 2, cutMarks: true }))))[0]!;
    expect(p.mediaW).toBeCloseTo(210, 2); expect(p.mediaH).toBeCloseTo(297, 2);
    expect(p.images).toHaveLength(2);
    expect(p.images[0]!.name).toBe(p.images[1]!.name);
    expect(p.images[0]!.wMm).toBeCloseTo(150, 2); expect(p.images[0]!.hMm).toBeCloseTo(100, 2);
    expect(p.cropMarks).toBeGreaterThan(0);
  });

  it('6. A3 exact 10×15 cm Max packs 5 prints via mixed-orientation shelves', () => {
    expect(packExactSlotsOnSheet(412, 289, 100, 150, 6, true)).toHaveLength(5);
    const p = inspectPdf(buildPdfFor(computePrintDocumentPlan(baseInput({ sheet: 'a3', arrangement: 'copies', mode: 'exact', exactWidthMm: 100, exactHeightMm: 150, copies: 'fill-sheet', cutMarks: true }))))[0]!;
    expect(p.mediaW).toBeCloseTo(420, 2); expect(p.images).toHaveLength(5);
    for (const img of p.images) { expect(Math.min(img.wMm, img.hMm)).toBeCloseTo(100, 2); expect(Math.max(img.wMm, img.hMm)).toBeCloseTo(150, 2); }
  });

  it('7. A4 chosen project photos (6) pack onto fewest sheets (3 sheets of 2)', () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ id: `proj-${i}`, name: `shot-${i + 1}.jpg`, widthPx: i % 2 === 0 ? 4500 : 3000, heightPx: i % 2 === 0 ? 3000 : 4500 }));
    const pages = inspectPdf(buildPdfFor(computePrintDocumentPlan(baseInput({ photos: six, orientation: 'portrait', autoSheetOrientation: true, arrangement: 'pack', mode: 'exact', cutMarks: true }))));
    expect(pages).toHaveLength(3);
    for (const p of pages) { expect(p.images).toHaveLength(2); expect(Math.min(p.images[0]!.wMm, p.images[0]!.hMm)).toBeCloseTo(100, 2); }
  });

  it('8. A4 contact sheet 4×5 with 23 photos spans 2 pages with clean Helvetica captions', () => {
    const photos = Array.from({ length: 23 }, (_, i) => ({ id: `c-${i}`, name: `product-${String(i + 1).padStart(2, '0')}.jpg`, widthPx: 3000, heightPx: 2000 }));
    const pages = inspectPdf(buildPdfFor(computePrintDocumentPlan(baseInput({ photos, orientation: 'portrait', arrangement: 'contact', projectTitle: 'Autumn Lookbook' }))));
    expect(pages).toHaveLength(2);
    expect(pages[0]!.images).toHaveLength(20); expect(pages[1]!.images).toHaveLength(3);
    expect(pages[0]!.captions).toContain('product-01.jpg'); expect(pages[1]!.captions).toContain('product-23.jpg');
    expect(pages[0]!.captions.some((c) => c.includes('Autumn Lookbook'))).toBe(true);
    expect(pages[0]!.captions.some((c) => c.includes('Â'))).toBe(false);
  });
});

describe('project photos on paper', () => {
  const mixed = [
    { id: 'wide', name: 'wide.jpg', widthPx: 4500, heightPx: 3000 },
    { id: 'tall', name: 'tall.jpg', widthPx: 3000, heightPx: 4500 },
  ];

  it('prints every chosen photo in Single, one a sheet, turning the ones of the other shape', () => {
    for (const [mode, bleed] of [['fit', false], ['fill', false], ['fill', true], ['exact', false]] as const) {
      const plan = computePrintDocumentPlan(baseInput({ photos: mixed, mode, bleed }));
      expect(plan.pages.map((p) => p.cells.map((c) => [c.photoId, c.rotationDeg])), `${mode} ${String(bleed)}`).toEqual([[['wide', 0]], [['tall', 90]]]);
      expect(new Set(plan.pages.flatMap((p) => p.cells.map((c) => c.cellId))).size).toBe(2);
    }
  });

  it('turns copies when that saves a sheet, and tells the paper edge from the printer margin', () => {
    const two = computePrintDocumentPlan(baseInput({ arrangement: 'copies', mode: 'exact', copies: 2 }));
    expect(two.pages.map((p) => p.cells.length)).toEqual([2]);
    const whole = computePrintDocumentPlan(baseInput({ mode: 'exact', exactWidthMm: 297, exactHeightMm: 210 }));
    expect([whole.overflowsPaper, whole.reachesPrinterMargin]).toEqual([false, true]);
    expect(whole.pages[0]!.cells[0]!.trimRect).toEqual({ x: 0, y: 0, w: 297, h: 210 });
  });

  it('crops evenly instead of stretching when a file is not the shape the project remembers', () => {
    const w = 40, h = 40, data = new Uint8Array(w * h * 4).fill(255);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const o = (y * w + x) * 4; data[o] = x * 5; data[o + 1] = y * 5; }
    const out = renderPrintCellPixels({ width: w, height: h, data }, {
      cellId: 't', photoId: 'p', photoName: 'p', trimRect: { x: 0, y: 0, w: 40, h: 20 }, bleedRect: { x: 0, y: 0, w: 40, h: 20 }, imgRect: { x: 0, y: 0, w: 40, h: 20 },
      rotationDeg: 0, cropOffset: { x: 0, y: 0 }, isCropped: false, effectiveDpi: 25.4, targetBleedPixels: { width: 40, height: 20 },
    });
    const last = (19 * 40 + 39) * 4;
    expect([out.data[0], out.data[1], out.data[last], out.data[last + 1]]).toEqual([0, 50, 195, 145]);
  });

  it('places a picture of a name the PDF font cannot spell, and keeps ordinary names as text', () => {
    expect([pdfFontCanSpell('José’s “hero” – 1.jpg'), pdfFontCanSpell('Мария.jpg'), pdfFontCanSpell('東京.jpg')]).toEqual([true, false, false]);
    const plan = computePrintDocumentPlan(baseInput({ photos: [{ ...mixed[0]!, name: 'Мария.jpg' }, { ...mixed[1]!, name: 'plain.jpg' }], arrangement: 'contact' }));
    const cells = plan.pages[0]!.cells, caption = cells[0]!.caption!;
    const page = inspectPdf(buildPrintPdf({
      plan, assets: ['photo', 'words'].map((id) => ({ id, jpegBytes: TINY_JPEG, width: 10, height: 10 })),
      cellAssetMap: Object.fromEntries(cells.map((c) => [c.cellId, 'photo'])),
      textAssetMap: { [printTextKey(caption.text, caption.w, caption.fontSizePt)]: 'words' },
    }))[0]!;
    const words = page.images.find((i) => i.name === 'Im1')!;
    expect(page.captions).toEqual(['plain.jpg']);
    expect(words.wMm).toBeCloseTo(caption.w, 2);
    expect(words.xMm).toBeCloseTo(caption.x, 2);
    expect(page.mediaH - words.yMm - words.hMm).toBeCloseTo(caption.y, 2);
  });
});

describe('mirrored bleed, sharpness, paper proof, rotation, and search words', () => {
  it('uses real photo overhang first and mirrors edges where no more photo remains', () => {
    expect([mirrorSampleIndex(-1, 4), mirrorSampleIndex(-2, 4), mirrorSampleIndex(4, 4), mirrorSampleIndex(5, 4)]).toEqual([0, 1, 3, 2]);
    const w = 18, h = 10, data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const o = (y * w + x) * 4; data[o] = x * 10; data[o + 1] = y * 20; data[o + 2] = 100; data[o + 3] = 255; }
    const rendered = renderPrintCellPixels({ width: w, height: h, data }, {
      cellId: 't', photoId: 'p', photoName: 'p.jpg',
      trimRect: { x: 3, y: 3, w: 10, h: 10 }, bleedRect: { x: 0, y: 0, w: 16, h: 16 }, imgRect: { x: -1, y: 3, w: 18, h: 10 },
      rotationDeg: 0, cropOffset: { x: 0, y: 0 }, isCropped: true, effectiveDpi: 25.4, targetBleedPixels: { width: 16, height: 16 },
    });
    expect(rendered.data[(8 * 16 + 0) * 4]).toBe(10); // real overhang on left
    expect(rendered.data[(0 * 16 + 8) * 4 + 1]).toBe(40); // mirrored top edge
    expect(rendered.data[(2 * 16 + 8) * 4 + 1]).toBe(0);
  });

  it('reports Sharp, Fine from an arm\'s length, and Too small with unclipped max good size', () => {
    expect(computePrintDocumentPlan(baseInput({ sheet: 'photo-10-15', mode: 'fill', printerMarginMm: 0 })).sharpness.headline).toBe('Sharp');
    expect(computePrintDocumentPlan(baseInput({ photos: [{ id: 'p1', name: 'm.jpg', widthPx: 1100, heightPx: 733 }], sheet: 'photo-10-15', mode: 'fill', printerMarginMm: 0 })).sharpness.headline).toBe("Fine from an arm's length");
    const small = computePrintDocumentPlan(baseInput({ photos: [{ id: 'p1', name: 't.jpg', widthPx: 850, heightPx: 567 }], sheet: 'a3', mode: 'exact', exactWidthMm: 300, exactHeightMm: 200, printerMarginMm: 0 }));
    const v = evaluatePrintSharpness(small.pages[0]!.cells, 'cm');
    expect(v.headline).toBe('Too small for this size: 72 of 200 points per inch');
    expect(v.detail).toBe('Good up to 10.8 × 7.2 cm');
    const overflow = computePrintDocumentPlan(baseInput({ photos: [{ id: 'p1', name: 's.jpg', widthPx: 1200, heightPx: 800 }], mode: 'exact', exactWidthMm: 450, exactHeightMm: 300 }));
    expect(overflow.overflowsPaper).toBe(true);
    expect(overflow.sharpness.detail).toBe('Good up to 15.2 × 10.2 cm');
  });

  it('lifts dark shadows cleanly without noise bloom or pure-black washout, and ranks glossy/matt/plain stocks', () => {
    const src = { width: 5, height: 1, data: Uint8Array.from([30, 30, 30, 255, 128, 128, 128, 255, 250, 250, 250, 255, 0, 0, 0, 255, 1, 3, 1, 255]) };
    const snap = Uint8Array.from(src.data);
    const lifted = applyPrintShadowLift(src, 'plain');
    expect(Array.from(src.data)).toEqual(Array.from(snap));
    expect(lifted.data[0]!).toBeGreaterThan(50);
    expect(lifted.data[8]!).toBeGreaterThanOrEqual(249);
    expect(lifted.data[12]!).toBe(0);
    expect(lifted.data[17]! - lifted.data[16]!).toBeLessThanOrEqual(4);
    const [g, m, pl] = (['glossy', 'matt', 'plain'] as const).map((s) => applyPaperSoftProof(src, s)) as [typeof src, typeof src, typeof src];
    expect(pl.data[0]!).toBeGreaterThan(m.data[0]!); expect(m.data[0]!).toBeGreaterThan(g.data[0]!);
    expect(g.data[8]!).toBeGreaterThan(m.data[8]!); expect(m.data[8]!).toBeGreaterThan(pl.data[8]!);
  });

  it('keeps 90° rotated exports at 300 dpi, source-axis crop consistent, custom sheets unswapped, Flate ICC, and search words routed', () => {
    const rotPlan = computePrintDocumentPlan(baseInput({ photos: [{ id: 'p1', name: 'w.jpg', widthPx: 6000, heightPx: 4000 }], arrangement: 'copies', mode: 'exact', copies: 'fill-sheet' }));
    expect(printLiveDocExportSize(6000, 4000, rotPlan.pages[0]!.cells.filter((c) => c.rotationDeg === 90))).toEqual({ width: 1772, height: 1181 });

    const mix = computePrintDocumentPlan(baseInput({ photos: [{ id: 'p1', name: 'f.jpg', widthPx: 4000, heightPx: 3000 }], sheet: 'a3', arrangement: 'copies', mode: 'exact', copies: 'fill-sheet', cropOffsets: { p1: { x: 0, y: 1 } } }));
    const c0 = mix.pages[0]!.cells.find((c) => c.rotationDeg === 0)!, c90 = mix.pages[0]!.cells.find((c) => c.rotationDeg === 90)!;
    expect(c0.imgRect.y).toBeCloseTo(c0.trimRect.y, 4);
    expect(c90.imgRect.x + c90.imgRect.w).toBeCloseTo(c90.trimRect.x + c90.trimRect.w, 4);
    expect(sheetOffsetToSourceOffset(sourceOffsetToSheetOffset({ x: 0.4, y: -0.7 }, 90), 90)).toEqual({ x: 0.4, y: -0.7 });

    expect(sheetSizeMm('custom', 'portrait', { widthMm: 300, heightMm: 200 })).toEqual({ widthMm: 300, heightMm: 200 });
    expect([defaultExactPresetId('in'), defaultExactPresetId('cm'), formatPrinterMargin(3.81, 'in', 'Borderless')]).toEqual(['photo-4-6', 'photo-10-15', '0.15 in']);

    const flatePdf = buildPrintPdf({ plan: computePrintDocumentPlan(baseInput({ sheet: 'photo-10-15', mode: 'fill', printerMarginMm: 0 })), assets: [{ id: 'a0', jpegBytes: TINY_JPEG, width: 100, height: 100 }], cellAssetMap: { 'p0-c0-alpine-lake.jpg': 'a0', 'p0-c0-p1': 'a0' }, colorProfile: Uint8Array.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]), colorProfileFlate: true });
    expect(latin1.decode(flatePdf)).toContain('/N 3 /Filter /FlateDecode');

    const absentWords = NO_COMMAND_FOR.flatMap((e) => e.words);
    expect(absentWords).not.toContain('bleed'); expect(absentWords).not.toContain('soft proof');
    expect(SEARCH_ONLY_PHRASES['bleed']).toEqual(['File > Print']);
    expect(SEARCH_ONLY_PHRASES['soft proof']).toEqual(['File > Print']);
  });
});
