import { describe, expect, it, vi } from 'vitest';

/** No canvas here: every letter is 0.6 of the font size wide, and the line it stands on lies 0.9 of it below the top. */
const inkOf = vi.hoisted(() => (text: { readonly content: string; readonly fontSize: number; readonly letterSpacing: number; readonly x: number; readonly y: number }) => {
  const reach = Array.from(text.content).length * (text.fontSize * 0.6 + text.letterSpacing) / 2;
  return { left: text.x - reach, right: text.x + reach, top: text.y + text.fontSize * 0.2, bottom: text.y + text.fontSize * 0.9 };
});

vi.mock('@/lib/text/text', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/text/text')>();
  return {
    ...actual,
    measureTextInkBounds: vi.fn(inkOf),
    renderTextToPixels: vi.fn((_text: unknown, width: number, height: number) => new Uint8Array(Math.max(1, width) * Math.max(1, height) * 4).fill(255)),
  };
});

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { commitChangedWords } from '@/ui/canvas/change-words-lazy/commitChangedWords';
import { findTextLineInDocument, rankFontsInWorker } from '@/ui/canvas/change-words-lazy/changeWordsWorkerHost';
import { hexToRgba, srgbToLinearChannel } from '@/lib/color/color';

import { analyzeWordStyle } from './analyzeStyle';
import { findTextLineAtPoint, findTextLineInBox } from './findLine';
import { rankNearestFonts } from './fontMatch';
import { fitFace, measureGlyph, type FontLetter } from './glyphShapes';
import { planReplacementText, previewScaleForPlan, quadIsRectangular } from './layoutText';
import { extractWordStrokes, quadBounds } from './strokeMask';
import type { FontMatchCandidate, FontOption, PixelBox, Quad4, WordStyleReading } from './types';

const ARIAL: FontMatchCandidate = {
  id: 'fallback:arial', family: 'Arial', label: 'Arial', value: 'Arial, sans-serif', handwriting: false,
  fontWeight: 400, italic: false, sizePx: 40, baselineShiftPx: 0, tracking: 0,
};

function readingOf(tightQuad: Quad4, more: Partial<WordStyleReading> = {}): WordStyleReading {
  return {
    angleRad: 0, baselineCenter: { x: 140, y: 86 }, capHeightPx: 28, baselineFraction: 0.78, inkHex: '#202020', groundHex: '#d8cfc0', inkReach: 1, inkThrough: 0,
    glyphs: [], glyphSoftnessPx: 0.4, blurSigmaPx: 0, grainIntensity: 0, grainSize: 1, grainMonochrome: true, tightQuad, ...more,
  };
}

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

/** A font that has only the H drawn above, 38 px tall at a font size of 53.5 px. */
function fontWithH(withSerifs: boolean): FontLetter[] {
  const side = 64, em = 53.5;
  const page = makeCanvas(side, side, () => [0, 0, 0]);
  drawRotatedGlyphBar(page, side, side, 20, 12, 24, 38, 5, [255, 255, 255], 0, { x: 0, y: 0 }, withSerifs);
  const inkAt = (x: number, y: number) => (x < 0 || y < 0 || x >= side || y >= side ? 0 : page[(y * side + x) * 4]! / 255);
  const pad = withSerifs ? 4 : 0;
  const glyph = measureGlyph(inkAt, 20 - pad, 12, 44 + pad, 50);
  return [{ ...glyph, char: 'H', advance: 38 / em, left: (glyph.left - 14) / em, width: glyph.width / em, height: glyph.height / em, bottom: (glyph.bottom - 50) / em }];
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

    const style = analyzeWordStyle(rgba, crop, box, stroke)!;
    expect(style).not.toBeNull();
    // Recovers baseline angle within 2.5 degrees and cap height within 5 px.
    expect(Math.abs(((style.angleRad - angle) * 180) / Math.PI)).toBeLessThan(2.5);
    expect(Math.abs(style.capHeightPx - 38)).toBeLessThan(5);

    // Of two fonts the one with serifs explains the letters better, and says how large they are and that they are capitals.
    const serif = fitFace(style.glyphs, fontWithH(true))!;
    const plain = fitFace(style.glyphs, fontWithH(false))!;
    expect(serif.miss).toBeLessThan(plain.miss);
    expect(serif.allCaps).toBe(true);
    expect(Math.abs(serif.sizePx - 53.5)).toBeLessThan(4);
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

  it('finds the words in a box drawn loosely across the edge of their label', () => {
    const W = 320, H = 200;
    const rgba = makeCanvas(W, H, (x, y) => (x > 40 && x < 290 && y > 40 && y < 160 ? [231, 224, 210] : [74, 46, 30]));
    for (let k = 0; k < 5; k += 1) drawRotatedGlyphBar(rgba, W, H, 90 + k * 34, 84, 22, 34, 4, [40, 34, 28], 0, { x: 0, y: 0 }, false);
    const found = findTextLineInBox(rgba, { x: 0, y: 0, w: W, h: H }, [{ x: 20, y: 60 }, { x: 300, y: 60 }, { x: 300, y: 140 }, { x: 20, y: 140 }]);
    expect(found.found).toBe(true);
    const words = quadBounds(found.quad!);
    // The letters reach from 90 to 248 and from 84 to 118; the label's edges at 40 and 290 stay out.
    expect(words.x).toBeGreaterThan(60);
    expect(words.x).toBeLessThanOrEqual(90);
    expect(words.x + words.w).toBeGreaterThanOrEqual(248);
    expect(words.x + words.w).toBeLessThan(280);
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

    const crisp = readingOf(rectQuad);
    const flatPlan = planReplacementText({ words: 'Hello', font: ARIAL, color: crisp.inkHex, allCaps: false, quad: rectQuad, style: crisp });
    expect(flatPlan.quad).toBeUndefined();
    expect(flatPlan.effects).toHaveLength(0);
    // As large as the old words and on their line; a level layer lies on whole pixels, or its letters come out ragged.
    expect(flatPlan.text.fontSize).toBe(40);
    expect(flatPlan.offset.y + inkOf(flatPlan.text).bottom).toBeCloseTo(40 + 60 * 0.78, 5);
    expect([flatPlan.offset.x % 1, flatPlan.offset.y % 1]).toEqual([0, 0]);

    const soft = readingOf(rectQuad, { blurSigmaPx: 1.4, grainIntensity: 0.16, grainSize: 1.4 });
    const bentPlan = planReplacementText({
      words: 'A much longer line of words that must fit cleanly', font: ARIAL, color: soft.inkHex, allCaps: false, quad: bentQuad, style: soft,
    });
    expect(bentPlan.quad).toBeDefined();
    expect(bentPlan.effects.map((e) => e.type)).toEqual(['gaussian-blur', 'film-grain']);
    // Longer words get smaller and never run over the ends of the box.
    const { left, right } = inkOf(bentPlan.text);
    expect(right - left).toBeLessThanOrEqual(200);
    expect(right - left).toBeGreaterThan(160);
  });

  it('lets the ground show through new words as through the old ones, and covers it with ink that is lighter', () => {
    const box: Quad4 = [{ x: 40, y: 40 }, { x: 240, y: 40 }, { x: 240, y: 100 }, { x: 40, y: 100 }];
    const style = readingOf(box, { inkHex: '#4a3226', groundHex: '#c9a477', inkThrough: 0.9 });
    const dark = planReplacementText({ words: 'LUNCH', font: ARIAL, color: style.inkHex, allCaps: true, quad: box, style });
    expect(dark.opacity).toBeLessThan(0.95);
    // On the ground it looks like the color that was asked for.
    const light = (hex: string, key: 'r' | 'g' | 'b') => srgbToLinearChannel(hexToRgba(hex)[key]);
    for (const key of ['r', 'g', 'b'] as const) {
      const seen = light(dark.text.color, key) * dark.opacity + light(style.groundHex, key) * (1 - dark.opacity);
      expect(Math.abs(seen - light(style.inkHex, key))).toBeLessThan(0.002);
    }
    const white = planReplacementText({ words: 'LUNCH', font: ARIAL, color: '#ffffff', allCaps: true, quad: box, style });
    expect([white.opacity, white.text.color]).toEqual([1, '#ffffff']);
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
    const style = readingOf(rectQuad, { inkHex: '#ffffff', groundHex: '#303030' });
    const plan = planReplacementText({ words: 'OPEN', font: ARIAL, color: '#ffffff', allCaps: true, quad: rectQuad, style });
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

  it('keeps grain seed and source size invariant when moving the box, caps 24 MP preview scale, and ends the search of large local font lists in time', async () => {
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
    const style = readingOf(rectQuad, { baselineCenter: { x: 260, y: 184 }, capHeightPx: 48, blurSigmaPx: 1.8, grainIntensity: 0.18, grainSize: 1.4 });
    const planA = planReplacementText({ words: 'GRAND OPENING', font: ARIAL, color: style.inkHex, allCaps: true, quad: rectQuad, style });
    const planB = planReplacementText({ words: 'GRAND OPENING', font: ARIAL, color: style.inkHex, allCaps: true, quad: movedQuad, style });
    expect(planB.sourceWidth).toBe(planA.sourceWidth);
    expect(planB.sourceHeight).toBe(planA.sourceHeight);
    expect(planB.effects.find((e) => e.type === 'film-grain')?.params.seed)
      .toBe(planA.effects.find((e) => e.type === 'film-grain')?.params.seed);

    // 24 MP headline preview backing store is capped to interactive pixel budget; small text stays 1:1.
    const bigScale = previewScaleForPlan(3447, 709, true, 1);
    expect(Math.round(3447 * bigScale) * Math.round(709 * bigScale)).toBeLessThanOrEqual(185_000);
    expect(previewScaleForPlan(320, 80, true, 1)).toBe(1);

    // With hundreds of installed fonts the search ends after a second and a half, and names the four nearest it has seen.
    const manyLocals: FontOption[] = Array.from({ length: 400 }, (_, idx) => (
      { id: `local:font-${idx}`, family: `LocalFont${idx}`, label: `LocalFont${idx}`, value: `"LocalFont${idx}", sans-serif`, handwriting: false }
    ));
    const drawn = new Set<string>();
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 10));
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() {
        const page = {
          font: '',
          clearRect() { drawn.add(page.font.split('px ')[1] ?? ''); },
          fillText() {},
          measureText: () => ({ width: 20 + drawn.size }),
          getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        };
        return page;
      }
    });
    try {
      expect(rankNearestFonts(style, manyLocals).fonts).toHaveLength(4);
      expect(drawn.size).toBeLessThan(200);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
    const aborted = new AbortController();
    aborted.abort();
    expect(await rankFontsInWorker(style, manyLocals, aborted.signal)).toBeNull();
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
