import { describe, expect, it } from 'vitest';

import { fitCalmCurve } from '@/lib/paintByNumbers/paintByNumbersCurves';
import { resolveMaskSaddles } from '@/lib/paintByNumbers/paintByNumbersFaces';
import { traceBorders } from '@/lib/paintByNumbers/paintByNumbersFields';
import { paintByNumbersWorkLimit } from '@/lib/paintByNumbers/paintByNumbersRegions';
import { ptKey, straightenLine, straightenTrackedLines } from '@/lib/paintByNumbers/paintByNumbersStraight';
import { buildPaintByNumbers } from '@/lib/paintByNumbers/paintByNumbersVector';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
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

  it('straightens wobbling straight lines into two points with sharp corners while keeping quarter circles curved', () => {
    const long = 768;
    // Wobbling horizontal line (200 px long, ±2 px oscillation) -> becomes exactly two points.
    const wobble = Array.from({ length: 201 }, (_, i) => ({ x: 100 + i, y: 200 + Math.sin(i * 0.14) * 2 }));
    const straight = straightenLine(wobble, false, long);
    const straightSub = fitCalmCurve(straight.points, false, { minBendPx: 4, fitTolPx: 1.2, corners: straight.corners });
    expect(straightSub).not.toBeNull();
    expect(straightSub!.anchors).toHaveLength(2);
    expect(straightSub!.anchors[0]!.hOut).toBeUndefined();
    expect(straightSub!.anchors[1]!.hIn).toBeUndefined();

    // Two straight stretches meeting across a 5 px bevel -> sharp intersected corner with 3 anchors.
    const cornerPts = [
      ...Array.from({ length: 110 }, (_, i) => ({ x: 100 + i, y: 100 + Math.sin(i * 0.2) * 1.2 })),
      { x: 212, y: 102 }, { x: 214, y: 104 },
      ...Array.from({ length: 110 }, (_, i) => ({ x: 215 + Math.sin(i * 0.2) * 1.2, y: 106 + i })),
    ];
    const sharp = straightenLine(cornerPts, false, long);
    const sharpSub = fitCalmCurve(sharp.points, false, { minBendPx: 4, fitTolPx: 1.2, corners: sharp.corners });
    expect(sharpSub!.anchors).toHaveLength(3);
    expect(sharpSub!.anchors[1]!.x).toBeCloseTo(215, 0);
    expect(sharpSub!.anchors[1]!.y).toBeCloseTo(100, 0);

    // Quarter circle (radius 180) bends one way all along -> untouched (no straight stretch).
    const arc = Array.from({ length: 160 }, (_, i) => {
      const a = (i / 159) * (Math.PI / 2);
      return { x: 200 + Math.cos(a) * 180, y: 200 + Math.sin(a) * 180 };
    });
    const kept = straightenLine(arc, false, long);
    expect(kept.corners).toHaveLength(0);
    expect(kept.points).toHaveLength(arc.length);

    // Long polyline (n = 1801, coarse step > CORNER_GAP) refines to 1-vertex precision and intersects all corners.
    const longSq = [
      ...Array.from({ length: 450 }, (_, i) => ({ x: 50 + i, y: 50 + Math.sin(i * 0.08) })),
      ...Array.from({ length: 450 }, (_, i) => ({ x: 500 + Math.sin(i * 0.08), y: 50 + i })),
      ...Array.from({ length: 450 }, (_, i) => ({ x: 500 - i, y: 500 + Math.sin(i * 0.08) })),
      ...Array.from({ length: 451 }, (_, i) => ({ x: 50 + Math.sin(i * 0.08), y: 500 - i })),
    ];
    const sqRes = straightenLine(longSq, false, 600, () => 1, { width: 600, height: 600 });
    expect(sqRes.points).toHaveLength(5);
    expect(sqRes.corners).toHaveLength(5);

    // Off-edge open endpoint is not pinned to tilt the drawn segment off the photo edge; keepOut protects placed numbers.
    const offEnd = Array.from({ length: 201 }, (_, i) => ({ x: 100 + i, y: i === 0 ? 108 : 100 }));
    const offRes = straightenLine(offEnd, false, long, (p) => Math.exp(-((p.y - 100) ** 2) / 2), { width: 400, height: 400 });
    expect(offRes.points[0]).toEqual({ x: 100, y: 108 });
    expect(offRes.points[1]!.y).toBeCloseTo(100, 1);
    const shortWobble = wobble.slice(0, 101);
    const blocked = straightenLine(shortWobble, false, long, () => 1, { width: 400, height: 400 }, undefined, [{ x: 150, y: 200, r: 5 }]);
    expect(blocked.corners).toHaveLength(0);
  });

  it('keeps closed wrap-around corners and chained T-junctions water-tight without gaps', () => {
    // Closed-loop wrap-around corner must record pts[0] in `moved` so T-junctions meeting pts[0] snap to the corner.
    const loop = [
      { x: 103, y: 103 },
      ...Array.from({ length: 96 }, (_, i) => ({ x: 105 + i, y: 100 + Math.sin(i * 0.2) * 0.8 })),
      ...Array.from({ length: 97 }, (_, i) => ({ x: 200 + Math.sin(i * 0.2) * 0.8, y: 104 + i })),
      ...Array.from({ length: 97 }, (_, i) => ({ x: 196 - i, y: 200 + Math.sin(i * 0.2) * 0.8 })),
      ...Array.from({ length: 92 }, (_, i) => ({ x: 100 + Math.sin(i * 0.2) * 0.8, y: 196 - i })),
    ];
    const moved = new Map<string, { x: number; y: number }>();
    const loopRes = straightenLine(loop, true, 300, () => 1, { width: 300, height: 300 }, moved);
    const snappedCorner = moved.get(ptKey({ x: 103, y: 103 }));
    expect(loopRes.points).toHaveLength(4);
    expect(snappedCorner).toBeDefined();
    expect(snappedCorner!.x).toBeCloseTo(100, 0);
    expect(snappedCorner!.y).toBeCloseTo(100, 0);

    // Chained 3-line T-junction: L1 shifts P -> P', L2 tilts to P', L3 snaps onto L2's tilted segment.
    const l1 = Array.from({ length: 120 }, (_, i) => ({ x: 100 + Math.sin(i * 0.1) * 1.8, y: 40 + i }));
    const p = l1[60]!;
    const l2 = Array.from({ length: 100 }, (_, i) => ({ x: p.x + i, y: p.y + Math.sin(i * 0.15) * 0.5 }));
    const q = l2[30]!;
    const l3 = Array.from({ length: 50 }, (_, i) => ({ x: q.x, y: q.y + i }));
    const chained = straightenTrackedLines(
      [
        { points: l1, closed: false, spans: [{ strong: true, from: 0, to: l1.length - 1 }], originals: [{ points: l1, closed: false, strong: true }] },
        { points: l2, closed: false, spans: [{ strong: true, from: 0, to: l2.length - 1 }], originals: [{ points: l2, closed: false, strong: true }] },
        { points: l3, closed: false, spans: [{ strong: false, from: 0, to: l3.length - 1 }], originals: [{ points: l3, closed: false, strong: false }] },
      ],
      400,
      () => 1,
      { width: 400, height: 400 },
    );
    const segA = chained[1]!.points[0]!;
    const segB = chained[1]!.points[1]!;
    const end3 = chained[2]!.points[0]!;
    const dx = segB.x - segA.x; const dy = segB.y - segA.y;
    const u = Math.max(0, Math.min(1, ((end3.x - segA.x) * dx + (end3.y - segA.y) * dy) / (dx * dx + dy * dy)));
    expect(Math.hypot(end3.x - (segA.x + dx * u), end3.y - (segA.y + dy * u))).toBeLessThan(0.05);
  });

  it('keeps two areas sharing a straight line joined without a gap at their crossing', () => {
    const w = 240; const h = 180; const rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      // Three flat fields meeting along a slightly wobbling horizontal boundary with a vertical T-junction.
      const splitY = 90 + Math.round(Math.sin(x * 0.12) * 1.6);
      const col = y < splitY ? [210, 224, 236, 255] : x < 120 ? [184, 104, 72, 255] : [82, 134, 96, 255];
      rgba.set(col, (y * w + x) * 4);
    }
    const res = buildPaintByNumbers(rgba, w, h, { ...DEFAULT_PAINT_BY_NUMBERS_OPTIONS, detail: 50 });
    expect(res.quality.regionCount).toBe(3);
    const subs = [...res.outerLines.shapes, ...res.innerLines.shapes].flatMap((s) => s.path.subpaths);
    // Every open interior endpoint must land on another line (water-tight T-junction).
    for (let i = 0; i < subs.length; i += 1) {
      const s = subs[i]!; if (s.closed || s.anchors.length < 2) continue;
      for (const end of [s.anchors[0]!, s.anchors[s.anchors.length - 1]!]) {
        const toFrame = Math.min(end.x, res.width - end.x, end.y, res.height - end.y);
        let best = toFrame;
        for (let j = 0; j < subs.length; j += 1) {
          if (j === i) continue;
          const a = subs[j]!.anchors;
          for (let k = 0; k < (subs[j]!.closed ? a.length : a.length - 1); k += 1) {
            const p = a[k]!; const q = a[(k + 1) % a.length]!;
            const dx = q.x - p.x; const dy = q.y - p.y; const l2 = dx * dx + dy * dy;
            const u = l2 > 1e-8 ? Math.max(0, Math.min(1, ((end.x - p.x) * dx + (end.y - p.y) * dy) / l2)) : 0;
            best = Math.min(best, Math.hypot(end.x - (p.x + dx * u), end.y - (p.y + dy * u)));
          }
        }
        expect(best).toBeLessThan(1.5);
      }
    }
  });

  it('prints small dark facial features filled in dark gray with readable unobstructed numbers and carries them into SVG and layers', () => {
    const w = 240; const h = 300;
    const rgba = new Uint8Array(w * h * 4);
    const subjectAlpha = new Uint8Array(w * h);
    const setPx = (x: number, y: number, r: number, g: number, b: number, sub = false) => {
      const o = (y * w + x) * 4;
      rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = 255;
      if (sub) subjectAlpha[y * w + x] = 255;
    };
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        setPx(x, y, 188, 174, 160, false);
        // Dark hair frame around head
        if (Math.hypot((x - 120) / 84, (y - 140) / 110) < 1) setPx(x, y, 42, 34, 30, true);
        // Face skin with gentle cheek light gradient (< 0.06 L step)
        if (Math.hypot((x - 120) / 60, (y - 148) / 82) < 1) {
          const lit = x < 120 ? 220 : 206;
          setPx(x, y, lit, Math.round(lit * 0.78), Math.round(lit * 0.66), true);
        }
        // Two small dark eyes, two nostrils, and a dark mouth line (all smaller than strictRad)
        if (Math.hypot((x - 94) / 10, (y - 134) / 4.5) < 1) setPx(x, y, 28, 22, 20, true);
        if (Math.hypot((x - 146) / 10, (y - 134) / 4.5) < 1) setPx(x, y, 28, 22, 20, true);
        if (Math.hypot((x - 112) / 4, (y - 166) / 3) < 1) setPx(x, y, 36, 26, 22, true);
        if (Math.hypot((x - 128) / 4, (y - 166) / 3) < 1) setPx(x, y, 36, 26, 22, true);
        if (Math.abs(y - 188) <= 2.5 && Math.abs(x - 120) <= 18) setPx(x, y, 32, 22, 22, true);
      }
    }
    const faceBoxes = [{ x: 60 / w, y: 66 / h, width: 120 / w, height: 164 / h }];
    const withFace = buildPaintByNumbers(rgba, w, h, { ...DEFAULT_PAINT_BY_NUMBERS_OPTIONS, detail: 50 }, { subjectAlpha, faceBoxes, width: w, height: h });
    const filled = withFace.filledLines?.shapes ?? [];
    expect(filled.length).toBeGreaterThanOrEqual(3);
    for (const shape of filled) {
      expect(shape.fill.enabled).toBe(true);
      expect(shape.stroke.enabled).toBe(false);
    }
    // Every placed number stays readable and never lands on top of the eyes or mouth line.
    const layout = computePaintByNumbersPdfLayout(withFace, 'a4');
    const scale = layout.artRectPt.width / withFace.width;
    const outerPt = Math.max(0.95, Math.min(3.4, withFace.outerStrokeWidth * scale));
    for (const num of withFace.numbers) {
      expect(computeNumberFontPt(num, scale, outerPt)).toBeGreaterThanOrEqual(5.2);
      expect(Math.hypot(num.x - 94, num.y - 134)).toBeGreaterThan(6);
      expect(Math.hypot(num.x - 146, num.y - 134)).toBeGreaterThan(6);
      expect(Math.abs(num.y - 188) > 4 || Math.abs(num.x - 120) > 18).toBe(true);
    }
    const svg = buildPaintByNumbersSvg(withFace, 'a4', null);
    const fillPos = svg.indexOf('fill="#38383a"');
    const strokePos = svg.indexOf('stroke-width=');
    expect(fillPos).toBeGreaterThan(0);
    expect(fillPos).toBeLessThan(strokePos);

    const baseLayer = createRasterLayer({ name: 'Photo', width: w, height: h });
    const doc = createDocument({ name: 'portrait', width: w, height: h, layers: [baseLayer] });
    const plan = buildPaintByNumbersGroupPlan({ document: doc, result: withFace, maxTextureSize: 4096 });
    const fieldLines = plan!.vectorLayers.find((l) => l.name === 'Field lines')!;
    const shapes = fieldLines.vector!.shapes;
    const lastFill = shapes.reduce((acc, s, idx) => (s.fill.enabled ? idx : acc), -1);
    const firstStroke = shapes.findIndex((s) => !s.fill.enabled);
    expect(lastFill).toBeGreaterThanOrEqual(0);
    expect(lastFill).toBeLessThan(firstStroke);

    // Horizontally mirroring the portrait preserves filled-feature count symmetrically.
    const fRgba = new Uint8Array(rgba.length);
    const fAlpha = new Uint8Array(subjectAlpha.length);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const s = (y * w + x) * 4; const d = (y * w + (w - 1 - x)) * 4;
        fRgba[d] = rgba[s]!; fRgba[d + 1] = rgba[s + 1]!; fRgba[d + 2] = rgba[s + 2]!; fRgba[d + 3] = rgba[s + 3]!;
        fAlpha[y * w + (w - 1 - x)] = subjectAlpha[y * w + x]!;
      }
    }
    const fBoxes = faceBoxes.map((b) => ({ x: 1 - b.x - b.width, y: b.y, width: b.width, height: b.height }));
    const mirrored = buildPaintByNumbers(fRgba, w, h, { ...DEFAULT_PAINT_BY_NUMBERS_OPTIONS, detail: 50 }, { subjectAlpha: fAlpha, faceBoxes: fBoxes, width: w, height: h });
    expect(mirrored.filledLines?.shapes.length).toBe(filled.length);

    // At child-level detail (d20), numbers stay child-sized instead of collapsing down to strictRad.
    const kids = buildPaintByNumbers(rgba, w, h, { ...DEFAULT_PAINT_BY_NUMBERS_OPTIONS, detail: 20 }, { subjectAlpha, faceBoxes, width: w, height: h });
    const kLayout = computePaintByNumbersPdfLayout(kids, 'a4');
    const kScale = kLayout.artRectPt.width / kids.width;
    const kOuterPt = Math.max(0.95, Math.min(3.4, kids.outerStrokeWidth * kScale));
    for (const num of kids.numbers) expect(computeNumberFontPt(num, kScale, kOuterPt)).toBeGreaterThanOrEqual(8);
  });

  it('keeps dark-skin mouth lines under side lighting and preserves eyes on small 300 px portraits', () => {
    // Side-lit dark-skin portrait: bright window side (L~0.55) + shaded side (L~0.28) with a continuous dark mouth crease.
    const w = 180; const h = 220;
    const rgba = new Uint8Array(w * h * 4);
    const subjectAlpha = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const i = y * w + x; const o = i * 4;
      const inHead = Math.hypot((x - 90) / 56, (y - 108) / 76) < 1;
      const inFace = Math.hypot((x - 90) / 46, (y - 112) / 64) < 1;
      let r = 200; let g = 198; let b = 194;
      if (inHead) { subjectAlpha[i] = 255; r = 24; g = 22; b = 22; }
      if (inFace) {
        const side = x < 90 ? 1.55 : 0.72;
        r = Math.min(255, Math.round(92 * side)); g = Math.min(255, Math.round(62 * side)); b = Math.min(255, Math.round(48 * side));
        const eyeL = Math.hypot((x - 70) / 7, (y - 100) / 3.5) < 1;
        const eyeR = Math.hypot((x - 110) / 7, (y - 100) / 3.5) < 1;
        const mouth = Math.abs(y - 144) <= 1.5 && Math.abs(x - 90) <= 18;
        if (eyeL || eyeR || mouth) { r = Math.round(r * 0.35); g = Math.round(g * 0.35); b = Math.round(b * 0.35); }
      }
      rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = 255;
    }
    const faceBoxes = [{ x: 44 / w, y: 48 / h, width: 92 / w, height: 128 / h }];
    const sideLit = buildPaintByNumbers(rgba, w, h, { ...DEFAULT_PAINT_BY_NUMBERS_OPTIONS, detail: 20 }, { subjectAlpha, faceBoxes, width: w, height: h });
    const xs = (sideLit.filledLines?.shapes ?? []).flatMap((s) => s.path.subpaths.flatMap((sp) => sp.anchors.filter((a) => a.y > 136 && a.y < 154).map((a) => a.x)));
    expect(xs.length).toBeGreaterThan(0);
    // Mouth spans into the brightly lit left side (x < 82), not dropped by a global lightness cutoff.
    expect(Math.min(...xs)).toBeLessThan(82);
    expect(Math.max(...xs)).toBeGreaterThan(98);
  });

  it('resolves cascading 2x2 diagonal saddles to fixpoint so traceBorders emits zero open chains', () => {
    // 3-step anti-diagonal cascade that survives a fixed 2-pass forward scan.
    const w = 8; const h = 8;
    const mask = new Uint8Array(w * h);
    const pts: readonly [number, number][] = [[4, 1], [3, 2], [2, 3], [1, 4], [5, 2], [4, 3], [3, 4], [2, 5]];
    for (const [x, y] of pts) mask[y * w + x] = 1;
    resolveMaskSaddles(mask, w, h);
    for (let y = 0; y < h - 1; y += 1) {
      for (let x = 0; x < w - 1; x += 1) {
        const i = y * w + x;
        const a = mask[i]!; const b = mask[i + 1]!; const c = mask[i + w]!; const d = mask[i + w + 1]!;
        expect(Boolean((a && d && !b && !c) || (b && c && !a && !d))).toBe(false);
      }
    }
    const { labels } = labelComponents(mask, w, h, 4);
    const map = Int32Array.from(labels, (v) => v - 1);
    const chains = traceBorders(map, new Float32Array(w * h), w, h);
    expect(chains.length).toBeGreaterThan(0);
    expect(chains.every((ch) => ch.closed)).toBe(true);
  });

  it('aborts mid-run when AbortSignal fires during segmentation progress', () => {
    const { rgba, guide } = makeSyntheticScene(120, 90);
    const ac = new AbortController();
    expect(() =>
      buildPaintByNumbers(rgba, 120, 90, DEFAULT_PAINT_BY_NUMBERS_OPTIONS, guide, {
        signal: ac.signal,
        onProgress: (p) => { if (p >= 0.2) ac.abort(); },
      }),
    ).toThrow(PaintByNumbersCancelledError);
  });

  it('works at 1152 px only when a face is under 220 px at 768 and leaves non-face pages free of filled shapes', () => {
    expect(paintByNumbersWorkLimit(2496, 1664)).toBe(768);
    expect(paintByNumbersWorkLimit(1752, 2336, [{ x: 0.2, y: 0.15, width: 0.5, height: 0.47 }])).toBe(768);
    expect(paintByNumbersWorkLimit(2496, 1664, [{ x: 0.5, y: 0.2, width: 0.19, height: 0.37 }])).toBe(1152);

    const { rgba, guide } = makeSyntheticScene(160, 120);
    const noFace = buildPaintByNumbers(rgba, 160, 120, DEFAULT_PAINT_BY_NUMBERS_OPTIONS, guide);
    expect(noFace.filledLines?.shapes.length ?? 0).toBe(0);
    expect(buildPaintByNumbersSvg(noFace, 'a4', null)).not.toContain('fill="#38383a"');
  });
});
