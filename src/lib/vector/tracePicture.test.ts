import { describe, expect, it, vi } from 'vitest';

import { createSvgExport } from '@/lib/project/svgExport';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import {
  buildTracedGroupPlan,
  commitTracedGroup,
  planTraceSource,
  willCombineTracedLayersForMemory,
} from './traceLayerPlan';
import { tracePicture } from './tracePicture';
import { TraceCancelledError, type TraceResult } from './traceTypes';

function makeRgba(width: number, height: number, fill: [number, number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill[0];
    data[i + 1] = fill[1];
    data[i + 2] = fill[2];
    data[i + 3] = fill[3];
  }
  return data;
}

/** Anti-aliased 4x4 supersampled painter for deterministic synthetic test shapes. */
function paintSupersampled(
  width: number,
  height: number,
  colorAt: (x: number, y: number) => [number, number, number, number],
): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < 4; sy += 1) {
        for (let sx = 0; sx < 4; sx += 1) {
          const [cr, cg, cb, ca] = colorAt(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4);
          r += cr;
          g += cg;
          b += cb;
          a += ca;
        }
      }
      const off = (y * width + x) * 4;
      data[off] = Math.round(r / 16);
      data[off + 1] = Math.round(g / 16);
      data[off + 2] = Math.round(b / 16);
      data[off + 3] = Math.round(a / 16);
    }
  }
  return data;
}

describe('tracePicture', () => {
  it('recognizes a real circle inside a real square, orders biggest at bottom, and leaves background out', () => {
    const w = 120;
    const h = 120;
    const rgba = paintSupersampled(w, h, (x, y) => {
      if (Math.hypot(x - 60, y - 60) <= 24) return [220, 48, 48, 255];
      if (x >= 16 && x <= 104 && y >= 16 && y <= 104) return [30, 86, 180, 255];
      return [255, 255, 255, 255];
    });

    const result = tracePicture(rgba, w, h);

    expect(result.analysis.recommended.preset).toBe('logo');
    expect(result.analysis.recommended.leaveBackgroundOut).toBe(true);
    expect(result.layers.length).toBe(2);

    const [squareLayer, circleLayer] = result.layers;
    expect(squareLayer!.pixelArea).toBeGreaterThan(circleLayer!.pixelArea);

    const squareSubpaths = squareLayer!.content.shapes[0]!.path.subpaths;
    expect(squareSubpaths.length).toBe(1);
    expect(squareSubpaths[0]!.anchors.length).toBe(4);
    for (const anchor of squareSubpaths[0]!.anchors) {
      expect(anchor.hIn).toBeUndefined();
      expect(anchor.hOut).toBeUndefined();
    }

    const circleSubpaths = circleLayer!.content.shapes[0]!.path.subpaths;
    expect(circleSubpaths.length).toBe(1);
    expect(circleSubpaths[0]!.anchors.length).toBe(4);
    for (const anchor of circleSubpaths[0]!.anchors) {
      expect(anchor.hIn).toBeDefined();
      expect(anchor.hOut).toBeDefined();
      const dist = Math.hypot(anchor.x - 60, anchor.y - 60);
      expect(Math.abs(dist - 24)).toBeLessThan(0.75);
    }
  });

  it('tucks side-by-side neighbors slightly underneath the top layer so no hairline seam forms', () => {
    const w = 100;
    const h = 100;
    const rgba = paintSupersampled(w, h, (x, y) => {
      if (y >= 16 && y <= 84 && x >= 12 && x < 54) return [28, 60, 120, 255];
      if (y >= 16 && y <= 84 && x >= 54 && x <= 88) return [230, 82, 68, 255];
      return [255, 255, 255, 255];
    });

    const result = tracePicture(rgba, w, h);
    expect(result.layers.length).toBe(2);

    const bottomAnchors = result.layers[0]!.content.shapes[0]!.path.subpaths[0]!.anchors;
    const topAnchors = result.layers[1]!.content.shapes[0]!.path.subpaths[0]!.anchors;
    const maxBottomX = Math.max(...bottomAnchors.map((a) => a.x));
    const minTopX = Math.min(...topAnchors.map((a) => a.x));
    expect(maxBottomX).toBeGreaterThanOrEqual(minTopX + 0.15);
    expect(Math.abs(minTopX - 54)).toBeLessThan(0.75);
  });

  it('extracts a thin ink signature across slanted paper lighting even when colors > 1 or with transparent margins', () => {
    const w = 160;
    const h = 90;
    const slantedPaper = paintSupersampled(w, h, (x, y) => {
      const t = x / w;
      const paperR = 242 - 92 * t;
      const paperG = 238 - 94 * t;
      const paperB = 228 - 92 * t;
      const curveY = 45 + 16 * Math.sin((x - 18) / 14);
      if (x >= 16 && x <= 144 && Math.abs(y - curveY) <= 1.2) {
        return [24, 48, 128, 255];
      }
      return [paperR, paperG, paperB, 255];
    });

    const result = tracePicture(slantedPaper, w, h);
    expect(result.analysis.recommended.preset).toBe('line-art');
    expect(result.analysis.recommended.leaveBackgroundOut).toBe(true);
    expect(result.layers.length).toBe(1);

    const anchors = result.layers[0]!.content.shapes[0]!.path.subpaths.flatMap((sp) => sp.anchors);
    expect(Math.min(...anchors.map((a) => a.x))).toBeLessThan(24);
    expect(Math.max(...anchors.map((a) => a.x))).toBeGreaterThan(136);
    expect(Math.min(...anchors.map((a) => a.y))).toBeGreaterThan(20);
    expect(Math.max(...anchors.map((a) => a.y))).toBeLessThan(70);

    // Raising Colors > 1 in line-art mode must stay in the local ink extractor, never turn paper into blobs.
    const twoColorLineArt = tracePicture(slantedPaper, w, h, {
      preset: 'line-art',
      colors: 2,
      detail: 68,
      smoothness: 30,
      leaveBackgroundOut: true,
    });
    const totalInkArea = twoColorLineArt.layers.reduce((sum, layer) => sum + layer.pixelArea, 0);
    expect(totalInkArea).toBeGreaterThan(100);
    expect(totalInkArea).toBeLessThan(1500);

    // Paper sheet with a 10 px transparent margin (>5% transparent) must still extract the stroke, not the sheet.
    const framedPaper = paintSupersampled(160, 100, (x, y) => {
      if (x < 10 || x >= 150 || y < 10 || y >= 90) return [0, 0, 0, 0];
      const curveY = 50 + 12 * Math.sin((x - 22) / 15);
      if (x >= 22 && x <= 138 && Math.abs(y - curveY) <= 1.4) return [20, 20, 24, 255];
      return [243, 240, 235, 255];
    });
    const framedResult = tracePicture(framedPaper, 160, 100, {
      preset: 'line-art',
      colors: 1,
      detail: 68,
      smoothness: 30,
      leaveBackgroundOut: true,
    });
    expect(framedResult.layers.length).toBe(1);
    expect(framedResult.layers[0]!.pixelArea).toBeGreaterThan(120);
    expect(framedResult.layers[0]!.pixelArea).toBeLessThan(1500);
  });

  it('honors Leave the background out on transparent-bordered cards and keeps 1-color solid layers intact', () => {
    // Red square inside a white card surrounded by an 8%+ transparent border.
    const w = 100;
    const h = 100;
    const cardWithMargin = paintSupersampled(w, h, (x, y) => {
      if (x < 4 || x >= 96 || y < 4 || y >= 96) return [0, 0, 0, 0];
      if (x >= 30 && x <= 70 && y >= 30 && y <= 70) return [220, 40, 40, 255];
      return [255, 255, 255, 255];
    });

    const withoutBg = tracePicture(cardWithMargin, w, h, {
      preset: 'logo',
      colors: 2,
      detail: 62,
      smoothness: 34,
      leaveBackgroundOut: true,
    });
    const withBg = tracePicture(cardWithMargin, w, h, {
      preset: 'logo',
      colors: 2,
      detail: 62,
      smoothness: 34,
      leaveBackgroundOut: false,
    });
    expect(withoutBg.layers.length).toBe(1);
    expect(withBg.layers.length).toBe(2);
    expect(withoutBg.layers[0]!.pixelArea).toBeLessThan(2200);

    // Solid 1-color layer must never auto-omit itself into 0 shapes.
    const solid = makeRgba(64, 64, [42, 110, 180, 255]);
    const solidAuto = tracePicture(solid, 64, 64);
    expect(solidAuto.analysis.recommended.leaveBackgroundOut).toBe(false);
    expect(solidAuto.layers.length).toBe(1);

    const solidForcedLeaveBg = tracePicture(solid, 64, 64, {
      preset: 'logo',
      colors: 1,
      detail: 62,
      smoothness: 34,
      leaveBackgroundOut: true,
    });
    expect(solidForcedLeaveBg.layers.length).toBe(1);

    // A black-outlined 2-color badge floating on transparency must NOT auto-drop its black outline.
    const outlinedBadge = paintSupersampled(100, 100, (x, y) => {
      const dist = Math.hypot(x - 50, y - 50);
      if (dist <= 22) return [240, 190, 30, 255];
      if (dist <= 32) return [20, 20, 22, 255];
      return [0, 0, 0, 0];
    });
    const badgeAuto = tracePicture(outlinedBadge, 100, 100);
    expect(badgeAuto.analysis.recommended.leaveBackgroundOut).toBe(false);
    expect(badgeAuto.layers.length).toBe(2);

    // A shaded photographic gradient scene auto-picks print with leaveBackgroundOut off,
    // and manually enabling leaveBackgroundOut never exceeds the requested color count.
    const gradientPhoto = paintSupersampled(120, 80, (x, y) => {
      const t = x / 120;
      const u = y / 80;
      if (Math.hypot(x - 60, y - 40) < 22) {
        return [
          Math.round(180 + 50 * Math.sin(x * 0.25)),
          Math.round(60 + 40 * Math.cos(y * 0.2)),
          Math.round(55 + 30 * t),
          255,
        ];
      }
      return [
        Math.round(170 + 55 * t - 25 * u),
        Math.round(185 + 45 * t - 20 * u),
        Math.round(175 + 40 * t - 15 * u),
        255,
      ];
    });
    const photoAuto = tracePicture(gradientPhoto, 120, 80);
    expect(photoAuto.analysis.recommended.preset).toBe('print');
    expect(photoAuto.analysis.recommended.leaveBackgroundOut).toBe(false);
    expect(photoAuto.layers.length).toBeLessThanOrEqual(photoAuto.analysis.recommended.colors);

    const photoForcedBg = tracePicture(gradientPhoto, 120, 80, {
      preset: 'print',
      colors: 8,
      detail: 50,
      smoothness: 48,
      leaveBackgroundOut: true,
    });
    expect(photoForcedBg.layers.length).toBeLessThanOrEqual(8);
  });

  it('keeps diagonal checkerboard saddles consistent with enclosed-island absorption without cutting holes', () => {
    // Blue region enclosing a red island whose top-left corner touches an outside red region diagonally.
    const w = 48;
    const h = 48;
    const rgba = makeRgba(w, h, [255, 255, 255, 255]);
    const setPx = (x: number, y: number, c: [number, number, number, number]) => {
      const off = (y * w + x) * 4;
      rgba[off] = c[0];
      rgba[off + 1] = c[1];
      rgba[off + 2] = c[2];
      rgba[off + 3] = c[3];
    };
    const blue: [number, number, number, number] = [30, 86, 180, 255];
    const red: [number, number, number, number] = [220, 48, 48, 255];

    // Large blue body at [8..40, 8..40].
    for (let y = 8; y < 40; y += 1) {
      for (let x = 8; x < 40; x += 1) setPx(x, y, blue);
    }
    // Outside red block touching the canvas edge at [0..20, 0..20].
    for (let y = 0; y < 20; y += 1) {
      for (let x = 0; x < 20; x += 1) setPx(x, y, red);
    }
    // Interior red island at [20..30, 20..30] kissing the outside red block diagonally at vertex (20, 20).
    for (let y = 20; y < 30; y += 1) {
      for (let x = 20; x < 30; x += 1) setPx(x, y, red);
    }

    const result = tracePicture(rgba, w, h, {
      preset: 'logo',
      colors: 2,
      detail: 80,
      smoothness: 10,
      leaveBackgroundOut: true,
    });
    expect(result.layers.length).toBe(2);
    const blueLayer = result.layers.find((l) => l.color.startsWith('#1') || l.color.startsWith('#2')) ?? result.layers[0]!;
    // Blue must have exactly one closed outer subpath (never an extra stray CCW hole around [20..30]).
    expect(blueLayer.content.shapes[0]!.path.subpaths.length).toBe(1);
  });

  it('respects cancellation and maps coordinates back to original size when tracing a smaller copy', () => {
    const rgba = makeRgba(160, 120, [255, 255, 255, 255]);
    const aborted = new AbortController();
    aborted.abort();
    expect(() => tracePicture(rgba, 160, 120, undefined, { signal: aborted.signal })).toThrow(TraceCancelledError);

    const square = paintSupersampled(160, 120, (x, y) =>
      x >= 32 && x <= 128 && y >= 24 && y <= 96 ? [20, 20, 20, 255] : [255, 255, 255, 255]);
    const scaled = tracePicture(square, 160, 120, undefined, { maxWorkingPixels: 4800 });
    expect(scaled.workingWidth).toBeLessThan(160);
    const xs = scaled.layers[0]!.content.shapes[0]!.path.subpaths[0]!.anchors.map((a) => a.x);
    expect(Math.min(...xs)).toBeGreaterThan(28);
    expect(Math.min(...xs)).toBeLessThan(36);
    expect(Math.max(...xs)).toBeGreaterThan(124);
    expect(Math.max(...xs)).toBeLessThan(132);
  });

  it('commits a single undoable group with zero phantom history bytes and exports cleanly to pure SVG', async () => {
    const w = 100;
    const h = 100;
    const rgba = paintSupersampled(w, h, (x, y) => {
      if (Math.hypot(x - 50, y - 50) <= 20) return [240, 90, 70, 255];
      if (x >= 14 && x <= 86 && y >= 14 && y <= 86) return [24, 24, 28, 255];
      return [255, 255, 255, 255];
    });
    const traced = tracePicture(rgba, w, h);

    const sourceLayer = createRasterLayer({ id: 'src-logo', name: 'Logo', width: w, height: h });
    const doc = createDocument({ name: 'Logo.jpg', width: w, height: h, layers: [sourceLayer], activeLayerId: sourceLayer.id });

    const installed = new Set<string>();
    const mockBridge = {
      maxTextureSize: 4096,
      installLayerPixelsChecked: vi.fn((layer: { id: string }) => { installed.add(layer.id); return true; }),
      replaceLayerPixelsChecked: vi.fn((layer: { id: string }) => { installed.add(layer.id); return true; }),
      disposeLayer: vi.fn((id: string) => { installed.delete(id); }),
    };

    const store = useEditorStore.getState();
    store.setDocument(doc);
    store.setResourceBridge(mockBridge as unknown as Parameters<typeof store.setResourceBridge>[0]);

    const plan = buildTracedGroupPlan({
      document: useEditorStore.getState().document!,
      result: traced,
      hideSourceLayerId: sourceLayer.id,
      maxTextureSize: 4096,
    });
    expect(plan).not.toBeNull();
    expect(plan!.combinedForMemory).toBe(false);

    const outcome = await commitTracedGroup(useEditorStore.getState().document!, plan!);
    expect(outcome.ok).toBe(true);
    // Zero phantom pixel bytes billed to Undo history.
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(0);

    const after = useEditorStore.getState().document!;
    expect(after.layers.find((l) => l.id === sourceLayer.id)?.visible).toBe(false);
    const group = after.layers.find((l) => l.type === 'group');
    expect(group).toBeDefined();
    const children = after.layers.filter((l) => l.parentId === group!.id);
    expect(children.length).toBe(2);
    expect(installed.size).toBe(2);

    const svgOut = await createSvgExport({ document: after });
    const svgText = await svgOut.blob.text();
    expect(svgText).toContain('<path ');
    expect(svgText).not.toContain('<image ');

    useEditorStore.getState().undo();
    const undone = useEditorStore.getState().document!;
    expect(undone.layers.length).toBe(1);
    expect(undone.layers[0]!.id).toBe(sourceLayer.id);
    expect(undone.layers[0]!.visible).toBe(true);
    expect(installed.size).toBe(0);

    useEditorStore.getState().redo();
    const redone = useEditorStore.getState().document!;
    expect(redone.layers.filter((l) => l.parentId === group!.id).length).toBe(2);
    expect(installed.size).toBe(2);

    useEditorStore.getState().setResourceBridge(null);
  });

  it('packs 24 MP multi-color prints within the 1 GiB web memory limit while keeping pure multi-path SVG export', async () => {
    const docW = 6000;
    const docH = 4000;
    const photo = createRasterLayer({ id: 'photo-24mp', name: 'Photo', width: docW, height: docH });
    const doc = createDocument({ name: 'Photo.jpg', width: docW, height: docH, layers: [photo], activeLayerId: photo.id });

    // Synthetic 6-color full-frame trace result (6 separate 24 MP layers would exceed 1 GiB).
    const colors = ['#2b3a4a', '#4a6b5d', '#7c9a6e', '#b9a874', '#d8cfc0', '#182028'];
    const fakeResult: TraceResult = {
      width: 600,
      height: 400,
      workingWidth: 600,
      workingHeight: 400,
      totalAnchors: colors.length * 4,
      elapsedMs: 10,
      analysis: {
        recommended: { preset: 'print', colors: 6, detail: 50, smoothness: 48, leaveBackgroundOut: false },
        uniformBackground: false,
        backgroundColor: null,
        hasTransparency: false,
        isPaperLighting: false,
      },
      layers: colors.map((color, idx) => ({
        color,
        pixelArea: 40_000 - idx * 2000,
        anchorCount: 4,
        content: {
          shapes: [{
            id: `s-${idx.toString()}`,
            path: {
              subpaths: [{
                closed: true,
                anchors: [
                  { x: 0, y: 0 },
                  { x: 600, y: 0 },
                  { x: 600, y: 400 },
                  { x: 0, y: 400 },
                ],
              }],
            },
            fill: { color, alpha: 1, enabled: true },
            stroke: { color: '#000000', alpha: 1, width: 0, enabled: false },
          }],
        },
      })),
    };

    const plan = buildTracedGroupPlan({
      document: doc,
      result: fakeResult,
      hideSourceLayerIds: [photo.id],
      maxTextureSize: 8192,
      historyBytes: 0,
    });
    expect(plan).not.toBeNull();
    expect(plan!.combinedForMemory).toBe(true);
    expect(willCombineTracedLayersForMemory({
      document: doc,
      result: fakeResult,
      maxTextureSize: 8192,
      historyBytes: 0,
    })).toBe(true);
    expect(plan!.shapeLayers.length).toBe(1);
    expect(plan!.shapeLayers[0]!.vector?.shapes.length).toBe(6);

    // Pure SVG export still emits all 6 distinct colored vector paths with zero embedded raster images.
    const svgOut = await createSvgExport({ document: plan!.after });
    const svgText = await svgOut.blob.text();
    expect((svgText.match(/<path /g) ?? []).length).toBe(6);
    expect(svgText).not.toContain('<image ');
  });

  it('respects locked layers, expands collapsed groups, and hides composite sources consistently', () => {
    const w = 100;
    const h = 100;
    const square = paintSupersampled(w, h, (x, y) =>
      x >= 20 && x <= 80 && y >= 20 && y <= 80 ? [40, 40, 40, 255] : [255, 255, 255, 255]);
    const traced = tracePicture(square, w, h);

    // 1. Locked plain raster must NEVER be hidden on commit.
    const lockedLayer = createRasterLayer({ id: 'locked-src', name: 'Locked', width: w, height: h, locked: true });
    const lockedDoc = createDocument({ name: 'Locked.png', width: w, height: h, layers: [lockedLayer], activeLayerId: lockedLayer.id });
    const lockedSource = planTraceSource(lockedDoc);
    expect(lockedSource.sampleActiveLayerOnly).toBe(true);
    expect(lockedSource.hideSourceLayerIds).toEqual([]);
    const lockedPlan = buildTracedGroupPlan({
      document: lockedDoc,
      result: traced,
      hideSourceLayerIds: [lockedLayer.id],
      maxTextureSize: 4096,
    });
    expect(lockedPlan!.after.layers.find((l) => l.id === lockedLayer.id)?.visible).toBe(true);

    // 2. Inserting into a collapsed group expands the collapsed ancestor so the Shapes group is visible.
    const collapsedGroup = createGroupLayer({ id: 'grp-closed', name: 'Folder', width: w, height: h, collapsed: true });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: w, height: h, parentId: collapsedGroup.id });
    const collapsedDoc = createDocument({
      name: 'Closed.png',
      width: w,
      height: h,
      layers: [collapsedGroup, child],
      activeLayerId: collapsedGroup.id,
    });
    const expandedPlan = buildTracedGroupPlan({
      document: collapsedDoc,
      result: traced,
      maxTextureSize: 4096,
    });
    expect(expandedPlan!.after.layers.find((l) => l.id === collapsedGroup.id)?.collapsed).toBe(false);

    // 3. Multi-layer composite (rotated active layer + background layer): places Shapes at root top
    // and hides all unlocked visible root layers while leaving locked root layers untouched.
    const bg = createRasterLayer({ id: 'bg', name: 'Background', width: w, height: h });
    const rotated = createRasterLayer({ id: 'rot', name: 'Rotated', width: w, height: h, rotation: 15 });
    const lockedOverlay = createRasterLayer({ id: 'lock', name: 'Watermark', width: w, height: h, locked: true });
    const multiDoc = createDocument({
      name: 'Multi.png',
      width: w,
      height: h,
      layers: [bg, rotated, lockedOverlay],
      activeLayerId: rotated.id,
    });
    const multiSource = planTraceSource(multiDoc);
    expect(multiSource.sampleActiveLayerOnly).toBe(false);
    expect(multiSource.insertAtRootTop).toBe(true);
    expect(multiSource.hideSourceLayerIds).toEqual([bg.id, rotated.id]);

    // 4. Plain raster inside a semi-transparent ancestor group must fall back to composite.
    const fadedGroup = createGroupLayer({ id: 'grp-faded', name: 'Faded', width: w, height: h, opacity: 0.5 });
    const innerRaster = createRasterLayer({ id: 'inner', name: 'Inner', width: w, height: h, parentId: fadedGroup.id });
    const fadedDoc = createDocument({
      name: 'Faded.png',
      width: w,
      height: h,
      layers: [fadedGroup, innerRaster],
      activeLayerId: innerRaster.id,
    });
    expect(planTraceSource(fadedDoc).sampleActiveLayerOnly).toBe(false);
  });
});
