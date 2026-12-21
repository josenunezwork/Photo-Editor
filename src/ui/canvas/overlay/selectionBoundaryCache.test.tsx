// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSelectionFromMask, createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { attachSelectionBlockSummary, buildSelectionBlockSummary } from '@/model/selectionBlockSummary';

import { RulerOverlay } from './overlayPainters';
import { advanceSelectionBoundary, drawMarchingAnts, selectionBoundary, type SelectionBoundary } from './selectionOutline';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('selectionBoundary document-edge cache', () => {
  it('extracts mask edges once and projects subsequent pan/zoom frames without re-reading mask pixels', () => {
    const recordedOps: Array<Array<readonly [string, number, number]>> = [];
    vi.stubGlobal(
      'Path2D',
      class FakePath2D {
        readonly ops: Array<readonly [string, number, number]> = [];
        constructor() {
          recordedOps.push(this.ops);
        }
        moveTo(x: number, y: number) {
          this.ops.push(['M', x, y]);
        }
        lineTo(x: number, y: number) {
          this.ops.push(['L', x, y]);
        }
      },
    );

    const mask = new Float32Array(8 * 8);
    mask[0] = 1; // touches x=0 and y=0 borders
    mask[2 * 8 + 3] = 1;
    mask[2 * 8 + 4] = 1;
    const base = createSelectionFromMask(8, 8, mask);

    let dataReads = 0;
    const trackedData = new Proxy(base.data, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && /^\d+$/u.test(prop)) {
          dataReads += 1;
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const selection: Selection = {
      ...base,
      data: trackedData,
    };

    const first = selectionBoundary(
      selection,
      { panX: 10, panY: 20, zoom: 2 },
      { height: 600, width: 800 },
      'committed',
    );
    expect(first.kind).toBe('path');
    expect(dataReads).toBeGreaterThan(0);

    const readsAfterFirst = dataReads;
    const second = selectionBoundary(
      selection,
      { panX: -30, panY: 15, zoom: 4 },
      { height: 600, width: 800 },
      'committed',
    );
    expect(second.kind).toBe('path');
    expect(dataReads).toBe(readsAfterFirst);

    // Every segment in the second projection is scaled and translated identically.
    expect(recordedOps).toHaveLength(2);
    expect(recordedOps[0]!.length).toBeGreaterThan(0);
    expect(recordedOps[1]!.length).toBe(recordedOps[0]!.length);
    for (let i = 0; i < recordedOps[0]!.length; i += 1) {
      const [opA, xA, yA] = recordedOps[0]![i]!;
      const [opB, xB, yB] = recordedOps[1]![i]!;
      expect(opB).toBe(opA);
      const docX = (xA - 10) / 2;
      const docY = (yA - 20) / 2;
      expect(xB).toBe(-30 + docX * 4);
      expect(yB).toBe(15 + docY * 4);
    }
  });
});

describe('zoomed-out animated ants reuse their buffers across pan and zoom frames', () => {
  const counts = { canvases: 0, imageData: 0, clears: 0 };
  const stubDocument = {
    createElement(tag: string) {
      if (tag !== 'canvas') throw new Error('Unexpected tag: ' + tag);
      counts.canvases += 1;
      return {
        width: 0,
        height: 0,
        getContext: () => ({
          clearRect: () => { counts.clears += 1; },
          createImageData: (w: number, h: number) => {
            counts.imageData += 1;
            return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
          },
          putImageData: () => {},
        }),
      };
    },
  } as unknown as Document;

  const largeSelection = (): Selection => {
    const width = 1200;
    const height = 900;
    const mask = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const dx = x - 600;
        const dy = y - 450;
        if (dx * dx + dy * dy < 400 * 400 && (dx * 5 + dy * 3) % 23 !== 0) mask[y * width + x] = 1;
      }
    }
    const sel = createSelectionFromNormalizedMask(width, height, mask, 0, { x: 200, y: 50, w: 800, h: 800 });
    attachSelectionBlockSummary(sel, buildSelectionBlockSummary(width, height, mask, sel.bounds));
    return sel;
  };
  const size = { width: 400, height: 300, dpr: 2 };
  const vp1 = { zoom: 0.5, panX: 0, panY: 0 };
  const vp2 = { zoom: 0.45, panX: 37.5, panY: -21.25 };

  const withStubDocument = (run: () => void) => {
    const originalDocument = globalThis.document;
    globalThis.document = stubDocument;
    counts.canvases = 0;
    counts.imageData = 0;
    counts.clears = 0;
    // A frozen clock gives every build its whole slice budget, so each outline completes on the first call.
    vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      run();
    } finally {
      globalThis.document = originalDocument;
    }
  };
  const animated = (boundary: SelectionBoundary) => {
    if (boundary.kind !== 'animated-raster') throw new Error('Expected an animated raster.');
    return boundary.state;
  };

  it('reuses the canvas, coverage and pixel buffers and draws exactly what a fresh build draws', () => withStubDocument(() => {
    const selection = largeSelection();
    const first = animated(selectionBoundary(selection, vp1, size, 'committed'));
    expect(first.coverage.length).toBe(800 * 600);
    const secondBoundary = selectionBoundary(selection, vp2, size, 'committed');
    const second = animated(secondBoundary);

    expect(counts.canvases).toBe(1);
    expect(counts.imageData).toBe(1);
    expect(second.canvas).toBe(first.canvas);
    expect(second.coverage).toBe(first.coverage);
    expect(second.imageData).toBe(first.imageData);
    expect(counts.clears).toBe(1);

    // The donor is retired: nothing advances or repaints it any more.
    expect(first.complete).toBe(true);
    expect(first.edgeIndices.length).toBe(0);
    expect(advanceSelectionBoundary({ kind: 'animated-raster', state: first })).toBe(false);

    // A fresh build over a copied plane (no donor) is the reference output.
    const fresh = animated(selectionBoundary({ ...selection, data: selection.data.slice() }, vp2, size, 'committed'));
    expect(fresh.canvas).not.toBe(first.canvas);
    expect(second.complete).toBe(fresh.complete);
    expect(Array.from(second.coverage)).toEqual(Array.from(fresh.coverage));
    expect(Array.from(second.edgeIndices)).toEqual(Array.from(fresh.edgeIndices));
    expect(Array.from(second.edgePhase)).toEqual(Array.from(fresh.edgePhase));
    expect([second.dirtyMinX, second.dirtyMinY, second.dirtyMaxX, second.dirtyMaxY])
      .toEqual([fresh.dirtyMinX, fresh.dirtyMinY, fresh.dirtyMaxX, fresh.dirtyMaxY]);
    const context = { drawImage: () => {}, restore: () => {}, save: () => {}, imageSmoothingEnabled: true } as unknown as CanvasRenderingContext2D;
    drawMarchingAnts(context, secondBoundary, 3);
    drawMarchingAnts(context, { kind: 'animated-raster', state: fresh }, 3);
    expect(Buffer.from(second.imageData.data).equals(Buffer.from(fresh.imageData.data))).toBe(true);
  }));

  it('panning back rebuilds rather than returning the retired boundary', () => withStubDocument(() => {
    const selection = largeSelection();
    const firstBoundary = selectionBoundary(selection, vp1, size, 'committed');
    selectionBoundary(selection, vp2, size, 'committed');
    const back = selectionBoundary(selection, vp1, size, 'committed');
    expect(back).not.toBe(firstBoundary);
    const backState = animated(back);
    const fresh = animated(selectionBoundary({ ...selection, data: selection.data.slice() }, vp1, size, 'committed'));
    expect(Array.from(backState.edgeIndices)).toEqual(Array.from(fresh.edgeIndices));
    expect(counts.canvases).toBe(2);
  }));

  it('never shares buffers between the committed outline and a preview of the same plane', () => withStubDocument(() => {
    const selection = largeSelection();
    const committed = animated(selectionBoundary(selection, vp1, size, 'committed'));
    const preview = animated(selectionBoundary(selection, vp2, size, 'preview'));
    expect(preview.canvas).not.toBe(committed.canvas);
    expect(committed.complete).toBe(true);
    expect(committed.edgeIndices.length).toBeGreaterThan(0);
  }));
});

describe('RulerOverlay canvas strip rendering', () => {
  it('draws horizontal and vertical ticks onto two strip canvases without creating per-tick DOM nodes', () => {
    const fillRectCalls: Array<readonly [number, number, number, number]> = [];
    const fillTextCalls: Array<readonly [string, number, number]> = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          clearRect: vi.fn(),
          fillRect: (x: number, y: number, w: number, h: number) => {
            fillRectCalls.push([x, y, w, h]);
          },
          fillStyle: '',
          fillText: (text: string, x: number, y: number) => {
            fillTextCalls.push([text, x, y]);
          },
          font: '',
          restore: vi.fn(),
          rotate: vi.fn(),
          save: vi.fn(),
          setTransform: vi.fn(),
          textAlign: 'center',
          textBaseline: 'top',
          translate: vi.fn(),
        }) as unknown as CanvasRenderingContext2D,
    );

    const { container, rerender } = render(
      <RulerOverlay
        canvasHeight={900}
        canvasWidth={1440}
        dpr={2}
        horizontalTicks={[
          { label: '0', major: true, position: 40, value: 0 },
          { major: false, position: 90, value: 50 },
          { label: '100', major: true, position: 140, value: 100 },
        ]}
        verticalTicks={[
          { label: '0', major: true, position: 60, value: 0 },
          { major: false, position: 110, value: 50 },
        ]}
      />,
    );

    expect(container.querySelectorAll('canvas')).toHaveLength(2);
    expect(container.querySelectorAll('span')).toHaveLength(0);
    expect(fillRectCalls).toHaveLength(5);
    expect(fillTextCalls.map(([label]) => label)).toEqual(['0', '100', '0']);

    let mutations = 0;
    const observer = new MutationObserver((records) => {
      mutations += records.length;
    });
    observer.observe(container, { attributes: true, childList: true, subtree: true });

    rerender(
      <RulerOverlay
        canvasHeight={900}
        canvasWidth={1440}
        dpr={2}
        horizontalTicks={[
          { label: '0', major: true, position: 64, value: 0 },
          { major: false, position: 164, value: 50 },
          { label: '100', major: true, position: 264, value: 100 },
          { major: false, position: 364, value: 150 },
        ]}
        verticalTicks={[
          { label: '0', major: true, position: 84, value: 0 },
          { major: false, position: 184, value: 50 },
        ]}
      />,
    );
    observer.disconnect();

    expect(mutations).toBe(0);
    expect(container.querySelectorAll('span')).toHaveLength(0);
  });
});
