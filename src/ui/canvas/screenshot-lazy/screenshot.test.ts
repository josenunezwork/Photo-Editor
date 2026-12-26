import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/vector/vector', async (orig) => ({
  ...(await orig<typeof import('@/lib/vector/vector')>()),
  renderVectorToPixels: (_c: unknown, w: number, h: number) => new Uint8ClampedArray(w * h * 4).fill(255),
}));
vi.mock('@/lib/text/text', async (orig) => ({
  ...(await orig<typeof import('@/lib/text/text')>()),
  renderTextToPixels: (_c: unknown, w: number, h: number) => new Uint8Array(w * h * 4).fill(255),
}));

import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { analyzeScreenshot, detectEmptyRim, looksLikeScreenshot, tightenTrim, type PixelBuf, type Rect } from './screenshotDetect';
import {
  buildScreenshotPlan, computeScreenshotLayout, DEFAULT_LOOK, loadLastLook, normalizeLook, saveLastLook, screenshotRefusal, SIZE_PRESETS, type ScreenshotLook,
} from './screenshotPlan';
import { commitScreenshotPlan } from './screenshotResources';

function fill(d: Uint8Array, w: number, h: number, x: number, y: number, rw: number, rh: number, c: readonly [number, number, number, number]) {
  for (let py = Math.max(0, y); py < Math.min(h, y + rh); py += 1) {
    for (let px = Math.max(0, x); px < Math.min(w, x + rw); px += 1) {
      const o = (py * w + px) * 4;
      d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = c[3];
    }
  }
}

function makeShot(w = 480, h = 320, rim = 0): PixelBuf {
  const d = new Uint8Array(w * h * 4);
  fill(d, w, h, 0, 0, w, h, [245, 245, 247, 255]);
  const bw = w - rim * 2, bh = h - rim * 2;
  fill(d, w, h, rim, rim, bw, bh, [252, 252, 253, 255]);
  fill(d, w, h, rim, rim, bw, 32, [236, 236, 240, 255]);
  fill(d, w, h, rim, rim + 32, bw, 1, [200, 200, 206, 255]);
  fill(d, w, h, rim, rim + 33, 96, bh - 33, [242, 242, 246, 255]);
  fill(d, w, h, rim + 96, rim + 33, 1, bh - 33, [202, 202, 208, 255]);
  fill(d, w, h, rim + 124, rim + 62, 120, 32, [36, 36, 40, 255]);
  for (let row = 0; row < 5; row += 1) {
    for (let py = rim + 162 + row * 22; py < rim + 171 + row * 22; py += 1) {
      for (let px = rim + 124; px < rim + 304; px += 1) {
        if ((px - rim - 124) % 5 < 2 && (px - rim - 124) % 23 < 19) fill(d, w, h, px, py, 1, 1, [28, 28, 32, 255]);
      }
    }
  }
  return { width: w, height: h, data: d };
}

describe('screenshot detection, rim trim, live-layer framing, and 1-step Undo', () => {
  it('detects screenshots while staying quiet on photos and trims rims without squaring tall mobile captures', () => {
    const shot = makeShot(480, 320);
    const photo = new Uint8Array(480 * 320 * 4);
    for (let y = 0, s = 1337; y < 320; y += 1) for (let x = 0; x < 480; x += 1) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const o = (y * 480 + x) * 4, v = 120 + Math.sin(x * 0.05) * 40 + ((s & 255) / 255 - 0.5) * 30;
      photo[o] = photo[o + 1] = photo[o + 2] = Math.max(0, Math.min(255, Math.round(v))); photo[o + 3] = 255;
    }
    expect(looksLikeScreenshot(shot, { width: 1440, height: 960 })).toBe(true);
    expect(looksLikeScreenshot({ width: 480, height: 320, data: photo }, { width: 1440, height: 960 })).toBe(false);
    expect(looksLikeScreenshot(shot, { width: 180, height: 120 })).toBe(false);

    const rim = detectEmptyRim(makeShot(480, 320, 36).data, 480, 320);
    expect(rim.trimmed).toBe(true);
    expect(rim.rect.x).toBeGreaterThanOrEqual(32);

    const mob = new Uint8Array(410 * 820 * 4);
    fill(mob, 410, 820, 0, 0, 410, 820, [244, 244, 246, 255]);
    fill(mob, 410, 820, 22, 64, 366, 380, [255, 255, 255, 255]);
    expect(detectEmptyRim(mob, 410, 820).trimmed).toBe(false);
  });

  it('builds live layers, admits 24 MP, persists last look, and commits/undoes atomically in 1 History step', () => {
    const sample = makeShot(480, 320), analysis = analyzeScreenshot(sample, { width: 1200, height: 800 });
    for (const p of ['post', 'slide', 'page'] as const) {
      const l = computeScreenshotLayout(analysis, { ...DEFAULT_LOOK, sizePreset: p });
      expect([l.canvasWidth, l.canvasHeight]).toEqual([SIZE_PRESETS[p]!.width, SIZE_PRESETS[p]!.height]);
    }
    expect(computeScreenshotLayout(analysis, { ...DEFAULT_LOOK, frame: 'browser', cornerRadius: 0 }).frameRadius).toBe(0);

    const bigBefore = createDocument({ name: 'Big', width: 6000, height: 4000, layers: [createRasterLayer({ id: 'b1', name: 'Big', width: 6000, height: 4000 })] });
    const bigPlan = buildScreenshotPlan({
      before: bigBefore, analysis: analyzeScreenshot(sample, { width: 6000, height: 4000 }),
      look: { ...DEFAULT_LOOK, trimEmptyRim: false }, backdropPhoto: null, maxTextureSize: 8192, idPrefix: 'big',
    });
    expect(admitDocumentByteGrowth({ beforeDocument: bigBefore, afterDocument: bigPlan.after, historyBytes: 0 }).admitted).toBe(true);

    const custom: ScreenshotLook = { ...DEFAULT_LOOK, frame: 'laptop', sizePreset: 'post', padding: 96, shadow: 'deep' };
    saveLastLook(custom);
    expect(loadLastLook()).toEqual(custom);
    expect(normalizeLook({ padding: 9999, frame: 'bogus', plainColor: 'bad' })).toMatchObject({ padding: 180, frame: 'none', plainColor: DEFAULT_LOOK.plainColor });

    const before = createDocument({ name: 'Shot', width: 640, height: 400, layers: [createRasterLayer({ id: 'orig', name: 'Shot', width: 640, height: 400 })] });
    const disposed: string[] = [];
    const bridge = {
      maxTextureSize: 8192, createLayer: vi.fn(), disposeLayer: vi.fn((id: string) => disposed.push(id)),
      installLayerPixelsChecked: vi.fn(() => true), replaceLayerPixelsChecked: vi.fn(() => true), disposeBackup: vi.fn(),
    } as unknown as LayerResourceBridge;
    useEditorStore.getState().setDocument(before);
    useEditorStore.getState().setResourceBridge(bridge);
    const liveBefore = useEditorStore.getState().document!;
    const plan = buildScreenshotPlan({
      before: liveBefore, analysis: analyzeScreenshot(sample, { width: 640, height: 400 }),
      look: { ...DEFAULT_LOOK, frame: 'browser', browserAddress: 'docs.example.com', sizePreset: 'slide' },
      backdropPhoto: null, maxTextureSize: 8192, idPrefix: 'commit',
    });
    const addr = plan.after.layers.find((l) => l.name === 'Address');
    expect(Math.abs((addr!.offset.x + addr!.text!.x + (addr!.text!.boxWidth ?? 0) / 2) - (plan.layout.frameRect.x + plan.layout.frameRect.w / 2))).toBeLessThanOrEqual(2);
    expect(commitScreenshotPlan(liveBefore, plan)).toEqual({ ok: true });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().document?.width).toBe(1920);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.width).toBe(640);
    expect(useEditorStore.getState().document?.layers.map((l) => l.id)).toEqual(['orig']);
    expect(disposed).toEqual(expect.arrayContaining([...plan.vectorIds, ...plan.textIds]));
  });

  it('trims a large screenshot to the exact pixel, though it was measured on a small sample', async () => {
    const width = 1920, height = 1280, card: Rect = { x: 201, y: 133, w: 1502, h: 1007 };
    const big = new Uint8Array(width * height * 4), small = new Uint8Array(480 * 320 * 4);
    fill(big, width, height, 0, 0, width, height, [205, 205, 205, 255]);
    fill(big, width, height, card.x, card.y, card.w, card.h, [30, 30, 30, 255]);
    for (let y = 0; y < 320; y += 1) for (let x = 0; x < 480; x += 1) small.set(big.subarray((y * 4 * width + x * 4) * 4, (y * 4 * width + x * 4) * 4 + 4), (y * 480 + x) * 4);
    const read = async (rect: Rect): Promise<PixelBuf> => {
      const data = new Uint8Array(rect.w * rect.h * 4);
      for (let y = 0; y < rect.h; y += 1) data.set(big.subarray(((rect.y + y) * width + rect.x) * 4, ((rect.y + y) * width + rect.x + rect.w) * 4), y * rect.w * 4);
      return { width: rect.w, height: rect.h, data };
    };
    const rough = analyzeScreenshot({ width: 480, height: 320, data: small }, { width, height });
    expect(rough.trimRect).not.toEqual(card);
    expect((await tightenTrim(rough, 480, read)).trimRect).toEqual(card);
  });

  it('takes layers, guides and notes along, and refuses what it could not move', () => {
    const turned = { ...createRasterLayer({ id: 'badge', name: 'Badge', width: 100, height: 50 }), offset: { x: 300, y: 200 }, rotation: 0.5 };
    const before = {
      ...createDocument({ name: 'Two', width: 640, height: 400, layers: [createRasterLayer({ id: 'shot', name: 'Shot', width: 640, height: 400 }), turned] }),
      guides: [{ id: 'g', orientation: 'vertical' as const, position: 320 }], annotations: [{ id: 'n', x: 10, y: 20, text: 'Look', createdAt: 1 }],
    };
    const analysis = analyzeScreenshot(makeShot(480, 320), { width: 640, height: 400 });
    const plan = buildScreenshotPlan({ before, analysis, look: { ...DEFAULT_LOOK, sizePreset: 'slide', trimEmptyRim: false }, backdropPhoto: null, maxTextureSize: 8192, idPrefix: 'two' });
    const { scale, screenRect } = plan.layout, badge = plan.after.layers.find(({ id }) => id === 'badge')!;
    expect(scale).toBeGreaterThan(1);
    expect(badge.rotation).toBeCloseTo(0.5);
    expect(badge.offset.x + badge.size.w / 2).toBeCloseTo(screenRect.x + 350 * scale);
    expect(plan.after.guides[0]!.position).toBeCloseTo(screenRect.x + 320 * scale);
    expect(plan.after.annotations[0]!.y).toBeCloseTo(screenRect.y + 20 * scale);
    expect(screenshotRefusal(before)).toBeNull();
    expect(screenshotRefusal({ ...before, layers: [...before.layers, { ...createGroupLayer({ id: 'm', name: 'Masked', width: 640, height: 400 }), hasMask: true }] })).not.toBeNull();
  });
});
