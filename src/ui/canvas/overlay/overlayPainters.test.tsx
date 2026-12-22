// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { APPEARANCE_RESOLVED_EVENT } from '@/lib/platform/appearance';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import {
  attachSelectionBlockSummary,
  buildSelectionBlockSummary,
  createReducedPreviewSelection,
} from '@/model/selectionBlockSummary';
import {
  createVectorFill,
  createVectorStroke,
  type VectorContent,
  type VectorPath,
} from '@/model/VectorContent';

import {
  CANVAS_GUIDE_DRAFT_ID,
  drawBrushCursorRing,
  drawLiquifyRingMarks,
  drawPenAnchors,
  drawPixelGridLines,
  drawVectorEditAnchors,
  guideAccessibleLabel,
  guidePositionAnnouncement,
  guideStrokeStyle,
  guidesWithDraft,
  pickerSampleSizeShortLabel,
  pickerSourceShortLabel,
  pickerTargetShortLabel,
  RulerOverlay,
  strokeDocumentPolylines,
  useRulerTicks,
  vectorAnchorsInDocumentSpace,
  vectorPolylinesInDocumentSpace,
  type VectorEditAnchor,
} from './overlayPainters';

type DrawCommand = readonly [name: string, ...values: unknown[]];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function recordingContext(): {
  calls: DrawCommand[];
  context: CanvasRenderingContext2D;
} {
  const calls: DrawCommand[] = [];
  let lineWidth = 1;
  const record = (name: string, ...values: unknown[]) => {
    calls.push([name, ...values]);
  };

  const context = {
    arc: (...values: unknown[]) => record('arc', ...values),
    beginPath: () => record('beginPath'),
    closePath: () => record('closePath'),
    drawImage: (...values: unknown[]) => record('drawImage', ...values),
    ellipse: (...values: unknown[]) => record('ellipse', ...values),
    fill: () => record('fill'),
    fillRect: (...values: unknown[]) => record('fillRect', ...values),
    lineTo: (...values: unknown[]) => record('lineTo', ...values),
    moveTo: (...values: unknown[]) => record('moveTo', ...values),
    restore: () => record('restore'),
    save: () => record('save'),
    setLineDash: (values: number[]) => record('setLineDash', [...values]),
    stroke: (...values: unknown[]) => record('stroke', ...values),
    strokeRect: (...values: unknown[]) => record('strokeRect', ...values),
    set fillStyle(value: unknown) {
      record('fillStyle', value);
    },
    set imageSmoothingEnabled(value: unknown) {
      record('imageSmoothingEnabled', value);
    },
    set lineDashOffset(value: unknown) {
      record('lineDashOffset', value);
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(value: number) {
      lineWidth = value;
      record('lineWidth', value);
    },
    set strokeStyle(value: unknown) {
      record('strokeStyle', value);
    },
  } as unknown as CanvasRenderingContext2D;

  return { calls, context };
}

/** What `strokeInk` draws at line width 1: the casing, then the ink. */
function inkStroke(alpha: number): DrawCommand[] {
  return [
    ['lineWidth', 3],
    ['strokeStyle', inkCasing(INK, 0.7 * alpha)],
    ['stroke'],
    ['lineWidth', 1],
    ['strokeStyle', inkAlpha(INK.ink, alpha)],
    ['stroke'],
  ];
}

function contentFromPaths(paths: readonly VectorPath[]): VectorContent {
  return {
    shapes: paths.map((path, index) => ({
      id: 'shape-' + index.toString(),
      path,
      fill: createVectorFill(),
      stroke: createVectorStroke(),
    })),
  };
}

describe('Liquify ring marks', () => {
  /** The chevron at the ring's right-hand point: its tip relative to the mean of its two arm ends. */
  const pointing = (mark: Parameters<typeof drawLiquifyRingMarks>[3]) => {
    const { calls, context } = recordingContext();
    drawLiquifyRingMarks(context, { x: 100, y: 100 }, 40, mark);
    const [start, tip, end] = calls.filter(([name]) => name === 'moveTo' || name === 'lineTo') as [string, number, number][];
    return [Math.sign(tip![1] - (start![1] + end![1]) / 2), Math.sign(tip![2] - (start![2] + end![2]) / 2)];
  };

  it('points out, in, or round the ring the way the pixels move', () => {
    expect(pointing('out')).toEqual([1, 0]);
    expect(pointing('in')).toEqual([-1, 0]);
    // Screen y points down: counterclockwise climbs on the right-hand side.
    expect(pointing('counterclockwise')).toEqual([0, -1]);
    expect(pointing('clockwise')).toEqual([0, 1]);
  });

  it('draws nothing for Push or on a ring too small to hold the marks', () => {
    const { calls, context } = recordingContext();
    drawLiquifyRingMarks(context, { x: 0, y: 0 }, 40, 'none');
    drawLiquifyRingMarks(context, { x: 0, y: 0 }, 6, 'out');
    expect(calls).toEqual([]);
  });
});

describe('overlay painter command contracts', () => {
  it('strokes only drawable polylines, preserving transformed point order and closure', () => {
    const { calls, context } = recordingContext();

    strokeDocumentPolylines(
      context,
      (point) => ({ x: point.x * 2, y: point.y + 10 }),
      [
        { closed: true, points: [{ x: 99, y: 99 }] },
        { closed: false, points: [{ x: 1, y: 2 }, { x: 3, y: 4 }] },
        { closed: true, points: [{ x: 5, y: 6 }, { x: 7, y: 8 }, { x: 9, y: 10 }] },
      ],
      INK,
    );

    expect(calls).toEqual([
      ['beginPath'],
      ['moveTo', 2, 12],
      ['lineTo', 6, 14],
      ...inkStroke(1),
      ['beginPath'],
      ['moveTo', 10, 16],
      ['lineTo', 14, 18],
      ['lineTo', 18, 20],
      ['closePath'],
      ...inkStroke(1),
    ]);
  });

  it('draws pen handles before anchors and highlights a valid closing target', () => {
    const { calls, context } = recordingContext();

    drawPenAnchors(
      context,
      (point) => point,
      [
        { x: 10, y: 20, hIn: { x: 5, y: 15 }, hOut: { x: 15, y: 25 } },
        { x: 30, y: 40 },
      ],
      { x: 12, y: 21 },
      INK,
    );

    expect(calls).toEqual([
      ['setLineDash', []],
      ['lineWidth', 1],
      ['beginPath'],
      ['moveTo', 10, 20],
      ['lineTo', 5, 15],
      ...inkStroke(0.8),
      ['fillStyle', INK.ink],
      ['beginPath'],
      ['arc', 5, 15, 2.5, 0, Math.PI * 2],
      ['fill'],
      ['setLineDash', []],
      ['lineWidth', 1],
      ['beginPath'],
      ['moveTo', 10, 20],
      ['lineTo', 15, 25],
      ...inkStroke(0.8),
      ['fillStyle', INK.ink],
      ['beginPath'],
      ['arc', 15, 25, 2.5, 0, Math.PI * 2],
      ['fill'],
      ['fillStyle', INK.ink],
      ['strokeStyle', INK.ink],
      ['fillRect', 6, 16, 8, 8],
      ['strokeRect', 6, 16, 8, 8],
      ['fillStyle', '#1f1f22'],
      ['strokeStyle', INK.ink],
      ['fillRect', 27, 37, 6, 6],
      ['strokeRect', 27, 37, 6, 6],
    ]);
  });

  it('requires both enough anchors and a nearby cursor before offering closure', () => {
    const single = recordingContext();

    drawPenAnchors(single.context, (point) => point, [{ x: 10, y: 20 }], { x: 10, y: 20 }, INK);

    expect(single.calls).toEqual([
      ['fillStyle', '#1f1f22'],
      ['strokeStyle', INK.ink],
      ['fillRect', 7, 17, 6, 6],
      ['strokeRect', 7, 17, 6, 6],
    ]);

    const far = recordingContext();
    drawPenAnchors(
      far.context,
      (point) => point,
      [{ x: 10, y: 20 }, { x: 30, y: 40 }],
      { x: 100, y: 100 },
      INK,
    );

    expect(far.calls).toEqual([
      ['fillStyle', '#1f1f22'],
      ['strokeStyle', INK.ink],
      ['fillRect', 7, 17, 6, 6],
      ['strokeRect', 7, 17, 6, 6],
      ['fillStyle', '#1f1f22'],
      ['strokeStyle', INK.ink],
      ['fillRect', 27, 37, 6, 6],
      ['strokeRect', 27, 37, 6, 6],
    ]);
  });

  it('draws committed vector handles and gives only the addressed anchor selected chrome', () => {
    const { calls, context } = recordingContext();
    const anchors: VectorEditAnchor[] = [
      {
        ref: { shapeIndex: 0, subpathIndex: 1, anchorIndex: 2 },
        point: { x: 10, y: 20 },
        hIn: { x: 5, y: 15 },
        hOut: { x: 15, y: 25 },
      },
      {
        ref: { shapeIndex: 1, subpathIndex: 0, anchorIndex: 2 },
        point: { x: 30, y: 40 },
        hIn: null,
        hOut: null,
      },
    ];

    drawVectorEditAnchors(
      context,
      (point) => point,
      anchors,
      { shapeIndex: 0, subpathIndex: 1, anchorIndex: 2 },
      INK,
    );

    expect(calls).toEqual([
      ['setLineDash', []],
      ['lineWidth', 1],
      ['beginPath'],
      ['moveTo', 10, 20],
      ['lineTo', 5, 15],
      ...inkStroke(0.8),
      ['fillStyle', INK.ink],
      ['beginPath'],
      ['arc', 5, 15, 2.5, 0, Math.PI * 2],
      ['fill'],
      ['setLineDash', []],
      ['lineWidth', 1],
      ['beginPath'],
      ['moveTo', 10, 20],
      ['lineTo', 15, 25],
      ...inkStroke(0.8),
      ['fillStyle', INK.ink],
      ['beginPath'],
      ['arc', 15, 25, 2.5, 0, Math.PI * 2],
      ['fill'],
      ['fillStyle', INK.ink],
      ['strokeStyle', '#ffffff'],
      ['fillRect', 6, 16, 8, 8],
      ['strokeRect', 6, 16, 8, 8],
      ['fillStyle', '#1f1f22'],
      ['strokeStyle', INK.ink],
      ['fillRect', 27, 37, 6, 6],
      ['strokeRect', 27, 37, 6, 6],
    ]);
  });
});

describe('marching ants', () => {
  it('draws complementary committed path strokes with phase-shifted dashes', () => {
    const { calls, context } = recordingContext();
    const path = { name: 'injected-path' } as unknown as Path2D;
    const boundary: SelectionBoundary = { kind: 'path', path };

    drawMarchingAnts(context, boundary, 3);

    expect(calls).toEqual([
      ['save'],
      ['strokeStyle', 'rgba(0,0,0,0.9)'],
      ['lineWidth', 1],
      ['setLineDash', [4, 4]],
      ['lineDashOffset', -3],
      ['stroke', path],
      ['restore'],
      ['save'],
      ['strokeStyle', 'rgba(255,255,255,0.95)'],
      ['lineWidth', 1],
      ['setLineDash', [4, 4]],
      ['lineDashOffset', 1],
      ['stroke', path],
      ['restore'],
    ]);
  });

  it('uses the preview palette and dash rhythm without changing the supplied path', () => {
    const { calls, context } = recordingContext();
    const path = { name: 'preview-path' } as unknown as Path2D;

    drawMarchingAnts(context, { kind: 'path', path }, 2, 'preview');

    expect(calls).toEqual([
      ['save'],
      ['strokeStyle', 'rgba(14,14,16,0.35)'],
      ['lineWidth', 1],
      ['setLineDash', [3, 5]],
      ['lineDashOffset', -2],
      ['stroke', path],
      ['restore'],
      ['save'],
      ['strokeStyle', '#54a7ffad'],
      ['lineWidth', 1],
      ['setLineDash', [3, 5]],
      ['lineDashOffset', 2],
      ['stroke', path],
      ['restore'],
    ]);
  });

  it('blits a raster boundary at its full display size with smoothing disabled', () => {
    const { calls, context } = recordingContext();
    const canvas = { name: 'injected-raster-canvas' } as unknown as HTMLCanvasElement;

    drawMarchingAnts(context, {
      kind: 'raster',
      canvas,
      drawWidth: 320,
      drawHeight: 180,
    }, 99);

    expect(calls).toEqual([
      ['save'],
      ['imageSmoothingEnabled', false],
      ['drawImage', canvas, 0, 0, 320, 180],
      ['restore'],
    ]);
  });
});

describe('vector overlay geometry', () => {
  const layer = createRasterLayer({
    id: 'scaled-vector-layer',
    name: 'Scaled vector layer',
    width: 20,
    height: 30,
    sourceSize: { w: 10, h: 10 },
    offset: { x: 5, y: 7 },
  });

  it('maps every anchor and handle to document space while preserving its address', () => {
    const content: VectorContent = {
      shapes: [
        {
          id: 'first-shape',
          path: {
            subpaths: [
              {
                closed: false,
                anchors: [
                  { x: 1, y: 2, hIn: { x: 0, y: 2 }, hOut: { x: 2, y: 2 } },
                  { x: 3, y: 4 },
                ],
              },
              { closed: false, anchors: [{ x: 5, y: 6 }] },
            ],
          },
          fill: createVectorFill(),
          stroke: createVectorStroke(),
        },
        {
          id: 'second-shape',
          path: { subpaths: [{ closed: false, anchors: [{ x: 7, y: 8 }] }] },
          fill: createVectorFill(),
          stroke: createVectorStroke(),
        },
      ],
    };

    expect(vectorAnchorsInDocumentSpace(layer, content)).toEqual([
      {
        ref: { shapeIndex: 0, subpathIndex: 0, anchorIndex: 0 },
        point: { x: 7, y: 13 },
        hIn: { x: 5, y: 13 },
        hOut: { x: 9, y: 13 },
      },
      {
        ref: { shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 },
        point: { x: 11, y: 19 },
        hIn: null,
        hOut: null,
      },
      {
        ref: { shapeIndex: 0, subpathIndex: 1, anchorIndex: 0 },
        point: { x: 15, y: 25 },
        hIn: null,
        hOut: null,
      },
      {
        ref: { shapeIndex: 1, subpathIndex: 0, anchorIndex: 0 },
        point: { x: 19, y: 31 },
        hIn: null,
        hOut: null,
      },
    ]);
  });

  it('flattens straight vector subpaths and maps their open/closed polylines', () => {
    const content = contentFromPaths([
      {
        subpaths: [{
          closed: false,
          anchors: [{ x: 1, y: 1 }, { x: 2, y: 3 }],
        }],
      },
      {
        subpaths: [{
          closed: true,
          anchors: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }],
        }],
      },
    ]);

    expect(vectorPolylinesInDocumentSpace(layer, content)).toEqual([
      {
        closed: false,
        points: [{ x: 7, y: 10 }, { x: 9, y: 16 }],
      },
      {
        closed: true,
        points: [{ x: 5, y: 7 }, { x: 9, y: 7 }, { x: 9, y: 13 }],
      },
    ]);
  });
});

describe('overlay labels', () => {
  it('uses compact picker labels for both targets, sources, and sample sizes', () => {
    expect(pickerTargetShortLabel('foreground')).toBe('FG');
    expect(pickerTargetShortLabel('background')).toBe('BG');
    expect(pickerSourceShortLabel('merged')).toBe('Merged');
    expect(pickerSourceShortLabel('layer')).toBe('Layer');
    expect(pickerSampleSizeShortLabel(1)).toBe('Point');
    expect(pickerSampleSizeShortLabel(5)).toBe('5×5');
  });
});

describe('guide overlays', () => {
  const guides = [
    { id: 'vertical-guide', orientation: 'vertical' as const, position: 12 },
    { id: 'horizontal-guide', orientation: 'horizontal' as const, position: 24 },
  ];

  it('moves only the matching guide without mutating the stored guide list', () => {
    const displayed = guidesWithDraft(guides, {
      guideId: 'vertical-guide',
      orientation: 'vertical',
      pointerId: 7,
      point: { x: 42, y: 0 },
      position: 42,
    });

    expect(displayed).toEqual([
      { id: 'vertical-guide', orientation: 'vertical', position: 42 },
      guides[1],
    ]);
    expect(displayed[0]).not.toBe(guides[0]);
    expect(displayed[1]).toBe(guides[1]);
    expect(guides[0]?.position).toBe(12);
  });

  it('appends a stable temporary id for a newly dragged guide', () => {
    const displayed = guidesWithDraft(guides, {
      guideId: null,
      orientation: 'horizontal',
      pointerId: 8,
      point: { x: 0, y: 36 },
      position: 36,
    });

    expect(displayed).toEqual([
      ...guides,
      { id: CANVAS_GUIDE_DRAFT_ID, orientation: 'horizontal', position: 36 },
    ]);
    expect(guidesWithDraft(guides, null)).toEqual(guides);
  });

  it('doubles a guide stroke while it is focused, dragged or drafted', () => {
    const idle = guideStrokeStyle(false, INK);
    const active = guideStrokeStyle(true, INK);

    // The width carries the state; both share the one canvas ink.
    expect(idle).toEqual({ lineWidth: 1, strokeStyle: INK.ink });
    expect(active).toEqual({ lineWidth: 2, strokeStyle: INK.ink });
  });

  it('paints a focused guide through the shared helper, on a real 2D context', () => {
    const { calls, context } = recordingContext();

    for (const active of [false, true]) {
      const stroke = guideStrokeStyle(active, INK);
      context.lineWidth = stroke.lineWidth;
      context.strokeStyle = stroke.strokeStyle;
      context.beginPath();
      context.moveTo(10.5, 0);
      context.lineTo(10.5, 40);
      context.stroke();
    }

    const widths = calls.filter(([name]) => name === 'lineWidth').map(([, value]) => value);
    expect(widths).toEqual([1, 2]);
  });

  it('announces rounded position, orientation, and compact key hints in px', () => {
    const vertical = guideAccessibleLabel({ id: 'v', orientation: 'vertical', position: 12.4 });
    const horizontal = guideAccessibleLabel({ id: 'h', orientation: 'horizontal', position: 12.6 });

    expect(vertical).toBe(
      'Vertical guide at 12 px · drag to move, arrows nudge (Shift ×10), Delete removes',
    );
    expect(horizontal).toBe(
      'Horizontal guide at 13 px · drag to move, arrows nudge (Shift ×10), Delete removes',
    );

    for (const label of [
      vertical,
      horizontal,
      guideAccessibleLabel({ id: 'v4', orientation: 'vertical', position: 412 }),
      guideAccessibleLabel({ id: 'h4', orientation: 'horizontal', position: 4096 }),
    ]) {
      expect(label).toContain(' px');
      expect(label).not.toContain('pixels');
      expect(label.length).toBeLessThan(90);
    }
  });

  it('announces a guide move as position alone, with no instruction manual', () => {
    expect(guidePositionAnnouncement({ id: 'v', orientation: 'vertical', position: 12.4 })).toBe('Vertical guide at 12 pixels.');
    expect(guidePositionAnnouncement({ id: 'h', orientation: 'horizontal', position: 12.6 })).toBe('Horizontal guide at 13 pixels.');
    // The keys a guide answers to belong to its name and its description, which
    // are read once. A nudge repeats only what the nudge changed.
    expect(guidePositionAnnouncement({ id: 'v', orientation: 'vertical', position: 311 })).not.toContain('Move tool');
  });
});

describe('RulerOverlay', () => {
  it('shows a muted aria-hidden px unit in the ruler corner', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

    const { container } = render(
      <RulerOverlay horizontalTicks={[]} verticalTicks={[]} />,
    );

    const corner = container.querySelector('[data-canvas-horizontal-ruler="true"] > div');
    expect(corner).not.toBeNull();
    expect(corner?.textContent?.trim()).toBe('px');
    expect(corner?.getAttribute('aria-hidden')).toBe('true');
    expect(corner?.className).toContain('text-ruler-ink');
    expect(corner?.className).toContain('text-[10px]');
  });

  it('repaints ticks and labels with the new ink when the system appearance flips', () => {
    const inks: string[] = [];
    const context = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      fillText: vi.fn(),
      font: '',
      restore: vi.fn(),
      rotate: vi.fn(),
      save: vi.fn(),
      setTransform: vi.fn(),
      textAlign: '',
      textBaseline: '',
      translate: vi.fn(),
    };
    Object.defineProperty(context, 'fillStyle', {
      configurable: true,
      get: () => inks[inks.length - 1] ?? '',
      set: (value: string) => { inks.push(value); },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    const root = document.documentElement;
    root.setAttribute('data-theme', 'dark');
    const getComputedStyleSpy = vi.spyOn(globalThis, 'getComputedStyle').mockImplementation(() => ({
      getPropertyValue: (name: string) => {
        const light = root.getAttribute('data-theme') === 'light';
        return name === '--ruler-ink' ? (light ? '#111111' : '#eeeeee') : '#444444';
      },
    }) as unknown as CSSStyleDeclaration);

    render(
      <RulerOverlay
        canvasHeight={200}
        canvasWidth={300}
        horizontalTicks={[{ label: '0', major: true, position: 10, value: 0 }]}
        verticalTicks={[{ label: '0', major: true, position: 40, value: 0 }]}
      />,
    );
    expect(inks).toContain('#eeeeee');
    expect(inks).not.toContain('#111111');
    // Ticks are the ink, not the hairline border colour, and stop short of the label that ends 10 px from the edge.
    expect(inks).not.toContain('#444444');
    expect(context.fillRect).toHaveBeenCalledWith(10, 16, 1, 8);

    context.fillText.mockClear();
    context.fillRect.mockClear();
    getComputedStyleSpy.mockClear();
    root.setAttribute('data-theme', 'light');
    act(() => {
      window.dispatchEvent(new CustomEvent(APPEARANCE_RESOLVED_EVENT, { detail: { theme: 'light' } }));
    });

    expect(getComputedStyleSpy).toHaveBeenCalled();
    expect(context.fillRect).toHaveBeenCalled();
    expect(context.fillText).toHaveBeenCalled();
    expect(inks).toContain('#111111');
    root.removeAttribute('data-theme');
  });
});

describe('block-accelerated and incremental marching-ants boundaries', () => {
  it('matches unaccelerated screen coverage and boundary edges bit-for-bit across zooms and slices', () => {
    const sourceWidth = 123;
    const sourceHeight = 97;
    const sourceData = new Float32Array(sourceWidth * sourceHeight);

    for (let y = 0; y < sourceHeight; y += 1) {
      for (let x = 0; x < sourceWidth; x += 1) {
        const inSky = y >= 6 && y <= 58 && x >= 8 && x <= 112;
        const inHole = (x - 45) * (x - 45) + (y - 30) * (y - 30) <= 64;
        const speckle = ((x * 17 + y * 31) % 29) === 0;
        const featherBand = y === 58 ? 0.5 : (y === 59 ? 0.49 : 0);
        if ((inSky && !inHole) || speckle) {
          sourceData[y * sourceWidth + x] = 1;
        } else if (featherBand > 0) {
          sourceData[y * sourceWidth + x] = featherBand;
        }
      }
    }

    const selection = createSelectionFromNormalizedMask(sourceWidth, sourceHeight, sourceData);
    const summary = buildSelectionBlockSummary(sourceWidth, sourceHeight, sourceData, selection.bounds);

    const screenWidth = 48;
    const screenHeight = 36;
    const directCoverage = new Uint8Array(screenWidth * screenHeight);
    const acceleratedCoverage = new Uint8Array(screenWidth * screenHeight);

    const endDirect = buildBlockAcceleratedScreenCoverage({
      coverage: directCoverage,
      width: screenWidth,
      screenMinX: 0,
      screenMaxX: screenWidth - 1,
      rowStart: 0,
      rowEnd: screenHeight - 1,
      rasterScale: 1,
      panX: 3.25,
      panY: 1.75,
      zoomX: 0.34,
      zoomY: 0.34,
      sourceWidth,
      sourceHeight,
      sourceData,
      summary: null,
    });
    expect(endDirect).toBe(screenHeight);

    let nextRow = 0;
    let clock = 0;
    let slices = 0;
    while (nextRow < screenHeight) {
      nextRow = buildBlockAcceleratedScreenCoverage({
        coverage: acceleratedCoverage,
        width: screenWidth,
        screenMinX: 0,
        screenMaxX: screenWidth - 1,
        rowStart: nextRow,
        rowEnd: screenHeight - 1,
        rasterScale: 1,
        panX: 3.25,
        panY: 1.75,
        zoomX: 0.34,
        zoomY: 0.34,
        sourceWidth,
        sourceHeight,
        sourceData,
        summary,
        budgetMs: 0.5,
        now: () => {
          clock += 1;
          return clock;
        },
      });
      slices += 1;
    }

    expect(slices).toBeGreaterThan(1);
    expect(Array.from(acceleratedCoverage)).toEqual(Array.from(directCoverage));

    const directEdges = extractScreenCoverageBoundaryEdges(
      directCoverage,
      screenWidth,
      screenHeight,
      0,
      screenWidth - 1,
      0,
      screenHeight - 1,
    );
    const acceleratedEdges = extractScreenCoverageBoundaryEdges(
      acceleratedCoverage,
      screenWidth,
      screenHeight,
      0,
      screenWidth - 1,
      0,
      screenHeight - 1,
    );
    expect(Array.from(acceleratedEdges.edgeIndices)).toEqual(Array.from(directEdges.edgeIndices));
  });

  it('projects ReducedSelectionPreviewGrid boundaries to document screen scale without full-mask data', () => {
    const recordedSegments: Array<readonly [string, number, number]> = [];
    const originalPath2D = globalThis.Path2D;
    class RecordingPath2D {
      moveTo(x: number, y: number) {
        recordedSegments.push(['M', x, y]);
      }
      lineTo(x: number, y: number) {
        recordedSegments.push(['L', x, y]);
      }
    }
    globalThis.Path2D = RecordingPath2D as unknown as typeof Path2D;

    try {
      const gridData = new Float32Array(4 * 4);
      gridData[1 * 4 + 1] = 1;
      const preview = createReducedPreviewSelection(4000, 2000, {
        gridWidth: 4,
        gridHeight: 4,
        data: gridData,
        bounds: { x: 1, y: 1, w: 1, h: 1 },
      });

      expect(preview.data.length).toBe(0);
      const boundary = selectionBoundary(
        preview,
        { zoom: 0.5, panX: 10, panY: 20 },
        { width: 800, height: 600 },
        'preview',
      );
      expect(boundary.kind).toBe('path');
      // Cell (1, 1) spans x: [1000..2000], y: [500..1000] in document coords;
      // at zoom 0.5 + pan (10, 20), screen rect is [510..1010] x [270..520].
      expect(recordedSegments).toContainEqual(['M', 510, 270]);
      expect(recordedSegments).toContainEqual(['L', 1010, 270]);
      expect(recordedSegments).toContainEqual(['L', 510, 520]);
    } finally {
      globalThis.Path2D = originalPath2D;
    }
  });

  it('refines large zoomed-out selections incrementally across frames and caches unchanged phase steps', () => {
    const putImageDataCalls: Array<readonly [number, number, number, number]> = [];
    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag !== 'canvas') {
        throw new Error('Unexpected tag: ' + tag);
      }
      return {
        width: 0,
        height: 0,
        getContext(type: string) {
          if (type !== '2d') return null;
          return {
            createImageData(w: number, h: number) {
              return {
                width: w,
                height: h,
                data: new Uint8ClampedArray(w * h * 4),
              } as unknown as ImageData;
            },
            putImageData(
              _img: ImageData,
              _dx: number,
              _dy: number,
              dirtyX: number,
              dirtyY: number,
              dirtyW: number,
              dirtyH: number,
            ) {
              putImageDataCalls.push([dirtyX, dirtyY, dirtyW, dirtyH]);
            },
          };
        },
      };
    }) as unknown as typeof document.createElement);

    try {
      const width = 1000;
      const height = 800;
      const mask = new Float32Array(width * height);
      for (let y = 40; y < 740; y += 1) {
        const row = y * width;
        for (let x = 50; x < 950; x += 1) {
          mask[row + x] = 1;
        }
      }
      const selection = createSelectionFromNormalizedMask(
        width,
        height,
        mask,
        0,
        { x: 50, y: 40, w: 900, h: 700 },
      );

      const boundary = selectionBoundary(
        selection,
        { zoom: 0.25, panX: 0, panY: 0 },
        { width: 260, height: 210 },
        'committed',
      );
      expect(boundary.kind).toBe('animated-raster');
      if (boundary.kind !== 'animated-raster') {
        return;
      }

      // Even if summary finished or is still refining, finish all slices cleanly.
      let safety = 0;
      while (!boundary.state.complete && safety < 50) {
        advanceSelectionBoundary(boundary, 4);
        safety += 1;
      }
      expect(boundary.state.complete).toBe(true);
      expect(advanceSelectionBoundary(boundary, 4)).toBe(false);
      expect(boundary.state.edgeIndices.length).toBeGreaterThan(0);

      const { calls, context } = recordingContext();
      const beforePuts = putImageDataCalls.length;
      drawMarchingAnts(context, boundary, 2.1);
      expect(putImageDataCalls.length).toBe(beforePuts + 1);
      // Same integer phase step (floor(2.7) === 2) skips pixel rewrites and putImageData.
      drawMarchingAnts(context, boundary, 2.7);
      expect(putImageDataCalls.length).toBe(beforePuts + 1);
      // Advancing integer phase step updates edge pixels cleanly.
      drawMarchingAnts(context, boundary, 3.0);
      expect(putImageDataCalls.length).toBe(beforePuts + 2);
      expect(calls.filter(([name]) => name === 'drawImage').length).toBe(3);

      // Also verify pre-attached worker block summary completes immediately on frame 1.
      const preSummarized = createSelectionFromNormalizedMask(
        width,
        height,
        mask,
        0,
        { x: 50, y: 40, w: 900, h: 700 },
      );
      attachSelectionBlockSummary(
        preSummarized,
        buildSelectionBlockSummary(width, height, mask, preSummarized.bounds),
      );
      const fastBoundary = selectionBoundary(
        preSummarized,
        { zoom: 0.25, panX: 0, panY: 0 },
        { width: 260, height: 210 },
        'committed',
      );
      expect(fastBoundary.kind).toBe('animated-raster');
      if (fastBoundary.kind === 'animated-raster') {
        expect(fastBoundary.state.complete).toBe(true);
      }
    } finally {
      createElementSpy.mockRestore();
    }
  });
});

import { DEFAULT_CANVAS_INK as INK, inkAlpha, inkCasing } from './canvasInk';
import { advanceSelectionBoundary, buildBlockAcceleratedScreenCoverage, drawMarchingAnts, extractScreenCoverageBoundaryEdges, selectionBoundary, type SelectionBoundary } from './selectionOutline';

describe('drawPenAnchors close target at low zoom (hx-vectoredit)', () => {
  it('lights the first anchor when the pointer is 6 screen px away at 25% zoom', () => {
    const { calls, context } = recordingContext();
    const quarter = (point: { x: number; y: number }) => ({ x: point.x * 0.25, y: point.y * 0.25 });

    drawPenAnchors(context, quarter, [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }], { x: 24, y: 0 }, INK);

    expect(calls.slice(0, 1)).toEqual([['fillStyle', INK.ink]]);
  });
});

describe('pixel grid', () => {
  const luminance = (style: string, under: number) => {
    const [r, , , alpha] = (/\(([^)]+)\)/u.exec(style)![1]!).split(',').map(Number) as [number, number, number, number];
    return under + (r - under) * alpha;
  };

  it.each([8, 16])('shows on black, mid-grey and white pixels alike at %ix', (zoom) => {
    const { calls, context } = recordingContext();
    drawPixelGridLines(context, { width: 4, height: 3 }, { panX: 0, panY: 0, zoom }, { width: 400, height: 300, dpr: 1 });
    const inks = calls.filter(([name]) => name === 'strokeStyle').map(([, style]) => String(style));
    for (const pixel of [0, 64, 128, 192, 255]) {
      const contrast = Math.max(...inks.map((ink) => Math.abs(luminance(ink, pixel) - pixel)));
      expect(contrast, `${zoom.toString()}x over ${pixel.toString()}`).toBeGreaterThan(18);
    }
  });

  it('draws one line per pixel edge on screen and none outside the photo', () => {
    const { calls, context } = recordingContext();
    drawPixelGridLines(context, { width: 4, height: 3 }, { panX: 10, panY: 20, zoom: 8 }, { width: 400, height: 300, dpr: 1 });
    // 5 vertical and 4 horizontal edges; the light line beside the far edge would fall outside the photo.
    expect(calls.filter(([name]) => name === 'moveTo')).toHaveLength(9 + 7);
    const offscreen = recordingContext();
    drawPixelGridLines(offscreen.context, { width: 4, height: 3 }, { panX: 900, panY: 20, zoom: 8 }, { width: 400, height: 300, dpr: 1 });
    expect(offscreen.calls).toEqual([]);
  });
});

describe('brush cursor ring', () => {
  it('draws a circle, or the tip outline when the metrics carry one', () => {
    const round = recordingContext();
    drawBrushCursorRing(round.context, { x: 50, y: 60 }, { innerRadius: null, outerRadius: 20 }, 1);
    expect(round.calls).toEqual([['beginPath'], ['arc', 50, 60, 21, 0, Math.PI * 2], ['stroke']]);
    const nib = recordingContext();
    drawBrushCursorRing(nib.context, { x: 50, y: 60 }, { innerRadius: null, outerRadius: 20, ellipse: { radiusX: 20, radiusY: 5, angle: 1 } }, 0);
    expect(nib.calls).toEqual([['beginPath'], ['ellipse', 50, 60, 20, 5, 1, 0, Math.PI * 2], ['stroke']]);
  });
});

describe('ruler repaint', () => {
  it('repaints for a pan, not for a render that moved nothing', () => {
    const clearRect = vi.fn();
    const context = new Proxy({} as Record<string, unknown>, { get: (target, key: string) => key === 'clearRect' ? clearRect : target[key] ?? (() => undefined), set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    function Stage({ pan }: { pan: number }) {
      const horizontal = useRulerTicks(true, 400, 300, pan, 1);
      const vertical = useRulerTicks(true, 300, 200, 0, 1);
      return <RulerOverlay canvasHeight={200} canvasWidth={300} dpr={1} horizontalTicks={horizontal} verticalTicks={vertical} />;
    }
    const { rerender } = render(<Stage pan={0} />);
    const painted = clearRect.mock.calls.length;
    expect(painted).toBeGreaterThan(0);
    rerender(<Stage pan={0} />);
    rerender(<Stage pan={0} />);
    expect(clearRect).toHaveBeenCalledTimes(painted);
    rerender(<Stage pan={5} />);
    expect(clearRect.mock.calls.length).toBeGreaterThan(painted);
  });

  it('gives hidden rulers one stable empty list', () => {
    const { result, rerender } = renderHook(({ pan }) => useRulerTicks(false, 400, 300, pan, 1), { initialProps: { pan: 0 } });
    const first = result.current;
    expect(first).toEqual([]);
    rerender({ pan: 9 });
    expect(result.current).toBe(first);
  });

  it('feeds the canvas rulers', () => {
    const source = readFileSync('src/ui/canvas/CanvasView.tsx', 'utf8');
    expect(source).toContain('const horizontalRulerTicks = useRulerTicks(');
    expect(source).toContain('const verticalRulerTicks = useRulerTicks(');
  });
});
