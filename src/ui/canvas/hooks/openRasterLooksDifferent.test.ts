// @vitest-environment jsdom
import { zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { appendActiveNotification, appendNotificationHistory, operationNotificationPolicy, type EditorNotification, type NotificationPolicy } from '@/lib/platform/notifications';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import {
  OPEN_RASTER_LOOKS_DIFFERENT_SENTENCE,
  OPEN_RASTER_OPEN_FINISHED_PICTURE_LABEL,
  OPEN_RASTER_OPEN_REPLACE_KEY,
  openRasterFinishedPictureFileName,
  openRasterLooksDifferentMessage,
  shouldCheckOpenRasterAppearance,
} from './openImportCopy';
import { scheduleOpenRasterAppearanceCheck } from './openRasterLooksDifferent';
import {
  LinearDownsampleAccumulator,
  downsampleBitmapLinear,
  downsampleRgbaLinear,
  measureOpenRasterPixelDifference,
  openRasterBandRows,
} from './openRasterPixelDiff';
import { recordSavedRevertFile } from './savedRevertSource';

function solidRgba(width: number, height: number, rgba: readonly [number, number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }
  return data;
}

function paintRect(
  data: Uint8Array,
  width: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgba: readonly [number, number, number, number],
): void {
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = rgba[0];
      data[i + 1] = rgba[1];
      data[i + 2] = rgba[2];
      data[i + 3] = rgba[3];
    }
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  useEditorStore.setState({ document: null, resourceBridge: null, automationDocumentIsolationActive: false });
});

describe('measureOpenRasterPixelDifference', () => {
  it('treats identical images and faint per-channel differences as matching', () => {
    const a = solidRgba(40, 30, [120, 140, 160, 255]);
    const b = solidRgba(40, 30, [128, 134, 165, 255]);
    expect(measureOpenRasterPixelDifference(a, a, 40, 30).different).toBe(false);
    expect(measureOpenRasterPixelDifference(a, b, 40, 30).different).toBe(false);
  });

  it('detects when more than 1% of 4x4 blocks differ by more than 12 in one channel', () => {
    // 40x40 -> 10x10 = 100 blocks. 1 block (1%) is not > 1%; 2 blocks (2%) is.
    const base = solidRgba(40, 40, [80, 100, 120, 255]);
    const oneBlock = new Uint8Array(base);
    paintRect(oneBlock, 40, 0, 0, 4, 4, [120, 100, 120, 255]);
    expect(measureOpenRasterPixelDifference(base, oneBlock, 40, 40).different).toBe(false);

    const twoBlocks = new Uint8Array(oneBlock);
    paintRect(twoBlocks, 40, 4, 0, 8, 4, [120, 100, 120, 255]);
    const result = measureOpenRasterPixelDifference(base, twoBlocks, 40, 40);
    expect(result.different).toBe(true);
    expect(result.differingBlocks).toBe(2);
    expect(result.totalBlocks).toBe(100);
  });

  it('lays both images on white first so transparent pixels with different hidden RGB match while opacity differences register', () => {
    const clearBlack = solidRgba(32, 32, [0, 0, 0, 0]);
    const clearRed = solidRgba(32, 32, [255, 0, 0, 0]);
    expect(measureOpenRasterPixelDifference(clearBlack, clearRed, 32, 32).different).toBe(false);

    const whiteOpaque = solidRgba(32, 32, [255, 255, 255, 255]);
    expect(measureOpenRasterPixelDifference(clearBlack, whiteOpaque, 32, 32).different).toBe(false);

    const halfBlack = solidRgba(32, 32, [0, 0, 0, 128]);
    const solidBlack = solidRgba(32, 32, [0, 0, 0, 255]);
    expect(measureOpenRasterPixelDifference(halfBlack, solidBlack, 32, 32).different).toBe(true);
  });
});

describe('linear-light fractional downsampler', () => {
  it('averages high-contrast pixels in linear light and weights RGB by alpha coverage', () => {
    // 4x4 checkerboard of white (255) and black (0) -> 1x1 linear average is 0.5 linear = ~188 sRGB (not 128).
    const checker = new Uint8Array(4 * 4 * 4);
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 4; x += 1) {
        const i = (y * 4 + x) * 4;
        const v = (x + y) % 2 === 0 ? 255 : 0;
        checker[i] = v;
        checker[i + 1] = v;
        checker[i + 2] = v;
        checker[i + 3] = 255;
      }
    }
    const downChecker = downsampleRgbaLinear(checker, 4, 4, 1, 1);
    expect(downChecker[0]).toBeGreaterThanOrEqual(186);
    expect(downChecker[0]).toBeLessThanOrEqual(189);
    expect(downChecker[3]).toBe(255);

    // Half opaque red + half fully transparent black -> straight red at 50% alpha (no dark halo).
    const halfClear = new Uint8Array(4 * 2 * 4);
    paintRect(halfClear, 4, 0, 0, 2, 2, [255, 0, 0, 255]);
    paintRect(halfClear, 4, 2, 0, 4, 2, [0, 0, 0, 0]);
    const downAlpha = downsampleRgbaLinear(halfClear, 4, 2, 1, 1);
    expect(downAlpha[0]).toBe(255);
    expect(downAlpha[1]).toBe(0);
    expect(downAlpha[2]).toBe(0);
    expect(downAlpha[3]).toBe(128);
  });

  it('streams identically across arbitrary band splits and bounds strip pixels on 16384x16384 images', () => {
    const srcW = 300;
    const srcH = 200;
    const src = new Uint8Array(srcW * srcH * 4);
    for (let y = 0; y < srcH; y += 1) {
      for (let x = 0; x < srcW; x += 1) {
        const i = (y * srcW + x) * 4;
        const bright = ((x ^ y) & 1) === 0 ? 255 : 0;
        src[i] = bright;
        src[i + 1] = (x * 7) & 255;
        src[i + 2] = (y * 11) & 255;
        src[i + 3] = (x + y) % 5 === 0 ? 128 : 255;
      }
    }
    const whole = downsampleRgbaLinear(src, srcW, srcH, 256, 171);
    const streamed = new LinearDownsampleAccumulator(srcW, srcH, 256, 171);
    for (let y0 = 0; y0 < srcH; y0 += 13) {
      const rows = Math.min(13, srcH - y0);
      streamed.addBand(src.subarray(y0 * srcW * 4, (y0 + rows) * srcW * 4), y0, rows);
    }
    expect(streamed.finish()).toEqual(whole);
    expect(openRasterBandRows(16_384, 16_384) * 16_384).toBeLessThanOrEqual(200_000);
  });

  it('downsamples larger ImageBitmaps in strips and stops cleanly on mid-band abort', async () => {
    const srcW = 800;
    const srcH = 600;
    let activeController: AbortController | null = null;
    let drawCalls = 0;
    const drawImage = vi.fn(() => {
      drawCalls += 1;
      if (drawCalls === 2) activeController?.abort();
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      clearRect: vi.fn(),
      drawImage,
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: solidRgba(w, h, [200, 100, 50, 255]) }),
    } as unknown as CanvasRenderingContext2D);

    const bitmap = { width: srcW, height: srcH, close: vi.fn() } as unknown as ImageBitmap;
    const ok = await downsampleBitmapLinear(bitmap, 64, 32);
    expect(ok).not.toBeNull();
    expect(ok?.length).toBe(64 * 32 * 4);
    expect(ok?.[0]).toBe(200);
    expect(ok?.[1]).toBe(100);
    expect(ok?.[2]).toBe(50);

    drawCalls = 0;
    activeController = new AbortController();
    const aborted = await downsampleBitmapLinear(bitmap, 64, 32, { signal: activeController.signal, yieldBetweenBands: true });
    expect(aborted).toBeNull();
    expect(drawCalls).toBe(2);
  });
});

describe('scheduleOpenRasterAppearanceCheck', () => {
  it('replaces the open notice in place and reads mergedimage.png on demand from the saved file', async () => {
    const doc = createBlankDocument(16, 16, 'poster');
    const rendered = { width: 16, height: 16, data: solidRgba(16, 16, [20, 30, 40, 255]) };
    const mergedRgba = solidRgba(16, 16, [220, 40, 30, 255]);
    const mergedBytes = encodeRgba8Png({ width: 16, height: 16, data: mergedRgba });
    const oraArchive = zipSync({ 'mergedimage.png': [mergedBytes, { level: 0 }] });
    const oraFile = new File([oraArchive.slice().buffer], 'poster.ora', { type: 'image/openraster' });
    if (typeof oraFile.arrayBuffer !== 'function') {
      Object.defineProperty(oraFile, 'arrayBuffer', { value: async () => oraArchive.slice().buffer });
    }
    recordSavedRevertFile(doc.id, { kind: 'openraster', file: oraFile });

    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 16, height: 16, close: vi.fn() })));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: () => ({ data: new Uint8ClampedArray(mergedRgba) }),
    } as unknown as CanvasRenderingContext2D);

    useEditorStore.setState({ document: doc });

    const initialNotice: EditorNotification = {
      id: 1,
      createdAt: 0,
      message: 'Opened poster.ora · Unsupported <text> element was omitted from the editable import.',
      tone: 'info',
      ...operationNotificationPolicy(doc.id, 'info'),
      replaceKey: OPEN_RASTER_OPEN_REPLACE_KEY,
    };
    let active: EditorNotification[] = appendActiveNotification([], initialNotice);
    let history: EditorNotification[] = appendNotificationHistory([], initialNotice);
    const openedFiles: File[] = [];
    const showToast = vi.fn((message: string, tone = 'info' as const, action?: { label: string; run: () => void }, _details?: unknown, policy?: unknown) => {
      const nextNotice: EditorNotification = {
        id: active.length + 2,
        createdAt: 1,
        message,
        tone,
        ...(action ? { action } : {}),
        ...(policy as NotificationPolicy),
      };
      active = appendActiveNotification(active, nextNotice);
      history = appendNotificationHistory(history, nextNotice);
    });

    scheduleOpenRasterAppearanceCheck({
      documentId: doc.id,
      revision: doc.revision,
      fileName: 'poster.ora',
      warningSummary: 'Unsupported <text> element was omitted from the editable import.',
      mergedBytes,
      showToast: showToast as never,
      compositor: {
        caps: { colorBufferFloat: true } as never,
        captureCompositeSampleAsync: vi.fn(async () => rendered),
      },
      openFinishedPicture: (pngFile) => { openedFiles.push(pngFile); },
    });

    await vi.waitFor(() => { expect(showToast).toHaveBeenCalledTimes(1); });
    expect(active).toHaveLength(1);
    expect(history).toHaveLength(1);
    expect(active[0]?.message).toBe(
      openRasterLooksDifferentMessage('poster.ora', 'Unsupported <text> element was omitted from the editable import.'),
    );
    expect(active[0]?.message).toContain(OPEN_RASTER_LOOKS_DIFFERENT_SENTENCE);
    expect(active[0]?.tone).toBe('info');
    expect(active[0]?.action?.label).toBe(OPEN_RASTER_OPEN_FINISHED_PICTURE_LABEL);

    active[0]?.action?.run();
    await vi.waitFor(() => { expect(openedFiles).toHaveLength(1); });
    expect(openedFiles[0]?.name).toBe(openRasterFinishedPictureFileName('poster.ora'));
    expect(openedFiles[0]?.name).toBe('poster (finished picture).png');
    expect(openedFiles[0]?.type).toBe('image/png');
    expect(openedFiles[0]?.size).toBe(mergedBytes.byteLength);
    recordSavedRevertFile(doc.id, null);
  });

  it('stops silently when the document revision changes before comparison finishes', async () => {
    const doc = createBlankDocument(16, 16, 'poster');
    const pending: { resolve?: (value: { width: number; height: number; data: Uint8Array } | null) => void } = {};
    const captureCompositeSampleAsync = vi.fn(
      (_doc: unknown, _maxEdge?: number, signal?: AbortSignal) => new Promise<{ width: number; height: number; data: Uint8Array } | null>((resolve) => {
        pending.resolve = resolve;
        signal?.addEventListener('abort', () => resolve(null));
      }),
    );

    useEditorStore.setState({ document: doc });

    const showToast = vi.fn();
    scheduleOpenRasterAppearanceCheck({
      documentId: doc.id,
      revision: doc.revision,
      fileName: 'poster.ora',
      warningSummary: null,
      mergedBytes: encodeRgba8Png({ width: 16, height: 16, data: solidRgba(16, 16, [255, 0, 0, 255]) }),
      showToast: showToast as never,
      compositor: { caps: { colorBufferFloat: true } as never, captureCompositeSampleAsync },
    });

    await vi.waitFor(() => { expect(captureCompositeSampleAsync).toHaveBeenCalledTimes(1); });
    useEditorStore.setState({ document: { ...doc, revision: doc.revision + 1 } });
    pending.resolve?.({ width: 16, height: 16, data: solidRgba(16, 16, [0, 0, 255, 255]) });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(showToast).not.toHaveBeenCalled();
  });

  it('skips silently when downscaling is needed and GPU linear box-averaging is unavailable', async () => {
    const doc = createBlankDocument(512, 512, 'large');
    const captureCompositeSampleAsync = vi.fn(async () => ({ width: 256, height: 256, data: solidRgba(256, 256, [0, 0, 0, 255]) }));
    useEditorStore.setState({ document: doc });

    const showToast = vi.fn();
    scheduleOpenRasterAppearanceCheck({
      documentId: doc.id,
      revision: doc.revision,
      fileName: 'large.ora',
      warningSummary: null,
      mergedBytes: encodeRgba8Png({ width: 16, height: 16, data: solidRgba(16, 16, [255, 255, 255, 255]) }),
      showToast: showToast as never,
      compositor: { caps: { colorBufferFloat: false } as never, captureCompositeSampleAsync },
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(captureCompositeSampleAsync).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });
});

describe('shouldCheckOpenRasterAppearance', () => {
  it('honors explicit caller intent over recordRecent and preserveHubOnOpen heuristics', () => {
    expect(shouldCheckOpenRasterAppearance({})).toBe(true);
    expect(shouldCheckOpenRasterAppearance({ recordRecent: false, checkOpenRasterAppearance: true })).toBe(true);
    expect(shouldCheckOpenRasterAppearance({ checkOpenRasterAppearance: false })).toBe(false);
    expect(shouldCheckOpenRasterAppearance({ onOpenFailure: () => undefined })).toBe(false);
    expect(shouldCheckOpenRasterAppearance({ executionGateAlreadyOwned: true })).toBe(false);
    expect(shouldCheckOpenRasterAppearance({ preserveHubOnOpen: true })).toBe(false);
  });
});
