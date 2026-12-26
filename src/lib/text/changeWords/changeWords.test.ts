import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/text/text', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/text/text')>();
  return {
    ...actual,
    renderTextToPixels: vi.fn((_text: unknown, width: number, height: number) => new Uint8Array(Math.max(1, width) * Math.max(1, height) * 4).fill(255)),
  };
});

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { commitChangedWords } from '@/ui/canvas/change-words-lazy/commitChangedWords';
import { findTextLineInDocument } from '@/ui/canvas/change-words-lazy/changeWordsWorkerHost';
import type { FontCatalogEntry } from '@/lib/shell/fontCatalog';

import { analyzeWordStyle } from './analyzeStyle';
import { findTextLineAtPoint } from './findLine';
import { rankNearestFonts, rankNearestFontsAsync, selectFontsToProbe } from './fontMatch';
import { planReplacementText, previewScaleForPlan, quadIsRectangular } from './layoutText';
import { extractWordStrokes, quadBounds } from './strokeMask';
import type { PixelBox, Quad4 } from './types';

function makeCanvas(w: number, h: number, bg: (x: number, y: number) => readonly [number, number, number]): Uint8Array {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, b] = bg(x, y);
      const p = (y * w + x) * 4;
      data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = 255;
    }
  }
  return data;
}

/** Draws an anti-aliased capital 'H' or 'I' rotated by `angleRad` around `(cx, cy)` onto `rgba`. */
function drawRotatedGlyphBar(
  rgba: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  gw: number,
  gh: number,
  strokeW: number,
  ink: readonly [number, number, number],
  angleRad: number,
  pivot: { x: number; y: number },
  withSerifs = false,
): void {
  const cos = Math.cos(-angleRad);
  const sin = Math.sin(-angleRad);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const rx = (x - pivot.x) * cos - (y - pivot.y) * sin + pivot.x;
      const ry = (x - pivot.x) * sin + (y - pivot.y) * cos + pivot.y;
      if (rx < x0 - 4 || rx > x0 + gw + 4 || ry < y0 - 2 || ry > y0 + gh + 2) continue;
      const inLeftStem = rx >= x0 && rx <= x0 + strokeW && ry >= y0 && ry <= y0 + gh;
      const inRightStem = rx >= x0 + gw - strokeW && rx <= x0 + gw && ry >= y0 && ry <= y0 + gh;
      const midY = y0 + gh * 0.48;
      const barH = withSerifs ? Math.max(1.5, strokeW * 0.45) : strokeW;
      const inCross = rx >= x0 && rx <= x0 + gw && ry >= midY - barH * 0.5 && ry <= midY + barH * 0.5;
      const serifH = Math.max(2, gh * 0.08);
      const serifPad = Math.max(2, strokeW * 0.9);
      const inSerif = withSerifs && (
        (ry >= y0 && ry <= y0 + serifH && (
          (rx >= x0 - serifPad && rx <= x0 + strokeW + serifPad)
          || (rx >= x0 + gw - strokeW - serifPad && rx <= x0 + gw + serifPad)
        ))
        || (ry >= y0 + gh - serifH && ry <= y0 + gh && (
          (rx >= x0 - serifPad && rx <= x0 + strokeW + serifPad)
          || (rx >= x0 + gw - strokeW - serifPad && rx <= x0 + gw + serifPad)
        ))
      );
      if (inLeftStem || inRightStem || inCross || inSerif) {
        const p = (y * w + x) * 4;
        rgba[p] = ink[0]; rgba[p + 1] = ink[1]; rgba[p + 2] = ink[2]; rgba[p + 3] = 255;
      }
    }
  }
}

describe('changeWords pixel analysis, font matching, layout and one-step Undo', () => {
  it('extracts only letter strokes, recovers true medial color, angle, serifs, and leaves background untouched', () => {
    const W = 260, H = 120;
    const rgba = makeCanvas(W, H, (x, y) => [48 + ((x + y) % 5), 54 + (y % 4), 60]);
    const angle = (-10 * Math.PI) / 180;
    const pivot = { x: 130, y: 60 };
    const ink: readonly [number, number, number] = [232, 92, 68];
    for (let k = 0; k < 5; k += 1) {
      drawRotatedGlyphBar(rgba, W, H, 36 + k * 38, 40, 24, 38, 5, ink, angle, pivot, true);
    }
    const crop: PixelBox = { x: 0, y: 0, w: W, h: H };
    const box: Quad4 = [
      { x: 20, y: 18 },
      { x: 240, y: 18 },
      { x: 240, y: 104 },
      { x: 20, y: 104 },
    ];
    const stroke = extractWordStrokes(rgba, crop, box);
    expect(stroke.found).toBe(true);
    // Only strokes + thin edge are marked; background pixels inside the box stay untouched.
    const boxArea = (240 - 20) * (104 - 18);
    expect(stroke.maskPixels).toBeLessThan(boxArea * 0.65);
    // True medial stroke RGB recovered accurately.
    expect(Math.abs(stroke.inkRgb[0] - ink[0])).toBeLessThanOrEqual(4);
    expect(Math.abs(stroke.inkRgb[1] - ink[1])).toBeLessThanOrEqual(4);
    expect(Math.abs(stroke.inkRgb[2] - ink[2])).toBeLessThanOrEqual(4);

    const style = analyzeWordStyle(rgba, crop, box, stroke);
    expect(style.found).toBe(true);
    // Recovers baseline angle within 2.5 degrees and cap height within 4 px.
    expect(Math.abs(((style.angleRad - angle) * 180) / Math.PI)).toBeLessThan(2.5);
    expect(Math.abs(style.capHeightPx - 38)).toBeLessThan(5);
    expect(style.isAllCaps).toBe(true);
    expect(style.serifScore).toBeGreaterThan(0.35);

    const top4 = rankNearestFonts(style);
    expect(top4).toHaveLength(4);
    expect(top4.some((f) => f.group === 'serif')).toBe(true);
  });

  it('finds a tilted line of words from a single click', () => {
    const W = 280, H = 140;
    const rgba = makeCanvas(W, H, () => [235, 232, 226]);
    const angle = (8 * Math.PI) / 180;
    const pivot = { x: 140, y: 70 };
    for (let k = 0; k < 5; k += 1) {
      drawRotatedGlyphBar(rgba, W, H, 45 + k * 36, 52, 22, 34, 4, [28, 30, 34], angle, pivot, false);
    }
    const found = findTextLineAtPoint(rgba, { x: 0, y: 0, w: W, h: H }, { x: 120, y: 68 });
    expect(found.found).toBe(true);
    expect(found.quad).not.toBeNull();
    expect(found.glyphCount).toBeGreaterThanOrEqual(4);
  });

  it('keeps rectangular boxes without a quad and uses a perspective quad + blur/grain effects when corners bend', () => {
    const rectQuad: Quad4 = [
      { x: 40, y: 40 },
      { x: 240, y: 40 },
      { x: 240, y: 100 },
      { x: 40, y: 100 },
    ];
    expect(quadIsRectangular(rectQuad)).toBe(true);
    const bentQuad: Quad4 = [
      { x: 40, y: 40 },
      { x: 240, y: 24 },
      { x: 240, y: 112 },
      { x: 40, y: 98 },
    ];
    expect(quadIsRectangular(bentQuad)).toBe(false);

    const style = {
      found: true,
      angleRad: 0,
      baselineCenter: { x: 140, y: 86 },
      baselineSpanPx: 180,
      capHeightPx: 42,
      baselineFraction: 0.78,
      inkHex: '#202020',
      inkRgb: [32, 32, 32] as const,
      strokeWidthPx: 5,
      weightRatio: 0.12,
      fontWeight: 400,
      serifScore: 0.05,
      hasSerifs: false,
      widthRatio: 0.62,
      fontStretch: 100,
      monoScore: 0,
      isMonospace: false,
      italicScore: 0,
      isItalic: false,
      scriptScore: 0,
      isAllCaps: false,
      blurSigmaPx: 1.4,
      grainIntensity: 0.16,
      grainSize: 1.4,
      grainMonochrome: true,
      tightQuad: rectQuad,
      glyphCount: 5,
    };
    const [font] = rankNearestFonts(style);
    expect(font).toBeDefined();

    const flatPlan = planReplacementText({
      words: 'Hello',
      font: font!,
      color: style.inkHex,
      allCaps: false,
      quad: rectQuad,
      style,
      blurSigmaPx: 0,
      grainIntensity: 0,
      grainSize: 1,
      grainMonochrome: true,
    });
    expect(flatPlan.quad).toBeUndefined();
    expect(flatPlan.effects).toHaveLength(0);

    const bentPlan = planReplacementText({
      words: 'A much longer line of words that must fit cleanly',
      font: font!,
      color: style.inkHex,
      allCaps: false,
      quad: bentQuad,
      style,
      blurSigmaPx: 1.4,
      grainIntensity: 0.16,
      grainSize: 1.4,
      grainMonochrome: true,
    });
    expect(bentPlan.quad).toBeDefined();
    expect(bentPlan.effects.map((e) => e.type)).toEqual(['gaussian-blur', 'film-grain']);
  });

  it('commits fill layer and ordinary editable text inside one group in a single Undo step', () => {
    const doc = createDocument({
      name: 'photo.jpg',
      width: 300,
      height: 200,
      layers: [createRasterLayer({ id: 'bg', name: 'Background', width: 300, height: 200 })],
      activeLayerId: 'bg',
    });
    const installed: string[] = [];
    const disposed: string[] = [];
    const bridge = {
      createLayer: vi.fn(),
      installLayerPixelsChecked: vi.fn((layer) => { installed.push(layer.id); return true; }),
      applyImage: vi.fn(),
      disposeLayer: vi.fn((id: string) => { disposed.push(id); }),
      disposeBackup: vi.fn(),
    } as unknown as LayerResourceBridge;

    useEditorStore.getState().setResourceBridge(bridge);
    useEditorStore.getState().setDocument(doc);
    const beforeDoc = useEditorStore.getState().document!;
    const rectQuad: Quad4 = [
      { x: 50, y: 60 },
      { x: 220, y: 60 },
      { x: 220, y: 110 },
      { x: 50, y: 110 },
    ];
    const style = {
      found: true,
      angleRad: 0,
      baselineCenter: { x: 135, y: 98 },
      baselineSpanPx: 150,
      capHeightPx: 32,
      baselineFraction: 0.78,
      inkHex: '#ffffff',
      inkRgb: [255, 255, 255] as const,
      strokeWidthPx: 4,
      weightRatio: 0.125,
      fontWeight: 400,
      serifScore: 0.05,
      hasSerifs: false,
      widthRatio: 0.62,
      fontStretch: 100,
      monoScore: 0,
      isMonospace: false,
      italicScore: 0,
      isItalic: false,
      scriptScore: 0,
      isAllCaps: false,
      blurSigmaPx: 0,
      grainIntensity: 0,
      grainSize: 1,
      grainMonochrome: true,
      tightQuad: rectQuad,
      glyphCount: 4,
    };
    const [font] = rankNearestFonts(style);
    const plan = planReplacementText({
      words: 'OPEN',
      font: font!,
      color: '#ffffff',
      allCaps: true,
      quad: rectQuad,
      style,
      blurSigmaPx: 0,
      grainIntensity: 0,
      grainSize: 1,
      grainMonochrome: true,
    });
    const fillPatch = { rect: { x: 52, y: 62, w: 40, h: 20 }, rgba: new Uint8Array(40 * 20 * 4) };
    const committed = commitChangedWords(beforeDoc, plan, fillPatch);
    expect(committed).not.toBeNull();

    const after = useEditorStore.getState().document!;
    expect(after.layers).toHaveLength(4);
    const [bg, group, fillLayer, textLayer] = after.layers;
    expect(bg?.id).toBe('bg');
    expect(group?.type).toBe('group');
    expect(fillLayer?.parentId).toBe(group?.id);
    expect(textLayer?.parentId).toBe(group?.id);
    expect(textLayer?.text?.content).toBe('OPEN');
    expect(textLayer?.text?.caps).toBe('all');
    expect(installed).toEqual([fillLayer!.id, textLayer!.id]);

    // Single Undo removes the entire group and disposes both GPU textures.
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(1);
    expect(disposed).toEqual([fillLayer!.id, textLayer!.id]);

    // Single Redo brings the entire group and textures back.
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(4);
    expect(installed).toHaveLength(4);
  });

  it('keeps grain seed and source size invariant when moving the box, caps 24 MP preview scale, and pre-filters large local font lists', async () => {
    const rectQuad: Quad4 = [
      { x: 100, y: 120 },
      { x: 420, y: 120 },
      { x: 420, y: 200 },
      { x: 100, y: 200 },
    ];
    const movedQuad: Quad4 = [
      { x: rectQuad[0].x + 173.4, y: rectQuad[0].y - 42.7 },
      { x: rectQuad[1].x + 173.4, y: rectQuad[1].y - 42.7 },
      { x: rectQuad[2].x + 173.4, y: rectQuad[2].y - 42.7 },
      { x: rectQuad[3].x + 173.4, y: rectQuad[3].y - 42.7 },
    ];
    const style = {
      found: true,
      angleRad: 0,
      baselineCenter: { x: 260, y: 184 },
      baselineSpanPx: 280,
      capHeightPx: 48,
      baselineFraction: 0.78,
      inkHex: '#202020',
      inkRgb: [32, 32, 32] as const,
      strokeWidthPx: 6,
      weightRatio: 0.125,
      fontWeight: 400,
      serifScore: 0.85,
      hasSerifs: true,
      widthRatio: 0.62,
      fontStretch: 100,
      monoScore: 0,
      isMonospace: false,
      italicScore: 0,
      isItalic: false,
      scriptScore: 0,
      isAllCaps: false,
      blurSigmaPx: 1.8,
      grainIntensity: 0.18,
      grainSize: 1.4,
      grainMonochrome: true,
      tightQuad: rectQuad,
      glyphCount: 5,
    };
    const [font] = rankNearestFonts(style);
    const planA = planReplacementText({
      words: 'GRAND OPENING',
      font: font!,
      color: style.inkHex,
      allCaps: true,
      quad: rectQuad,
      style,
      blurSigmaPx: style.blurSigmaPx,
      grainIntensity: style.grainIntensity,
      grainSize: style.grainSize,
      grainMonochrome: style.grainMonochrome,
    });
    const planB = planReplacementText({
      words: 'GRAND OPENING',
      font: font!,
      color: style.inkHex,
      allCaps: true,
      quad: movedQuad,
      style,
      blurSigmaPx: style.blurSigmaPx,
      grainIntensity: style.grainIntensity,
      grainSize: style.grainSize,
      grainMonochrome: style.grainMonochrome,
    });
    expect(planB.sourceWidth).toBe(planA.sourceWidth);
    expect(planB.sourceHeight).toBe(planA.sourceHeight);
    expect(planB.effects.find((e) => e.type === 'film-grain')?.params.seed)
      .toBe(planA.effects.find((e) => e.type === 'film-grain')?.params.seed);

    // 24 MP headline preview backing store is capped to interactive pixel budget; small text stays 1:1.
    const bigScale = previewScaleForPlan(3447, 709, true, 1);
    expect(Math.round(3447 * bigScale) * Math.round(709 * bigScale)).toBeLessThanOrEqual(185_000);
    expect(previewScaleForPlan(320, 80, true, 1)).toBe(1);

    // Large local font catalogs are pre-filtered to a bounded probe pool and honor AbortSignal.
    const manyLocals: FontCatalogEntry[] = Array.from({ length: 120 }, (_, idx) => ({
      id: `local:font-${idx}`,
      family: `LocalFont${idx}`,
      label: `LocalFont${idx}`,
      value: `"LocalFont${idx}", sans-serif`,
      group: idx % 3 === 0 ? 'serif' : 'sans-serif',
      source: 'local',
      availableLocally: true,
      faceCount: 1,
      keywords: [],
      styles: ['Regular'],
    }));
    const pruned = selectFontsToProbe(style, manyLocals, 40);
    expect(pruned).toHaveLength(40);
    expect(pruned.every((f) => f.group === 'serif')).toBe(true);

    const rankedAsync = await rankNearestFontsAsync(style);
    expect(rankedAsync).toHaveLength(4);
    const aborted = new AbortController();
    aborted.abort();
    expect(await rankNearestFontsAsync(style, aborted.signal)).toEqual([]);
  });

  it('finds a full wide 24 MP headline via click-on-line without truncating outer letters', async () => {
    const doc = createDocument({
      name: 'poster-24mp.jpg',
      width: 6000,
      height: 4000,
      layers: [createRasterLayer({ id: 'bg', name: 'Background', width: 6000, height: 4000 })],
      activeLayerId: 'bg',
    });

    // Synthetic 6000×4000 poster with 12 tall 340 px bold glyphs spanning x: 1360..4640, y: 1830..2170.
    const glyphSpans = Array.from({ length: 12 }, (_, idx) => ({
      x0: 1360 + idx * 280,
      y0: 1830,
      gw: 180,
      gh: 340,
    }));
    const renderRect = (rect: PixelBox, scaleX: number, scaleY: number): Uint8Array => {
      const rw = Math.max(1, Math.round(rect.w * scaleX));
      const rh = Math.max(1, Math.round(rect.h * scaleY));
      const data = makeCanvas(rw, rh, () => [232, 228, 220]);
      for (const g of glyphSpans) {
        const lx0 = (g.x0 - rect.x) * scaleX;
        const ly0 = (g.y0 - rect.y) * scaleY;
        const lgw = g.gw * scaleX;
        const lgh = g.gh * scaleY;
        if (lx0 + lgw < 0 || lx0 > rw || ly0 + lgh < 0 || ly0 > rh) continue;
        drawRotatedGlyphBar(
          data,
          rw,
          rh,
          lx0,
          ly0,
          lgw,
          lgh,
          Math.max(3, Math.round(34 * scaleX)),
          [28, 30, 34],
          0,
          { x: lx0 + lgw * 0.5, y: ly0 + lgh * 0.5 },
          true,
        );
      }
      return data;
    };

    let sampleReads = 0;
    const found = await findTextLineInDocument(
      doc,
      { x: 3000, y: 2000 },
      new AbortController().signal,
      {
        readRegion: async (_doc, rect) => ({ width: rect.w, height: rect.h, data: renderRect(rect, 1, 1) }),
        readSample: async (_doc, maxEdge) => {
          sampleReads += 1;
          const scale = maxEdge / 6000;
          const w = Math.round(6000 * scale);
          const h = Math.round(4000 * scale);
          return { width: w, height: h, data: renderRect({ x: 0, y: 0, w: 6000, h: 4000 }, w / 6000, h / 4000) };
        },
        findLine: async (pixels, cropRect, click) => findTextLineAtPoint(pixels, cropRect, click),
      },
    );

    expect(sampleReads).toBe(1);
    expect(found?.found).toBe(true);
    expect(found?.quad).not.toBeNull();
    const b = quadBounds(found!.quad!);
    // Whole headline (x: 1360..4620) must be found without truncating outer letters.
    expect(b.x).toBeLessThanOrEqual(1400);
    expect(b.x + b.w).toBeGreaterThanOrEqual(4580);
    expect(b.w).toBeGreaterThanOrEqual(3180);
  });
});
