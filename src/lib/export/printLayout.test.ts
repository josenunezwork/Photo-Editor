// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EXPORT_PAPERS } from '@/lib/export/quickPresets';
import {
  buildPrintPageCss,
  defaultPrintOrientation,
  loadLastPrintChoice,
  paperMadeFor,
  paperSizeMm,
  PRINT_LAST_USED_STORAGE_KEY,
  saveLastPrintChoice,
} from './printLayout';
import { computePrintDocumentPlan } from './printPlan';

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe('printLayout', () => {
  it('prints a card made as A5 on A5, either way round, and takes no paper from a picture for screens', () => {
    expect(paperMadeFor({ width: 1748, height: 2480, dpi: 300 })).toBe('a5');
    expect(paperMadeFor({ width: 2100, height: 1500, dpi: 300 })).toBe('photo-5-7');
    expect(paperMadeFor({ width: 1080, height: 1350, dpi: 72 })).toBeNull();
    expect(paperMadeFor({ width: 612, height: 792, dpi: 72 })).toBeNull();
  });

  it('uses the shared EXPORT_PAPERS list with all nine paper sizes at exact physical dimensions', () => {
    expect(Object.keys(EXPORT_PAPERS)).toEqual([
      'photo-10-15', 'photo-13-18', 'a5', 'a4', 'a3', 'letter', 'photo-4-6', 'photo-5-7', 'photo-8-10',
    ]);
    expect(paperSizeMm('photo-10-15', 'landscape')).toEqual({ widthMm: 150, heightMm: 100 });
    expect(paperSizeMm('photo-13-18', 'portrait')).toEqual({ widthMm: 130, heightMm: 180 });
    expect(paperSizeMm('a5', 'portrait')).toEqual({ widthMm: 148, heightMm: 210 });
    expect(paperSizeMm('a4', 'portrait')).toEqual({ widthMm: 210, heightMm: 297 });
    expect(paperSizeMm('a3', 'landscape')).toEqual({ widthMm: 420, heightMm: 297 });
    expect(paperSizeMm('letter', 'portrait')).toEqual({ widthMm: 215.9, heightMm: 279.4 });
    expect(paperSizeMm('photo-4-6', 'landscape')).toEqual({ widthMm: 152.4, heightMm: 101.6 });
    expect(paperSizeMm('photo-5-7', 'portrait')).toEqual({ widthMm: 127, heightMm: 177.8 });
    expect(paperSizeMm('photo-8-10', 'portrait')).toEqual({ widthMm: 203.2, heightMm: 254 });
  });

  it('turns the paper with the photo and flips for 2-up so each copy matches the photo shape', () => {
    expect(defaultPrintOrientation(4000, 3000, 1)).toBe('landscape');
    expect(defaultPrintOrientation(3000, 4000, 1)).toBe('portrait');
    expect(defaultPrintOrientation(4000, 3000, 2)).toBe('portrait');
    expect(defaultPrintOrientation(3000, 4000, 2)).toBe('landscape');
    expect(defaultPrintOrientation(4000, 3000, 4)).toBe('landscape');
  });

  it('fills 10 × 15 cm edge to edge, reports overhang when aspect ratios differ, and caps print pixels at 300 dpi', () => {
    const plan = computePrintDocumentPlan({
      photos: [{ id: 'p1', name: 'hero.jpg', widthPx: 6000, heightPx: 4000 }],
      sheet: 'photo-10-15',
      orientation: 'landscape',
      arrangement: 'single',
      mode: 'fill',
      printerMarginMm: 0,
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
    });
    expect(plan.sheetWidthMm).toBe(150);
    expect(plan.sheetHeightMm).toBe(100);
    const cell = plan.pages[0]!.cells[0]!;
    expect(cell.trimRect).toEqual({ x: 0, y: 0, w: 150, h: 100 });
    expect(cell.imgRect).toEqual({ x: 0, y: 0, w: 150, h: 100 });
    expect(plan.isCropped).toBe(false);
    // 150 mm at 300 dpi = 1771.65 px -> 1772 × 1181, not 6000 × 4000
    expect(cell.targetBleedPixels).toEqual({ width: 1772, height: 1181 });

    const fourByThree = computePrintDocumentPlan({
      photos: [{ id: 'p1', name: 'four-three.jpg', widthPx: 4000, heightPx: 3000 }],
      sheet: 'photo-10-15',
      orientation: 'landscape',
      arrangement: 'single',
      mode: 'fill',
      printerMarginMm: 0,
      fitMarginMm: 0,
      exactWidthMm: 150,
      exactHeightMm: 100,
      copies: 1,
      contactCols: 4,
      contactRows: 5,
      contactShowNames: true,
      bleed: false,
      cutMarks: false,
      displayUnit: 'cm',
    });
    expect(fourByThree.isCropped).toBe(true);
    expect(fourByThree.pages[0]!.cells[0]!.imgRect.w).toBeCloseTo(150, 4);
    expect(fourByThree.pages[0]!.cells[0]!.imgRect.h).toBeCloseTo(112.5, 4);
    expect(fourByThree.pages[0]!.cells[0]!.imgRect.y).toBeCloseTo(-6.25, 4);
  });

  it('never upscales small photos and flags below 150 ppi as too small', () => {
    const plan = computePrintDocumentPlan({
      photos: [{ id: 'p1', name: 'small.jpg', widthPx: 800, heightPx: 600 }],
      sheet: 'a4',
      orientation: 'landscape',
      arrangement: 'single',
      mode: 'fit',
      printerMarginMm: 4,
      fitMarginMm: 10,
      exactWidthMm: 200,
      exactHeightMm: 150,
      copies: 1,
      contactCols: 4,
      contactRows: 5,
      contactShowNames: true,
      bleed: false,
      cutMarks: false,
      displayUnit: 'cm',
    });
    const cell = plan.pages[0]!.cells[0]!;
    expect(cell.targetBleedPixels).toEqual({ width: 800, height: 600 });
    expect(cell.effectiveDpi).toBeLessThan(150);
    expect(plan.sharpness.tier).toBe('too-small');
  });

  it('keeps multi-up cut marks clear of every photo cell across fill, fit, and exact layouts', () => {
    for (const mode of ['fill', 'fit', 'exact'] as const) {
      for (const copies of [2, 4, 9] as const) {
        const plan = computePrintDocumentPlan({
          photos: [{ id: 'p1', name: 'photo.jpg', widthPx: 4000, heightPx: 3000 }],
          sheet: 'a4',
          orientation: copies === 2 ? 'portrait' : 'landscape',
          arrangement: 'copies',
          mode,
          printerMarginMm: 4,
          fitMarginMm: 10,
          exactWidthMm: 70,
          exactHeightMm: 52.5,
          copies,
          contactCols: 4,
          contactRows: 5,
          contactShowNames: true,
          bleed: false,
          cutMarks: true,
          displayUnit: 'cm',
        });
        const page = plan.pages[0]!;
        expect(page.cutMarks.length, `${mode} ${copies}-up should have cut marks`).toBeGreaterThan(0);
        for (const mark of page.cutMarks) {
          const minX = Math.min(mark.x1, mark.x2);
          const maxX = Math.max(mark.x1, mark.x2);
          const minY = Math.min(mark.y1, mark.y2);
          const maxY = Math.max(mark.y1, mark.y2);
          for (const cell of page.cells) {
            const overlapsX = maxX > cell.trimRect.x - 0.5 && minX < cell.trimRect.x + cell.trimRect.w + 0.5;
            const overlapsY = maxY > cell.trimRect.y - 0.5 && minY < cell.trimRect.y + cell.trimRect.h + 0.5;
            expect(overlapsX && overlapsY, `${mode} ${copies}-up mark touches a photo cell`).toBe(false);
          }
        }
      }
    }
  });

  it('emits multi-page print CSS at exact physical sheet dimensions', () => {
    const css = buildPrintPageCss(210, 297);
    expect(css).toContain('size: 210.00mm 297.00mm');
    expect(css).toContain('[data-print-page]');
    expect(css).toContain('break-after: page');
  });

  it('defaults to Letter or A4 in Fit mode by region, remembers last choice including exact preset & copies, and survives corrupt or blocked storage', () => {
    expect(loadLastPrintChoice('en-US')).toEqual({ paper: 'letter', mode: 'fit', copies: 1, cutMarks: false });
    expect(loadLastPrintChoice('fr-CA')).toEqual({ paper: 'letter', mode: 'fit', copies: 1, cutMarks: false });
    expect(loadLastPrintChoice('es-MX')).toEqual({ paper: 'letter', mode: 'fit', copies: 1, cutMarks: false });
    expect(loadLastPrintChoice('fil-PH')).toEqual({ paper: 'letter', mode: 'fit', copies: 1, cutMarks: false });
    expect(loadLastPrintChoice('en-GB')).toEqual({ paper: 'a4', mode: 'fit', copies: 1, cutMarks: false });
    expect(loadLastPrintChoice('de-DE')).toEqual({ paper: 'a4', mode: 'fit', copies: 1, cutMarks: false });

    const chosen = {
      paper: 'photo-5-7' as const,
      mode: 'exact' as const,
      copies: 6 as const,
      cutMarks: true,
      marginMm: 10,
      exactWidthMm: 150,
      exactHeightMm: 150,
      exactPresetId: 'square-15',
      unit: 'cm' as const,
    };
    expect(saveLastPrintChoice(chosen)).toBe(true);
    expect(loadLastPrintChoice('de-DE')).toEqual(chosen);

    const fillSheet = { paper: 'a3' as const, mode: 'exact' as const, copies: 'fill-sheet' as const, cutMarks: true };
    expect(saveLastPrintChoice(fillSheet)).toBe(true);
    expect(loadLastPrintChoice('en-US')).toEqual(fillSheet);

    localStorage.setItem(PRINT_LAST_USED_STORAGE_KEY, '{');
    expect(loadLastPrintChoice('de-DE')).toEqual({ paper: 'a4', mode: 'fit', copies: 1, cutMarks: false });

    localStorage.setItem(PRINT_LAST_USED_STORAGE_KEY, JSON.stringify({ paper: 'unknown', mode: 'fit', copies: 1, cutMarks: false }));
    expect(loadLastPrintChoice('en-US')).toEqual({ paper: 'letter', mode: 'fit', copies: 1, cutMarks: false });

    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    expect(saveLastPrintChoice(chosen)).toBe(false);
    expect(loadLastPrintChoice('es-CL')).toEqual({ paper: 'letter', mode: 'fit', copies: 1, cutMarks: false });
  });
});
