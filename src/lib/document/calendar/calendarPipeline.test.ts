import { describe, expect, it, vi } from 'vitest';

const { encodePixelsToBlobMock } = vi.hoisted(() => ({
  encodePixelsToBlobMock: vi.fn(),
}));

vi.mock('@/lib/export/exportFormats', async (orig) => {
  const actual = await orig<typeof import('@/lib/export/exportFormats')>();
  encodePixelsToBlobMock.mockImplementation(actual.encodePixelsToBlob);
  return { ...actual, encodePixelsToBlob: encodePixelsToBlobMock };
});

import { encodeTiff } from '@/lib/export/tiff';
import { isPhotoFrame } from '@/lib/layer/photoFrame';
import { findCalendarPageIdentity } from '@/lib/shell/calendarState';

import {
  addBleedToPixelBuffer,
  assignPhotosToCalendarSlots,
  buildCalendarPageDocument,
  buildCalendarPrintPdf,
  CALENDAR_PHOTO_MIN_LONG_EDGE,
  calendarPhotoTargetDimensions,
  decodeFittedCalendarPhoto,
  detectPhotoFocalPointFromRgba,
  extractCalendarPhotoFocus,
} from './calendarDocument';
import {
  CALENDAR_DESIGNS,
  CALENDAR_PAPERS,
  calendarPaletteColors,
  computeCalendarPageLayout,
  createDefaultCalendarSpec,
  type CalendarOrientation,
} from './calendarLayout';

describe('calendar photo ordering and smart focal point', () => {
  it('places photos into their EXIF capture months and fills remaining slots in order', () => {
    const marchPhoto = { key: 'mar', capturedAt: new Date(2026, 2, 14, 12, 0, 0).getTime() };
    const augPhoto = { key: 'aug', capturedAt: new Date(2026, 7, 22, 15, 30, 0).getTime() };
    const decPhoto = { key: 'dec', capturedAt: new Date(2026, 11, 25, 9, 0, 0).getTime() };
    const undated = { key: 'plain' };

    const assigned = assignPhotosToCalendarSlots([undated, decPhoto, augPhoto, marchPhoto], 2027, 1, 'date-taken');
    expect(assigned[3]?.key).toBe('mar');
    expect(assigned[8]?.key).toBe('aug');
    expect(assigned[12]?.key).toBe('dec');
    // Undated photo fills the first remaining month (January, slot 1).
    expect(assigned[1]?.key).toBe('plain');

    // Chosen order with 12 photos puts 1..12 on months 1..12 and reuses photo 1 on the cover.
    const twelve = Array.from({ length: 12 }, (_, idx) => ({ key: `p-${(idx + 1).toString()}` }));
    const chosen12 = assignPhotosToCalendarSlots(twelve, 2027, 1, 'chosen');
    expect(chosen12[0]?.key).toBe('p-1');
    expect(chosen12[1]?.key).toBe('p-1');
    expect(chosen12[12]?.key).toBe('p-12');

    // Chosen order with 13 photos assigns photo 1 to Cover and 2..13 to Jan..Dec.
    const thirteen = [...twelve, { key: 'p-13' }];
    const chosen13 = assignPhotosToCalendarSlots(thirteen, 2027, 1, 'chosen');
    expect(chosen13[0]?.key).toBe('p-1');
    expect(chosen13[1]?.key).toBe('p-2');
    expect(chosen13[12]?.key).toBe('p-13');
  });

  it('tracks an off-center high-detail subject rather than blindly cropping center', () => {
    const w = 64;
    const h = 48;
    const rgba = new Uint8Array(w * h * 4);
    // Smooth neutral sky backdrop.
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 210;
      rgba[i + 1] = 215;
      rgba[i + 2] = 220;
      rgba[i + 3] = 255;
    }
    // Crisp high-contrast subject block in the upper-right quadrant (x: 42..56, y: 8..22).
    for (let y = 8; y <= 22; y += 1) {
      for (let x = 42; x <= 56; x += 1) {
        const i = (y * w + x) * 4;
        const checker = (x + y) % 2 === 0;
        rgba[i] = checker ? 200 : 30;
        rgba[i + 1] = checker ? 90 : 25;
        rgba[i + 2] = checker ? 70 : 20;
      }
    }

    const focus = detectPhotoFocalPointFromRgba(rgba, w, h);
    expect(focus.x).toBeGreaterThan(0.65);
    expect(focus.y).toBeLessThan(0.42);
  });
});

describe('calendar live-layer documents and print-shop PDF export', () => {
  it('lays out all 4 designs across all 4 papers and orientations with valid in-bounds geometry', () => {
    const base = createDefaultCalendarSpec('en-US', new Date(Date.UTC(2026, 11, 26)));
    const spec = {
      ...base,
      year: 2027,
      showWeekNumbers: true,
      holidayCountry: 'US' as const,
      ownDays: [{ id: 'd1', month: 1, day: 7, label: 'Anna 7' }],
    };

    for (const design of CALENDAR_DESIGNS) {
      for (const paper of CALENDAR_PAPERS) {
        const orientations: readonly CalendarOrientation[] = paper.id === 'square' ? ['portrait'] : ['portrait', 'landscape'];
        for (const orientation of orientations) {
          const layout = computeCalendarPageLayout(
            { ...spec, design: design.id, paper: paper.id, orientation },
            design.id === 'poster' ? 0 : 1,
          );
          expect(layout.photoFrame.x).toBeGreaterThanOrEqual(0);
          expect(layout.photoFrame.y).toBeGreaterThanOrEqual(0);
          expect(layout.photoFrame.x + layout.photoFrame.w).toBeLessThanOrEqual(layout.width);
          expect(layout.photoFrame.y + layout.photoFrame.h).toBeLessThanOrEqual(layout.height);
          expect(layout.texts.length).toBeGreaterThan(4);
          // Own day dot is present on January 7 across all 4 designs.
          expect(layout.dots.length).toBeGreaterThan(0);
          if (design.id === 'desk') {
            expect(layout.foldLineY).toBe(Math.round(layout.height / 2));
          }
          if (design.id === 'strip') {
            expect(layout.texts.find((t) => t.id === 'st-days')?.x).toBe(layout.texts.find((t) => t.id === 'st-m')?.x);
          }
        }
      }
    }
  });

  it('builds a live-layer Document with photo frame, clipped photo, live text, and calendar identity', async () => {
    const base = createDefaultCalendarSpec('en-US', new Date(Date.UTC(2026, 11, 26)));
    const spec = {
      ...base,
      design: 'grid' as const,
      paper: 'a4' as const,
      orientation: 'portrait' as const,
      year: 2027,
      ownDays: [{ id: 'anna', month: 1, day: 7, label: 'Anna 7' }],
    };

    const photoPixels = {
      width: 40,
      height: 30,
      data: new Uint8Array(40 * 30 * 4).fill(180),
    };
    const built = await buildCalendarPageDocument({
      calendarId: 'testcal1',
      spec,
      pageIndex: 1,
      photo: { name: 'alpine-lake.jpg', pixels: photoPixels, focus: { x: 0.5, y: 0.5 } },
      dpiOverride: 36,
    });

    expect(findCalendarPageIdentity(built.document)).toEqual({ calendarId: 'testcal1', pageIndex: 1 });
    expect(built.document.layers.some(isPhotoFrame)).toBe(true);
    expect(built.document.layers.some((layer) => layer.clipToBelow && !layer.vector && !layer.text)).toBe(true);
    expect(built.document.layers.some((layer) => layer.text?.content === 'January')).toBe(true);
    expect(built.document.layers.some((layer) => layer.text?.content === 'Anna 7')).toBe(true);
    expect(built.composite.width).toBe(built.document.width);
    expect(built.composite.height).toBe(built.document.height);
  });

  it('produces a valid multi-page print-shop PDF with real bleed boxes, vector fold marks outside bleed, and sRGB ICC profile', async () => {
    const pageW = 120;
    const pageH = 160;
    const sample = { width: pageW, height: pageH, data: new Uint8Array(pageW * pageH * 4).fill(240) };
    const withBleed = addBleedToPixelBuffer(sample, 10);
    expect(withBleed.width).toBe(pageW + 20);
    expect(withBleed.height).toBe(pageH + 20);
    // Bleed zone carries pure paper ink — zero dark fold ticks painted inside BleedBox.
    expect(withBleed.data[(90 * withBleed.width + 2) * 4]).toBe(240);

    // Include one resized/cropped page to verify per-page dimension normalization never throws.
    const cropped = { width: 90, height: 110, data: new Uint8Array(90 * 110 * 4).fill(220) };
    const pages = Array.from({ length: 13 }, (_, idx) => ({
      dpi: 72,
      pixels: idx === 2 ? cropped : sample,
      foldLineY: 80,
    }));
    const pdfBlob = await buildCalendarPrintPdf({
      pages: pages.map(({ foldLineY }) => ({ foldLineY })),
      load: async (i) => pages[i]!,
      options: { bleedMm: 3, cropMarks: true, targetWidth: pageW, targetHeight: pageH },
    });
    const pdfBytes = new Uint8Array(await pdfBlob.arrayBuffer());

    const text = new TextDecoder('latin1').decode(pdfBytes);
    expect(text.startsWith('%PDF-1.7')).toBe(true);
    expect(text).toContain('/Count 13');
    expect(text).toContain('/MediaBox');
    expect(text).toContain('/BleedBox');
    expect(text).toContain('/TrimBox');
    expect(text).toContain('/ArtBox');
    expect(text).toContain('/ICCBased');
    // Hairline crop-mark stroke operators + dashed score marks strictly outside BleedBox.
    expect(text).toContain('0 G\n0.25 w\n0 J');
    expect(text).toContain('[2 2] 0 d');

    // Cancellation rethrows AbortError instead of falling back to RGBA.
    const aborted = new AbortController();
    aborted.abort();
    await expect(buildCalendarPrintPdf({
      pages: [{ foldLineY: pages[0]!.foldLineY }],
      load: async () => pages[0]!,
      options: { bleedMm: 3, cropMarks: true },
      signal: aborted.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('loads page n + 1 only after page n has been encoded into the print PDF', async () => {
    const sample = { width: 32, height: 48, data: new Uint8Array(32 * 48 * 4).fill(230) };
    const minimalJpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
    const events: string[] = [];
    const resolvers: (() => void)[] = [];

    const origImpl = encodePixelsToBlobMock.getMockImplementation();
    vi.stubGlobal('OffscreenCanvas', function OffscreenCanvasStub() {});
    encodePixelsToBlobMock.mockImplementation(() => new Promise<Blob>((resolve) => {
      const idx = resolvers.length;
      events.push(`encode-start:${idx}`);
      resolvers.push(() => {
        events.push(`encode-done:${idx}`);
        resolve(minimalJpeg);
      });
    }));

    try {
      const load = vi.fn(async (index: number) => {
        events.push(`load:${index}`);
        return { dpi: 72, pixels: sample };
      });
      const pdfPromise = buildCalendarPrintPdf({
        pages: [{}, {}, {}],
        load,
        options: { bleedMm: 0, cropMarks: false },
      });

      const flush = async () => {
        for (let k = 0; k < 5; k += 1) await Promise.resolve();
      };

      await flush();
      expect(load).toHaveBeenCalledTimes(1);
      expect(load).toHaveBeenLastCalledWith(0);
      expect(resolvers).toHaveLength(1);

      resolvers[0]!();
      await flush();
      expect(load).toHaveBeenCalledTimes(2);
      expect(load).toHaveBeenLastCalledWith(1);
      expect(resolvers).toHaveLength(2);

      resolvers[1]!();
      await flush();
      expect(load).toHaveBeenCalledTimes(3);
      expect(load).toHaveBeenLastCalledWith(2);
      expect(resolvers).toHaveLength(3);

      resolvers[2]!();
      const blob = await pdfPromise;
      expect(events).toEqual([
        'load:0', 'encode-start:0', 'encode-done:0',
        'load:1', 'encode-start:1', 'encode-done:1',
        'load:2', 'encode-start:2', 'encode-done:2',
      ]);
      const text = new TextDecoder('latin1').decode(new Uint8Array(await blob.arrayBuffer()));
      expect(text.startsWith('%PDF-1.7')).toBe(true);
      expect(text).toContain('/Count 3');
      expect(text).toContain('/Filter /DCTDecode');
      expect(encodePixelsToBlobMock).toHaveBeenCalledWith(expect.anything(), expect.anything(), false, undefined);

      // Owned buffers (ownedPixels or bleed copy) are transferred so main-thread pages detach immediately.
      encodePixelsToBlobMock.mockClear();
      encodePixelsToBlobMock.mockResolvedValue(minimalJpeg);
      await buildCalendarPrintPdf({
        pages: [{}],
        load: async () => ({ dpi: 72, pixels: { width: 32, height: 48, data: new Uint8Array(32 * 48 * 4).fill(230) } }),
        ownedPixels: true,
        options: { bleedMm: 0, cropMarks: false },
      });
      expect(encodePixelsToBlobMock).toHaveBeenCalledWith(expect.anything(), expect.anything(), true, undefined);
    } finally {
      vi.unstubAllGlobals();
      if (origImpl) encodePixelsToBlobMock.mockImplementation(origImpl);
    }
  });

  it('normalizes mid-encode abort errors and cancels during Writing PDF', async () => {
    const sample = { width: 16, height: 16, data: new Uint8Array(16 * 16 * 4).fill(210) };
    const minimalJpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const origImpl = encodePixelsToBlobMock.getMockImplementation();
    vi.stubGlobal('OffscreenCanvas', function OffscreenCanvasStub() {});

    try {
      // Mid-encode abort: worker pool rejects with plain Error('Export canceled.'), which must become AbortError.
      const encodeCtrl = new AbortController();
      encodePixelsToBlobMock.mockImplementation((_px, _opts, _transfer, sig?: AbortSignal) => new Promise<Blob>((_resolve, reject) => {
        sig?.addEventListener('abort', () => reject(new Error('Export canceled.')), { once: true });
      }));
      const pendingEncode = buildCalendarPrintPdf({
        pages: [{}],
        load: async () => ({ dpi: 72, pixels: sample }),
        options: { bleedMm: 0, cropMarks: false },
        signal: encodeCtrl.signal,
      });
      await Promise.resolve();
      encodeCtrl.abort();
      await expect(pendingEncode).rejects.toSatisfy((e: unknown) => e instanceof DOMException && e.name === 'AbortError');

      // Writing PDF abort: cancelling after pages finish encoding while encodePhotoPdf reads JPEG blobs.
      const writeCtrl = new AbortController();
      const abortingJpeg = new Blob([minimalJpegBytes], { type: 'image/jpeg' });
      const origSlice = abortingJpeg.slice.bind(abortingJpeg);
      abortingJpeg.slice = (...args) => {
        writeCtrl.abort();
        return origSlice(...args);
      };
      encodePixelsToBlobMock.mockResolvedValue(abortingJpeg);
      await expect(buildCalendarPrintPdf({
        pages: [{}],
        load: async () => ({ dpi: 72, pixels: sample }),
        options: { bleedMm: 0, cropMarks: false },
        signal: writeCtrl.signal,
      })).rejects.toSatisfy((e: unknown) => e instanceof DOMException && e.name === 'AbortError');
    } finally {
      vi.unstubAllGlobals();
      if (origImpl) encodePixelsToBlobMock.mockImplementation(origImpl);
    }
  });

  it('uses paper color under photos, groups desk fold guides, extracts live focus, detects custom edits, and uses real compositor for adjustments', async () => {
    const base = createDefaultCalendarSpec('en-US', new Date(Date.UTC(2026, 11, 26)));
    const graphite = calendarPaletteColors('graphite');
    const deskSpec = {
      ...base,
      design: 'desk' as const,
      paper: 'a4' as const,
      orientation: 'portrait' as const,
      paletteId: 'graphite' as const,
      colors: graphite,
      year: 2027,
      holidayCountry: 'US' as const,
    };

    const photoPixels = { width: 120, height: 60, data: new Uint8Array(120 * 60 * 4).fill(160) };
    const gpuComposite = vi.fn(async ({ document: doc }) => ({
      width: doc.width,
      height: doc.height,
      data: new Uint8Array(doc.width * doc.height * 4).fill(99),
    }));

    const built = await buildCalendarPageDocument({
      calendarId: 'testcal2',
      spec: deskSpec,
      pageIndex: 1,
      photo: {
        name: 'portrait.jpg',
        pixels: photoPixels,
        focus: { x: 0.25, y: 0.5 },
        preservedStyle: {
          effects: [{ id: 'e1', type: 'exposure', enabled: true, params: { exposure: 0.4, offset: 0, gamma: 1 } }],
          opacity: 1,
          blendMode: 'normal',
        },
      },
      dpiOverride: 36,
      renderComposite: gpuComposite,
    });

    // Photo Frame uses dark paper color (no #ffffff white halo on Graphite paper).
    const frame = built.document.layers.find(isPhotoFrame)!;
    expect(frame.vector?.shapes[0]?.fill.color).toBe(graphite.paper);

    // Real WebGL2 compositor callback ran because the photo carries an exposure adjustment.
    expect(gpuComposite).toHaveBeenCalledTimes(1);
    expect(built.composite.data[0]).toBe(99);

    // Desk Fold Line and FOLD label both sit inside the single Fold Guide group.
    const foldGroup = built.document.layers.find((l) => l.type === 'group' && l.name === 'Fold Guide')!;
    expect(foldGroup).toBeDefined();
    const foldChildren = built.document.layers.filter((l) => l.parentId === foldGroup.id);
    expect(foldChildren.some((l) => l.name === 'Fold Line')).toBe(true);
    expect(foldChildren.some((l) => l.text?.content === 'FOLD')).toBe(true);

    // Compact Desk holiday names truncate cleanly instead of wrapping 3 lines.
    expect(built.document.layers.some((l) => l.text?.content.startsWith('Martin Luther'))).toBe(true);

    // Live focus extraction recovers the photo's in-canvas placement.
    const extracted = extractCalendarPhotoFocus(built.document);
    expect(extracted.x).toBeCloseTo(0.25, 1);
  });

  it('keeps full-paper resolution floor on compact layouts, labels poster holidays, preserves >10 own days, and decodes TIFF fallback', async () => {
    // 24 MP photo decoded for a compact Desk tent frame still retains >= 3000 px long edge for later Strip/A3 switches.
    const deskTarget = calendarPhotoTargetDimensions(6000, 4000, { w: 1050, h: 1200 });
    expect(Math.max(deskTarget.w, deskTarget.h)).toBeGreaterThanOrEqual(CALENDAR_PHOTO_MIN_LONG_EDGE);
    // Small photos are never upscaled.
    const smallTarget = calendarPhotoTargetDimensions(800, 600, { w: 2200, h: 1600 });
    expect(smallTarget).toEqual({ w: 800, h: 600 });

    // Year Poster with US holidays + 12 own days labels holidays and does not drop entries past 10.
    const base = createDefaultCalendarSpec('en-US', new Date(Date.UTC(2026, 11, 26)));
    const ownDays = Array.from({ length: 12 }, (_, idx) => ({
      id: `od-${idx.toString()}`,
      month: idx + 1,
      day: 7,
      label: `Day${(idx + 1).toString()}`,
    }));
    const posterLayout = computeCalendarPageLayout(
      { ...base, design: 'poster', year: 2027, holidayCountry: 'US', ownDays },
      0,
    );
    const posterFooter = posterLayout.texts.find((t) => t.id === 'poster-foot');
    expect(posterFooter?.content).toContain('Day12');
    expect(posterFooter?.content).toContain('Martin Luther');

    // TIFF fallback decode works even when createImageBitmap is unavailable or rejects.
    const rawTiffPixels = new Uint8Array(16 * 12 * 4);
    for (let i = 0; i < rawTiffPixels.length; i += 4) {
      rawTiffPixels[i] = 180;
      rawTiffPixels[i + 1] = 120;
      rawTiffPixels[i + 2] = 60;
      rawTiffPixels[i + 3] = 255;
    }
    const tiffBytes = encodeTiff({ width: 16, height: 12, data: rawTiffPixels });
    const tiffFile = new File([new Uint8Array(tiffBytes)], 'sample.tif', { type: 'image/tiff' });
    const decoded = await decodeFittedCalendarPhoto(tiffFile, { w: 16, h: 12 });
    expect(decoded?.width).toBe(16);
    expect(decoded?.height).toBe(12);
    expect(decoded?.data[0]).toBe(180);
  });
});
