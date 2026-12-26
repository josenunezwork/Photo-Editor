// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EXPORT_PAPERS } from '@/lib/export/quickPresets';
import {
  computePrintLayout,
  defaultPrintOrientation,
  loadLastPrintChoice,
  paperSizeMm,
  PRINT_LAST_USED_STORAGE_KEY,
  printSharpnessCopy,
  saveLastPrintChoice,
} from './printLayout';

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe('printLayout', () => {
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
    const layout = computePrintLayout({
      photoWidthPx: 6000,
      photoHeightPx: 4000,
      paper: 'photo-10-15',
      orientation: 'landscape',
      mode: 'fill',
      marginMm: 10,
      exactWidthMm: 150,
      copies: 1,
      cutMarks: false,
    });
    expect(layout.sheetWidthMm).toBe(150);
    expect(layout.sheetHeightMm).toBe(100);
    expect(layout.cells).toHaveLength(1);
    expect(layout.cells[0]).toEqual({
      clipX: 0, clipY: 0, clipW: 150, clipH: 100,
      imgX: 0, imgY: 0, imgW: 150, imgH: 100,
    });
    expect(layout.isCropped).toBe(false);
    // 150 mm at 300 dpi = 1771.65 px -> 1772 × 1181, not 6000 × 4000
    expect(layout.targetPixels.width).toBe(1772);
    expect(layout.targetPixels.height).toBe(1181);

    const fourByThree = computePrintLayout({
      photoWidthPx: 4000,
      photoHeightPx: 3000,
      paper: 'photo-10-15',
      orientation: 'landscape',
      mode: 'fill',
      marginMm: 0,
      exactWidthMm: 150,
      copies: 1,
      cutMarks: false,
    });
    expect(fourByThree.isCropped).toBe(true);
    expect(fourByThree.cells[0]!.imgW).toBeCloseTo(150, 4);
    expect(fourByThree.cells[0]!.imgH).toBeCloseTo(112.5, 4);
    expect(fourByThree.cells[0]!.imgY).toBeCloseTo(-6.25, 4);
  });

  it('never upscales small photos and warns kindly below 150 dpi', () => {
    const layout = computePrintLayout({
      photoWidthPx: 800,
      photoHeightPx: 600,
      paper: 'a4',
      orientation: 'landscape',
      mode: 'fit',
      marginMm: 10,
      exactWidthMm: 200,
      copies: 1,
      cutMarks: false,
    });
    expect(layout.targetPixels).toEqual({ width: 800, height: 600 });
    expect(layout.effectiveDpi).toBeLessThan(150);
    expect(layout.isSoft).toBe(true);
    expect(printSharpnessCopy(layout.effectiveDpi).isSoft).toBe(true);
    expect(printSharpnessCopy(300)).toEqual({ text: 'Sharp at this size · 300 dots per inch', isSoft: false });
    expect(printSharpnessCopy(192)).toEqual({ text: 'Good at this size · about 190 dots per inch', isSoft: false });
    expect(printSharpnessCopy(62)).toEqual({
      text: 'Soft at this size · about 60 dots per inch. A smaller print looks sharper.',
      isSoft: true,
    });
  });

  it('places exact-size copies with thin cut marks inside the sheet bounds', () => {
    const layout = computePrintLayout({
      photoWidthPx: 3000,
      photoHeightPx: 2000,
      paper: 'a4',
      orientation: 'landscape',
      mode: 'exact',
      marginMm: 10,
      exactWidthMm: 100,
      copies: 4,
      cutMarks: true,
    });
    expect(layout.cells).toHaveLength(4);
    expect(layout.overflowsPaper).toBe(false);
    for (const cell of layout.cells) {
      expect(cell.clipW).toBeCloseTo(100, 4);
      expect(cell.clipH).toBeCloseTo(66.6667, 3);
    }
    expect(layout.cutMarks.length).toBeGreaterThan(0);
    for (const mark of layout.cutMarks) {
      expect(mark.x1).toBeGreaterThanOrEqual(0);
      expect(mark.x2).toBeLessThanOrEqual(layout.sheetWidthMm);
      expect(mark.y1).toBeGreaterThanOrEqual(0);
      expect(mark.y2).toBeLessThanOrEqual(layout.sheetHeightMm);
    }
  });

  it('keeps multi-up cut marks clear of every photo cell across fill, fit, and exact layouts', () => {
    for (const mode of ['fill', 'fit', 'exact'] as const) {
      for (const copies of [2, 4, 9] as const) {
        const layout = computePrintLayout({
          photoWidthPx: 4000,
          photoHeightPx: 3000,
          paper: 'a4',
          orientation: copies === 2 ? 'portrait' : 'landscape',
          mode,
          marginMm: 10,
          exactWidthMm: 70,
          copies,
          cutMarks: true,
        });
        expect(layout.cutMarks.length, `${mode} ${copies}-up should have cut marks`).toBeGreaterThan(0);
        for (const mark of layout.cutMarks) {
          const minX = Math.min(mark.x1, mark.x2);
          const maxX = Math.max(mark.x1, mark.x2);
          const minY = Math.min(mark.y1, mark.y2);
          const maxY = Math.max(mark.y1, mark.y2);
          for (const cell of layout.cells) {
            const overlapsX = maxX > cell.clipX - 0.5 && minX < cell.clipX + cell.clipW + 0.5;
            const overlapsY = maxY > cell.clipY - 0.5 && minY < cell.clipY + cell.clipH + 0.5;
            expect(overlapsX && overlapsY, `${mode} ${copies}-up mark touches a photo cell`).toBe(false);
          }
        }
      }
    }
  });

  it('defaults to Letter or A4 in Fit mode by region, remembers last choice on device, and survives corrupt or blocked storage', () => {
    expect(loadLastPrintChoice('en-US')).toEqual({ paper: 'letter', mode: 'fit', copies: 1, cutMarks: false });
    expect(loadLastPrintChoice('fr-CA')).toEqual({ paper: 'letter', mode: 'fit', copies: 1, cutMarks: false });
    expect(loadLastPrintChoice('es-MX')).toEqual({ paper: 'letter', mode: 'fit', copies: 1, cutMarks: false });
    expect(loadLastPrintChoice('fil-PH')).toEqual({ paper: 'letter', mode: 'fit', copies: 1, cutMarks: false });
    expect(loadLastPrintChoice('en-GB')).toEqual({ paper: 'a4', mode: 'fit', copies: 1, cutMarks: false });
    expect(loadLastPrintChoice('de-DE')).toEqual({ paper: 'a4', mode: 'fit', copies: 1, cutMarks: false });

    const chosen = { paper: 'photo-5-7' as const, mode: 'fill' as const, copies: 4 as const, cutMarks: true, marginMm: 10, exactWidthMm: 120, unit: 'in' as const };
    expect(saveLastPrintChoice(chosen)).toBe(true);
    expect(loadLastPrintChoice('de-DE')).toEqual(chosen);

    localStorage.setItem(PRINT_LAST_USED_STORAGE_KEY, '{');
    expect(loadLastPrintChoice('de-DE')).toEqual({ paper: 'a4', mode: 'fit', copies: 1, cutMarks: false });

    localStorage.setItem(PRINT_LAST_USED_STORAGE_KEY, JSON.stringify({ paper: 'unknown', mode: 'fit', copies: 1, cutMarks: false }));
    expect(loadLastPrintChoice('en-US')).toEqual({ paper: 'letter', mode: 'fit', copies: 1, cutMarks: false });

    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    expect(saveLastPrintChoice(chosen)).toBe(false);
    expect(loadLastPrintChoice('es-CL')).toEqual({ paper: 'letter', mode: 'fit', copies: 1, cutMarks: false });
  });
});
