import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/vector/vector', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/vector/vector')>();
  return {
    ...actual,
    renderVectorToPixels: (_content: unknown, width: number, height: number) => new Uint8ClampedArray(width * height * 4).fill(255),
  };
});

vi.mock('@/lib/text/text', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/text/text')>();
  return {
    ...actual,
    renderTextToPixels: (_content: unknown, width: number, height: number) => new Uint8Array(width * height * 4).fill(255),
  };
});

import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { commitScreenshotPlan } from '@/ui/canvas/screenshot-lazy/screenshotResources';

import { loadScreenshotLastLook, normalizeScreenshotLook, saveScreenshotLastLook } from './screenshotLastLook';
import { buildHighlightDimPath, buildScreenshotDocumentPlan, computeScreenshotLayout } from './screenshotPlan';
import {
  DEFAULT_SCREENSHOT_LOOK,
  SCREENSHOT_SIZE_PRESETS,
  type ScreenshotAnalysis,
  type ScreenshotAnnotation,
  type ScreenshotLook,
} from './screenshotTypes';

function makeAnalysis(w = 1200, h = 800): ScreenshotAnalysis {
  return {
    sourceWidth: w,
    sourceHeight: h,
    trimRect: { x: 40, y: 20, w: w - 80, h: h - 40 },
    hasEmptyRim: true,
    chromeTone: 'light',
    softenedOptions: [
      { id: 'own', name: 'Softened', from: '#e6e8ee', to: '#cfd3dd', angleDeg: 135 },
      { id: 'dusk', name: 'Dusk', from: '#36373e', to: '#1e1f24', angleDeg: 140 },
    ],
    uiBoxesSource: [],
  };
}

describe('screenshot live layer plan, last look persistence, and 1-step Undo commit', () => {
  it('computes exact preset sizes and builds live editable layers for frames and all five Explain tools', () => {
    const srcW = 1200;
    const srcH = 800;
    const sourcePixels = { width: srcW, height: srcH, data: new Uint8Array(srcW * srcH * 4).fill(220) };
    const before = createDocument({
      name: 'Pasted Image',
      width: srcW,
      height: srcH,
      layers: [createRasterLayer({ id: 'src-1', name: 'Pasted Image', width: srcW, height: srcH })],
    });
    const analysis = makeAnalysis(srcW, srcH);

    for (const preset of ['post', 'slide', 'page'] as const) {
      const layout = computeScreenshotLayout(analysis, { ...DEFAULT_SCREENSHOT_LOOK, sizePreset: preset });
      expect(layout.canvasWidth).toBe(SCREENSHOT_SIZE_PRESETS[preset]!.width);
      expect(layout.canvasHeight).toBe(SCREENSHOT_SIZE_PRESETS[preset]!.height);
    }

    const look: ScreenshotLook = {
      ...DEFAULT_SCREENSHOT_LOOK,
      frame: 'browser',
      browserAddress: 'docs.example.com',
      sizePreset: 'slide',
    };
    const annotations: ScreenshotAnnotation[] = [
      { id: 's1', kind: 'step', number: 1, x: 0.2, y: 0.3, color: '#ff6a5c' },
      { id: 's2', kind: 'step', number: 2, x: 0.5, y: 0.4, color: '#ff6a5c' },
      { id: 'a1', kind: 'arrow', fromX: 0.2, fromY: 0.2, toX: 0.4, toY: 0.4, color: '#ff6a5c' },
      { id: 'hl1', kind: 'highlight', x: 0.3, y: 0.3, w: 0.2, h: 0.1, color: '#ff6a5c' },
      { id: 'm1', kind: 'magnify', targetX: 0.4, targetY: 0.5, loupeX: 0.7, loupeY: 0.5, radius: 0.06, zoom: 2.2 },
      { id: 'h1', kind: 'hide', x: 0.6, y: 0.7, w: 0.2, h: 0.08, style: 'blur', color: '#1c1c1e' },
    ];

    const plan = buildScreenshotDocumentPlan({
      before,
      sourcePixels,
      analysis,
      look,
      annotations,
      backdropPhoto: null,
      maxTextureSize: 8192,
      idPrefix: 'shot',
    });

    expect(plan.after.width).toBe(1920);
    expect(plan.after.height).toBe(1080);
    // Original screenshot layer stays untouched and clipped inside Screenshot Mask.
    const original = plan.after.layers.find((l) => l.id === 'src-1');
    expect(original?.clipToBelow).toBe(true);
    expect(plan.after.layers.some((l) => l.name === 'Background' && l.vector)).toBe(true);
    expect(plan.after.layers.some((l) => l.name === 'Shadow' && l.effects.some((e) => e.type === 'gaussian-blur'))).toBe(true);
    const addressLayer = plan.after.layers.find((l) => l.name === 'Address' && l.text?.content === 'docs.example.com');
    expect(addressLayer).toBeDefined();
    // Bounded centered text anchors at `x + boxWidth / 2`; verify it is centered on the browser frame, not shifted right.
    const addressCenter = addressLayer!.offset.x + addressLayer!.text!.x + (addressLayer!.text!.boxWidth ?? 0) / 2;
    const frameCenter = plan.layout.frameRect.x + plan.layout.frameRect.w / 2;
    expect(Math.abs(addressCenter - frameCenter)).toBeLessThanOrEqual(2);
    expect(plan.after.layers.some((l) => l.name === 'Arrow 1' && l.vector?.shapes[0]?.stroke.heads === 'end')).toBe(true);
    expect(plan.after.layers.some((l) => l.name === 'Step 2' && l.type === 'group')).toBe(true);
    // Highlight Dim is a live vector compound path (zero full-canvas CPU raster allocation).
    expect(plan.after.layers.some((l) => l.name === 'Highlight Dim' && l.vector && l.vector.shapes[0]!.path.subpaths.length === 2)).toBe(true);
    expect(plan.rasterUploads.some((u) => plan.after.layers.find((l) => l.id === u.layerId)?.name === 'Highlight Dim')).toBe(false);
    expect(plan.after.layers.some((l) => l.name === 'Magnify 1')).toBe(true);
    expect(plan.after.layers.some((l) => l.name === 'Hide 1')).toBe(true);

    // Overlapping highlights merge into a single CCW union cutout (outer CW + 1 merged CCW loop = 2 subpaths) so nonzero never re-darkens overlap.
    const mergedDim = buildHighlightDimPath(
      { x: 0, y: 0, w: 400, h: 300 },
      [
        { x: 40, y: 40, w: 120, h: 80 },
        { x: 100, y: 70, w: 120, h: 80 },
      ],
      6,
    );
    expect(mergedDim.subpaths).toHaveLength(2);
    const signedArea = (anchors: readonly { x: number; y: number }[]) =>
      anchors.reduce((sum, p, i) => {
        const next = anchors[(i + 1) % anchors.length]!;
        return sum + (p.x * next.y - next.x * p.y);
      }, 0) / 2;
    expect(signedArea(mergedDim.subpaths[0]!.anchors)).toBeGreaterThan(0);
    expect(signedArea(mergedDim.subpaths[1]!.anchors)).toBeLessThan(0);

    // Browser/Window Corners slider stays monotonic down to 0 (square, never jumps rounder at 0).
    const r0 = computeScreenshotLayout(analysis, { ...DEFAULT_SCREENSHOT_LOOK, frame: 'browser', cornerRadius: 0 });
    const r4 = computeScreenshotLayout(analysis, { ...DEFAULT_SCREENSHOT_LOOK, frame: 'browser', cornerRadius: 4 });
    const r14 = computeScreenshotLayout(analysis, { ...DEFAULT_SCREENSHOT_LOOK, frame: 'browser', cornerRadius: 14 });
    expect(r0.frameRadii.tl).toBe(0);
    expect(r4.frameRadii.tl).toBe(4);
    expect(r14.frameRadii.tl).toBe(14);

    // Phone frame preserves tall portrait screen aspect even if analysis reported a stubby trimRect.
    const phoneLayout = computeScreenshotLayout(
      { ...makeAnalysis(410, 820), trimRect: { x: 10, y: 10, w: 390, h: 480 } },
      { ...DEFAULT_SCREENSHOT_LOOK, frame: 'phone', trimEmptyRim: true },
    );
    expect(phoneLayout.activeSourceRect.h).toBe(820);

    // 24 MP (6000x4000) Keep plan stays well within the session memory admission ceiling.
    const bigBefore = createDocument({
      name: 'Large Photo',
      width: 6000,
      height: 4000,
      layers: [createRasterLayer({ id: 'big-1', name: 'Large Photo', width: 6000, height: 4000 })],
    });
    const bigPlan = buildScreenshotDocumentPlan({
      before: bigBefore,
      analysis: makeAnalysis(6000, 4000),
      look: { ...DEFAULT_SCREENSHOT_LOOK, trimEmptyRim: false, frame: 'none' },
      annotations: [
        { id: 'hl-big', kind: 'highlight', x: 0.2, y: 0.2, w: 0.4, h: 0.4, color: '#e6574a' },
      ],
      backdropPhoto: null,
      maxTextureSize: 8192,
      idPrefix: 'shot-24mp',
    });
    const verdict = admitDocumentByteGrowth({ beforeDocument: bigBefore, afterDocument: bigPlan.after, historyBytes: 0 });
    expect(verdict.admitted).toBe(true);
  });

  it('persists and sanitizes the last look', () => {
    const custom: ScreenshotLook = {
      ...DEFAULT_SCREENSHOT_LOOK,
      frame: 'laptop',
      sizePreset: 'post',
      padding: 96,
      cornerRadius: 20,
      shadow: 'deep',
      hideStyle: 'solid',
      magnifyZoom: 2.5,
    };
    saveScreenshotLastLook(custom);
    expect(loadScreenshotLastLook()).toEqual(custom);
    expect(normalizeScreenshotLook({ padding: 9999, frame: 'bogus', plainColor: 'javascript:alert(1)', magnifyZoom: 2.2 })).toMatchObject({
      padding: 180,
      frame: 'none',
      plainColor: DEFAULT_SCREENSHOT_LOOK.plainColor,
      magnifyZoom: 2,
    });
  });

  it('commits as one Undo step and restores the exact original document and disposes created GPU layers on Undo', () => {
    const srcW = 640;
    const srcH = 400;
    const before = createDocument({
      name: 'Pasted Image',
      width: srcW,
      height: srcH,
      layers: [createRasterLayer({ id: 'orig-shot', name: 'Pasted Image', width: srcW, height: srcH })],
    });
    const created = new Set<string>();
    const disposed: string[] = [];
    const bridge = {
      maxTextureSize: 8192,
      createLayer: vi.fn((layer: { id: string }) => { created.add(layer.id); }),
      disposeLayer: vi.fn((id: string) => { disposed.push(id); created.delete(id); }),
      installLayerPixelsChecked: vi.fn(() => true),
      replaceLayerPixelsChecked: vi.fn(() => true),
      disposeBackup: vi.fn(),
    } as unknown as LayerResourceBridge;

    useEditorStore.getState().setDocument(before);
    useEditorStore.getState().setResourceBridge(bridge);
    const liveBefore = useEditorStore.getState().document!;

    const plan = buildScreenshotDocumentPlan({
      before: liveBefore,
      sourcePixels: { width: srcW, height: srcH, data: new Uint8Array(srcW * srcH * 4).fill(240) },
      analysis: makeAnalysis(srcW, srcH),
      look: { ...DEFAULT_SCREENSHOT_LOOK, frame: 'window', sizePreset: 'post' },
      annotations: [{ id: 's1', kind: 'step', number: 1, x: 0.3, y: 0.4, color: '#ff6a5c' }],
      backdropPhoto: null,
      maxTextureSize: 8192,
      idPrefix: 'commit-test',
    });

    const result = commitScreenshotPlan(liveBefore, plan, 'Make Screenshot Presentable');
    expect(result).toEqual({ ok: true });
    expect(useEditorStore.getState().document?.width).toBe(1600);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.width).toBe(srcW);
    expect(useEditorStore.getState().document?.height).toBe(srcH);
    expect(useEditorStore.getState().document?.layers.map((l) => l.id)).toEqual(['orig-shot']);
    // Every created layer texture was disposed cleanly on Undo.
    for (const id of [...plan.vectorLayerIds, ...plan.textLayerIds, ...plan.rasterUploads.map((u) => u.layerId)]) {
      expect(disposed).toContain(id);
    }
  });
});
