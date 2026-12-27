import { describe, expect, it } from 'vitest';

import { buildPaintByNumbers } from '@/lib/paintByNumbers/paintByNumbersVector';
import {
  buildPaintByNumbersGroupPlan,
  commitPaintByNumbersGroup,
  estimateVectorLayersHistoryBytes,
} from '@/lib/paintByNumbers/paintByNumbersLayerPlan';
import {
  buildPaintByNumbersSvg,
  computePaintByNumbersPdfLayout,
  computeNumberFontPt,
  computePaintLegendLayout,
} from '@/lib/paintByNumbers/paintByNumbersPdf';
import { encodePdf } from '@/lib/export/pdf';
import {
  PaintByNumbersCancelledError,
  DEFAULT_PAINT_BY_NUMBERS_OPTIONS,
  type PaintByNumbersSubjectGuide,
} from '@/lib/paintByNumbers/paintByNumbersTypes';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { createDocument, replaceLayers } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

/**
 * Builds a clean multi-object synthetic scene (sky, meadow, colorful house, roof, door, sun, tree)
 * with a clear subject mask for fast, deterministic pipeline tests (< 1 s).
 */
function makeSyntheticScene(width = 240, height = 180): {
  rgba: Uint8Array;
  guide: PaintByNumbersSubjectGuide;
} {
  const rgba = new Uint8Array(width * height * 4);
  const subjectAlpha = new Uint8Array(width * height);

  const setPx = (x: number, y: number, r: number, g: number, b: number, isSub = false) => {
    const idx = y * width + x;
    rgba[idx * 4] = r;
    rgba[idx * 4 + 1] = g;
    rgba[idx * 4 + 2] = b;
    rgba[idx * 4 + 3] = 255;
    if (isSub) subjectAlpha[idx] = 255;
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      // Sky top half, meadow bottom half with subtle natural tone variation
      if (y < height * 0.55) {
        setPx(x, y, 165, 206, 238);
      } else {
        setPx(x, y, 108, 168, 92);
      }
      // Sun top-left
      if (Math.hypot(x - 42, y - 34) < 18) {
        setPx(x, y, 246, 212, 82);
      }
      // Distant purple mountain
      if (y >= height * 0.25 && y < height * 0.55 && Math.abs(x - 185) < (y - height * 0.25) * 1.1) {
        setPx(x, y, 126, 118, 152);
      }
      // House body (subject)
      if (x >= 72 && x <= 156 && y >= 72 && y <= 148) {
        setPx(x, y, 232, 218, 196, true);
      }
      // Terracotta roof (subject)
      if (y >= 34 && y < 72 && x >= 62 + (72 - y) * 1.1 && x <= 166 - (72 - y) * 1.1) {
        setPx(x, y, 186, 78, 56, true);
      }
      // Deep blue door inside house
      if (x >= 104 && x <= 126 && y >= 106 && y <= 148) {
        setPx(x, y, 42, 74, 134, true);
      }
      // Golden window inside house
      if (x >= 80 && x <= 98 && y >= 86 && y <= 104) {
        setPx(x, y, 238, 184, 72, true);
      }
      // Forest tree on right
      if (x >= 186 && x <= 198 && y >= 112 && y <= 152) {
        setPx(x, y, 112, 74, 48);
      }
      if (Math.hypot(x - 192, y - 92) < 26) {
        setPx(x, y, 42, 108, 62);
      }
      // Coral flower patch bottom-left
      if (Math.hypot(x - 38, y - 142) < 16) {
        setPx(x, y, 224, 92, 106);
      }
    }
  }

  return { rgba, guide: { subjectAlpha, width, height } };
}

describe('Paint by Numbers', () => {
  it('draws pure black closed outlines stronger than inner lines and scales from Small children to Grown-ups', () => {
    const { rgba, guide } = makeSyntheticScene();
    const kids = buildPaintByNumbers(rgba, 240, 180, {
      ...DEFAULT_PAINT_BY_NUMBERS_OPTIONS,
      detail: 10,
    }, guide);
    const adults = buildPaintByNumbers(rgba, 240, 180, {
      ...DEFAULT_PAINT_BY_NUMBERS_OPTIONS,
      detail: 80,
    }, guide);

    expect(kids.hasSubject).toBe(true);
    expect(kids.outerStrokeWidth).toBeGreaterThan(kids.innerStrokeWidth);
    expect(adults.outerStrokeWidth).toBeGreaterThan(adults.innerStrokeWidth);
    expect(kids.outerStrokeWidth).toBeGreaterThanOrEqual(adults.outerStrokeWidth);
    expect(adults.quality.regionCount).toBeGreaterThanOrEqual(kids.quality.regionCount);

    for (const shape of [...adults.outerLines.shapes, ...adults.innerLines.shapes]) {
      expect(shape.stroke.enabled).toBe(true);
      expect(shape.stroke.color).toBe('#000000');
      expect(shape.fill.enabled).toBe(false);
    }
  });

  it('produces Paint by Numbers with 8..24 distinct real-named colors, readable interior numbers, and a finished picture', () => {
    const { rgba, guide } = makeSyntheticScene();
    const result = buildPaintByNumbers(rgba, 240, 180, {
      ...DEFAULT_PAINT_BY_NUMBERS_OPTIONS,
      detail: 60,
      colorCount: 12,
      paperSize: 'a4',
    }, guide);

    expect(result.palette.length).toBeGreaterThanOrEqual(8);
    expect(result.palette.length).toBeLessThanOrEqual(24);
    expect(result.referenceImage).not.toBeNull();
    expect(result.numbers.length).toBeGreaterThan(0);

    // Every palette color has a real, distinct human name (no duplicate strings).
    const names = new Set(result.palette.map((c) => c.name));
    expect(names.size).toBe(result.palette.length);
    for (const entry of result.palette) {
      expect(entry.name.trim().length).toBeGreaterThan(2);
      expect(entry.hex).toMatch(/^#[0-9a-f]{6}$/);
    }

    // Every placed number fits strictly inside its inscribed circle (never on a boundary line).
    for (const num of result.numbers) {
      expect(num.colorNumber).toBeGreaterThanOrEqual(1);
      expect(num.colorNumber).toBeLessThanOrEqual(result.palette.length);
      expect(num.radius).toBeGreaterThan(num.fontSize * 0.45);
    }
  });

  it('detects flat/dark photos and offers the subject alone when a subject mask exists', () => {
    const w = 160;
    const h = 120;
    const flatDark = new Uint8Array(w * h * 4);
    const subjectAlpha = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = y * w + x;
        // A thing that just shows in the dark.
        const inside = x > 50 && x < 110 && y > 30 && y < 90;
        flatDark.set(inside ? [30, 30, 32, 255] : [16, 16, 18, 255], idx * 4);
        if (inside) subjectAlpha[idx] = 255;
      }
    }

    const res = buildPaintByNumbers(
      flatDark,
      w,
      h,
      { ...DEFAULT_PAINT_BY_NUMBERS_OPTIONS, scope: 'whole' },
      { subjectAlpha, width: w, height: h },
    );
    expect(res.quality.good).toBe(false);
    expect(res.quality.message).toBeTruthy();
    expect(res.quality.offerSubjectAlone).toBe(true);
  });

  it('builds exact 100%-scale A4 and US Letter SVG sheets and encodes valid PDFs via encodePdf', async () => {
    const { rgba, guide } = makeSyntheticScene(240, 180);
    const pbn = buildPaintByNumbers(rgba, 240, 180, {
      ...DEFAULT_PAINT_BY_NUMBERS_OPTIONS,
      colorCount: 10,
    }, guide);

    const a4Layout = computePaintByNumbersPdfLayout(pbn, 'a4');
    expect(a4Layout.landscape).toBe(true);
    expect(a4Layout.pageWidthPt).toBeCloseTo(841.89, 2);
    expect(a4Layout.pageHeightPt).toBeCloseTo(595.28, 2);

    const a4Svg = buildPaintByNumbersSvg(pbn, 'a4', 'data:image/png;base64,AA==');
    expect(a4Svg).toContain('viewBox="0 0 841.89 595.28"');
    expect(a4Svg).toContain('Finished picture');
    expect(a4Svg).toContain(pbn.palette[0]!.name);

    const letterSvg = buildPaintByNumbersSvg(pbn, 'letter');
    expect(letterSvg).toContain('viewBox="0 0 792.00 612.00"');

    // App's own encodePdf produces a valid PDF at exact A4 landscape dimensions.
    const pdf = await encodePdf({ kind: 'rgba', pixels: { width: 297, height: 210, data: new Uint8Array(297 * 210 * 4).fill(255) } }, { resolution: 25.4 });
    const ascii = new TextDecoder('latin1').decode(pdf);
    expect(ascii.startsWith('%PDF-1.7\n')).toBe(true);
    expect(ascii.endsWith('%%EOF\n')).toBe(true);
  });

  it('commits editable vector layers in ONE Undo step and restores cleanly on single Undo', async () => {
    const { rgba, guide } = makeSyntheticScene(160, 120);
    const result = buildPaintByNumbers(rgba, 160, 120, {
      ...DEFAULT_PAINT_BY_NUMBERS_OPTIONS,
      detail: 50,
    }, guide);

    const baseLayer = createRasterLayer({ name: 'Photo', width: 320, height: 240 });
    const doc = createDocument({ name: 'test-photo', width: 320, height: 240, layers: [baseLayer] });
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().setResourceBridge(null);

    const plan = buildPaintByNumbersGroupPlan({ document: doc, result, maxTextureSize: 4096 });
    expect(plan).not.toBeNull();
    expect(plan!.vectorLayers.every((layer) => layer.vector !== undefined)).toBe(true);

    const outcome = await commitPaintByNumbersGroup(doc, result, 4096);
    expect(outcome.ok).toBe(true);

    const afterCommit = useEditorStore.getState();
    expect(afterCommit.history.undoStack.length).toBe(1);
    expect(afterCommit.document!.layers.length).toBe(1 + 1 + plan!.vectorLayers.length);

    // One Undo removes the entire Paint by Numbers group cleanly.
    afterCommit.undo();
    const afterUndo = useEditorStore.getState();
    expect(afterUndo.document!.layers.length).toBe(1);
    expect(afterUndo.document!.layers[0]!.id).toBe(baseLayer.id);
    expect(afterUndo.history.undoStack.length).toBe(0);
  });

  it('aborts cleanly without partial work when AbortSignal is already cancelled', () => {
    const { rgba, guide } = makeSyntheticScene(120, 90);
    const ac = new AbortController();
    ac.abort();
    expect(() =>
      buildPaintByNumbers(rgba, 120, 90, DEFAULT_PAINT_BY_NUMBERS_OPTIONS, guide, { signal: ac.signal }),
    ).toThrow(PaintByNumbersCancelledError);
  });

  it('bills lightweight vector History bytes on a 24 MP photo so the next edit stays admitted, and keeps distinct shapes', async () => {
    const { rgba, guide } = makeSyntheticScene(160, 120);
    const result = buildPaintByNumbers(rgba, 160, 120, {
      ...DEFAULT_PAINT_BY_NUMBERS_OPTIONS,
      detail: 55,
      colorCount: 12,
    }, guide);

    // Individual contours and individual numbers live as distinct VectorShapes for Direct Select move/delete.
    expect(result.outerLines.shapes.length).toBeGreaterThan(1);
    expect(result.numberLines.shapes.length).toBe(result.numbers.length);

    // Every Paint-by-Numbers font size stays strictly inside its inscribed circle clearance.
    const layout = computePaintByNumbersPdfLayout(result, 'a4');
    const scale = layout.artRectPt.width / result.width;
    const outerPt = Math.max(0.95, Math.min(3.4, result.outerStrokeWidth * scale));
    for (const num of result.numbers) {
      const fontPt = computeNumberFontPt(num, scale, outerPt);
      const halfDiag = fontPt * (num.colorNumber >= 10 ? 0.72 : 0.50);
      expect(num.radius * scale - outerPt * 0.55 - halfDiag).toBeGreaterThan(0.5);
    }

    // 24 MP document (6000x4000): History must bill only lightweight vector metadata (<< 5 MB),
    // never w*h*4 per layer (~330 MB), so the user's next edit is admitted under the 1 GiB web ceiling.
    const baseLayer = createRasterLayer({ name: 'Photo', width: 6000, height: 4000 });
    const doc24 = createDocument({ name: 'big-24mp', width: 6000, height: 4000, layers: [baseLayer] });
    useEditorStore.getState().setDocument(doc24);
    useEditorStore.getState().setResourceBridge(null);

    const outcome = await commitPaintByNumbersGroup(doc24, result, 4096);
    expect(outcome.ok).toBe(true);

    const stateAfterKeep = useEditorStore.getState();
    const billed = stateAfterKeep.history.estimatedMemoryBytes;
    const expectedVecBytes = estimateVectorLayersHistoryBytes(
      stateAfterKeep.document!.layers.filter((l) => l.vector !== undefined),
    );
    expect(billed).toBe(expectedVecBytes);
    expect(billed).toBeLessThan(2 * 1024 * 1024);

    // Adding another layer after Keep is still admitted on a fresh 24 MP photo.
    const extraLayer = createRasterLayer({ name: 'Extra', width: 6000, height: 4000 });
    const afterNextEdit = replaceLayers(stateAfterKeep.document!, [...stateAfterKeep.document!.layers, extraLayer], extraLayer.id);
    const nextVerdict = admitDocumentByteGrowth({
      beforeDocument: stateAfterKeep.document!,
      afterDocument: afterNextEdit,
      historyBytes: stateAfterKeep.history.estimatedMemoryBytes,
      history: stateAfterKeep.history,
    });
    expect(nextVerdict.admitted).toBe(true);
  });

  it('caps narrow portrait 24-color Paint-by-Numbers legends to 3 spacious columns without column overlap', () => {
    const portraitLayout = computePaintByNumbersPdfLayout({ width: 512, height: 768 }, 'a4');
    const palette24 = Array.from({ length: 24 }, (_, i) => ({
      number: i + 1,
      hex: '#886644',
      name: `Grayish terracotta shade ${(i + 1).toString()}`,
      areaShare: 1 / 24,
    }));
    const legend = computePaintLegendLayout(portraitLayout, palette24, { width: 160, height: 240 });
    expect(legend.cols).toBeLessThanOrEqual(3);
    expect(legend.colW).toBeGreaterThanOrEqual(108);
    expect(legend.items).toHaveLength(24);
  });

  it('rejects unaligned auto-cutouts on high-contrast scenes while honoring explicit user picks', () => {
    const { rgba } = makeSyntheticScene(160, 120);
    // An arbitrary diagonal half-mask cutting across uniform sky and meadow has low edge alignment.
    const badAuto = new Uint8Array(160 * 120);
    for (let y = 0; y < 120; y += 1) {
      for (let x = 0; x < 160; x += 1) {
        if (x + y < 110) badAuto[y * 160 + x] = 255;
      }
    }
    const autoRes = buildPaintByNumbers(rgba, 160, 120, DEFAULT_PAINT_BY_NUMBERS_OPTIONS, { subjectAlpha: badAuto, width: 160, height: 120 });
    expect(autoRes.hasSubject).toBe(false);

    const pickedRes = buildPaintByNumbers(rgba, 160, 120, DEFAULT_PAINT_BY_NUMBERS_OPTIONS, {
      subjectAlpha: badAuto,
      userPicked: true,
      width: 160,
      height: 120,
    });
    expect(pickedRes.hasSubject).toBe(true);
  });

  it('absorbs anti-aliased transition halos between contrasting surfaces so sharp objects do not get double lines', () => {
    const w = 220;
    const h = 160;
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const d = Math.hypot((x - 110) / 56, (y - 80) / 36);
        // Smooth 3 px anti-aliased transition ring between vivid coral shape and mint backdrop.
        const mix = Math.max(0, Math.min(1, (d - 0.96) / 0.12));
        const i = (y * w + x) * 4;
        rgba[i] = Math.round(234 * (1 - mix) + 216 * mix);
        rgba[i + 1] = Math.round(88 * (1 - mix) + 238 * mix);
        rgba[i + 2] = Math.round(82 * (1 - mix) + 224 * mix);
        rgba[i + 3] = 255;
      }
    }
    const res = buildPaintByNumbers(rgba, w, h, { ...DEFAULT_PAINT_BY_NUMBERS_OPTIONS, detail: 50 });
    expect(res.quality.regionCount).toBe(2);
    expect(res.innerLines.shapes.length + res.outerLines.shapes.length).toBeLessThanOrEqual(3);
  });

  it('puts a number into each part of a field that hangs on by a neck alone', () => {
    const w = 240, h = 160, rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const isRed = Math.hypot(x - 60, y - 80) < 36 || Math.hypot(x - 180, y - 80) < 36 || (Math.abs(y - 80) < 4 && x > 60 && x < 180);
      rgba.set(isRed ? [206, 60, 52, 255] : [214, 226, 232, 255], (y * w + x) * 4);
    }
    const { numbers, quality } = buildPaintByNumbers(rgba, w, h, DEFAULT_PAINT_BY_NUMBERS_OPTIONS);
    expect(quality.regionCount).toBe(2);
    // Two fields for all the colors asked for: the window says that little stood out.
    expect(quality.good).toBe(false);
    const inside = (cx: number) => numbers.filter((number) => Math.hypot(number.x - cx, number.y - 80) < 36);
    expect([inside(60).length, inside(180).length]).toEqual([1, 1]);
    expect(inside(60)[0]!.colorNumber).toBe(inside(180)[0]!.colorNumber);
  });

  it('places the kept Paint by Numbers group at the top level above all layers and adjustments', () => {
    const { rgba, guide } = makeSyntheticScene(160, 120);
    const result = buildPaintByNumbers(rgba, 160, 120, DEFAULT_PAINT_BY_NUMBERS_OPTIONS, guide);
    const photo = createRasterLayer({ name: 'Photo', width: 320, height: 240 });
    const adj = createRasterLayer({ name: 'Look', width: 320, height: 240 });
    const doc = createDocument({ name: 'adjusted', width: 320, height: 240, layers: [photo, adj], activeLayerId: photo.id });
    const plan = buildPaintByNumbersGroupPlan({ document: doc, result, maxTextureSize: 4096 });
    expect(plan).not.toBeNull();
    expect(plan!.group.parentId).toBeNull();
    expect(plan!.after.layers[2]!.id).toBe(plan!.group.id);
  });
});
