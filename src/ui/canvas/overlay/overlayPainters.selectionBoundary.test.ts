import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { attachSelectionBlockSummary, buildSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { advanceSelectionBoundary, buildBlockAcceleratedScreenCoverage, extractScreenCoverageBoundaryEdges, selectionBoundary } from './selectionOutline';

const viewport = { zoom: 1, panX: 0, panY: 0 };
const size = { width: 1440, height: 900 };

function selection() {
  vi.stubGlobal('Path2D', class { moveTo = vi.fn(); lineTo = vi.fn(); });
  return createSelectionFromNormalizedMask(2, 2, Float32Array.of(0, 1, 0, 1));
}

afterEach(() => vi.unstubAllGlobals());

describe('selection boundary reuse', () => {
  it('reuses edges across independent History selection identities over the same immutable plane', () => {
    const first = selection();
    const boundary = selectionBoundary(first, viewport, size, 'committed');
    expect(selectionBoundary({ ...first, id: 'another-acceptance' }, viewport, size, 'committed')).toBe(boundary);
    expect(selectionBoundary({ ...first, data: first.data.slice() }, viewport, size, 'committed')).not.toBe(boundary);
  });
  it('keeps the exact contour geometry as merged continuous polylines while skipping uniform interiors', () => {
    const first = selection();
    const boundary = selectionBoundary(first, viewport, size, 'committed');
    if (boundary.kind !== 'path') throw new Error('Expected the small contour to be a path.');
    const path = boundary.path as unknown as { moveTo: ReturnType<typeof vi.fn>; lineTo: ReturnType<typeof vi.fn> };
    expect(path.moveTo.mock.calls).toEqual([[1, 0]]);
    expect(path.lineTo.mock.calls).toEqual([[2, 0], [2, 2], [1, 2], [1, 0]]);
  });
  it('aligns raster dash phases to local edge tangents so zoom shifts do not invert horizontal or vertical edges', () => {
    const width = 32;
    const height = 32;
    const coverageA = new Uint8Array(width * height);
    const coverageB = new Uint8Array(width * height);
    for (let y = 6; y <= 16; y += 1) {
      for (let x = 8; x <= 24; x += 1) {
        coverageA[y * width + x] = 1;
        coverageB[(y + 4) * width + x] = 1;
      }
    }
    const edgesA = extractScreenCoverageBoundaryEdges(coverageA, width, height, 0, width - 1, 0, height - 1);
    const edgesB = extractScreenCoverageBoundaryEdges(coverageB, width, height, 0, width - 1, 0, height - 1);

    const topRowPhasesA: number[] = [];
    const topRowPhasesB: number[] = [];
    for (let i = 0; i < edgesA.edgeIndices.length; i += 1) {
      const idx = edgesA.edgeIndices[i]!;
      const x = idx % width;
      const y = Math.floor(idx / width);
      if (y === 6 && x > 8 && x < 24) {
        topRowPhasesA.push(edgesA.edgePhase[i]!);
      }
    }
    for (let i = 0; i < edgesB.edgeIndices.length; i += 1) {
      const idx = edgesB.edgeIndices[i]!;
      const x = idx % width;
      const y = Math.floor(idx / width);
      if (y === 10 && x > 8 && x < 24) {
        topRowPhasesB.push(edgesB.edgePhase[i]!);
      }
    }
    expect(topRowPhasesA.length).toBe(15);
    expect(topRowPhasesB).toEqual(topRowPhasesA);
  });
  it('keeps bottom contour edges visible when a large zoomed-out boundary refines across slices', () => {
    const originalDocument = globalThis.document;
    globalThis.document = {
      createElement(tag: string) {
        if (tag !== 'canvas') throw new Error('Unexpected tag: ' + tag);
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            createImageData: (w: number, h: number) => ({
              width: w,
              height: h,
              data: new Uint8ClampedArray(w * h * 4),
            }),
            putImageData: vi.fn(),
          }),
        };
      },
    } as unknown as Document;

    try {
      const width = 1000;
      const height = 800;
      const mask = new Float32Array(width * height);
      for (let y = 40; y < 760; y += 1) {
        mask.fill(1, y * width + 60, y * width + 940);
      }
      const large = createSelectionFromNormalizedMask(width, height, mask, 0, { x: 60, y: 40, w: 880, h: 720 });
      attachSelectionBlockSummary(large, buildSelectionBlockSummary(width, height, mask, large.bounds));

      const perfSpy = vi.spyOn(performance, 'now');
      let tick = 0;
      perfSpy.mockImplementation(() => {
        tick += 5;
        return tick;
      });

      const boundary = selectionBoundary(large, { zoom: 0.25, panX: 0, panY: 0 }, { width: 260, height: 210, dpr: 2 }, 'committed');
      expect(boundary.kind).toBe('animated-raster');
      if (boundary.kind === 'animated-raster') {
        expect(boundary.state.width).toBe(520);
        expect(boundary.state.height).toBe(420);
        expect(boundary.state.complete).toBe(false);
        // Bottom selection edge at docY=760 -> screenY=190 -> rasterY=380 remains present even before slice 2.
        expect(boundary.state.dirtyMaxY).toBeGreaterThanOrEqual(378);
      }
      perfSpy.mockRestore();
    } finally {
      globalThis.document = originalDocument;
    }
  });
  it('refines a zoomed-out outline slice by slice with coverage and edges identical to a full re-extraction', () => {
    const originalDocument = globalThis.document;
    globalThis.document = {
      createElement() {
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
            putImageData: vi.fn(),
          }),
        };
      },
    } as unknown as Document;
    try {
      const width = 1000;
      const height = 800;
      const mask = new Float32Array(width * height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const dx = x - 500;
          const dy = y - 400;
          if (dx * dx + dy * dy < 380 * 380 && (dx * 7 + dy * 3) % 29 !== 0) mask[y * width + x] = 1;
        }
      }
      const sel = createSelectionFromNormalizedMask(width, height, mask, 0, { x: 120, y: 20, w: 760, h: 760 });
      attachSelectionBlockSummary(sel, buildSelectionBlockSummary(width, height, mask, sel.bounds));
      let tick = 0;
      const now = () => (tick += 3);
      const perfSpy = vi.spyOn(performance, 'now').mockImplementation(now);
      const boundary = selectionBoundary(sel, { zoom: 0.37, panX: 11.3, panY: 5.7 }, { width: 260, height: 210, dpr: 2 }, 'committed');
      if (boundary.kind !== 'animated-raster') throw new Error('Expected an animated raster.');
      const state = boundary.state;
      let slices = 0;
      let maxSliceReads = 0;
      const realCoverage = state.coverage;
      let reads = 0;
      (state as { coverage: Uint8Array }).coverage = new Proxy(realCoverage, {
        get(target, prop) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) reads += 1;
          const value = Reflect.get(target, prop, target) as unknown;
          return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      });
      while (!state.complete && slices < 400) {
        reads = 0;
        advanceSelectionBoundary(boundary, 4, now);
        maxSliceReads = Math.max(maxSliceReads, reads);
        slices += 1;
        const full = extractScreenCoverageBoundaryEdges(
          realCoverage, state.width, state.height, state.screenMinX, state.screenMaxX, state.screenMinY, state.screenMaxY,
          state.borderHalos,
        );
        expect(Array.from(state.edgeIndices)).toEqual(Array.from(full.edgeIndices));
        expect(Array.from(state.edgePhase)).toEqual(Array.from(full.edgePhase));
        if (full.dirtyMaxX >= full.dirtyMinX) {
          expect(state.dirtyMinX).toBeLessThanOrEqual(full.dirtyMinX);
          expect(state.dirtyMaxX).toBeGreaterThanOrEqual(full.dirtyMaxX);
          expect(state.dirtyMinY).toBeLessThanOrEqual(full.dirtyMinY);
          expect(state.dirtyMaxY).toBeGreaterThanOrEqual(full.dirtyMaxY);
        }
      }
      expect(state.complete).toBe(true);
      expect(slices).toBeGreaterThan(3);
      // Guard: a slice reads coverage only for its changed band plus halo, not the whole raster.
      const rasterPixels = state.width * (state.screenMaxY - state.screenMinY + 1);
      expect(maxSliceReads).toBeLessThan(rasterPixels * 0.6);

      // Reference: the original per-pixel mapping over the whole raster.
      const reference = new Uint8Array(state.width * state.height);
      const scaleX = state.rasterScaleX;
      const scaleY = state.rasterScaleY;
      for (let y = state.screenMinY; y <= state.screenMaxY; y += 1) {
        const minY = Math.max(0, Math.floor((y / scaleY - state.panY) / state.zoomY));
        const maxY = Math.min(height - 1, Math.ceil(((y + 1) / scaleY - state.panY) / state.zoomY) - 1);
        for (let x = state.screenMinX; x <= state.screenMaxX; x += 1) {
          const minX = Math.max(0, Math.floor((x / scaleX - state.panX) / state.zoomX));
          const maxX = Math.min(width - 1, Math.ceil(((x + 1) / scaleX - state.panX) / state.zoomX) - 1);
          let on = 0;
          for (let sy = minY; sy <= maxY && !on; sy += 1) {
            for (let sx = minX; sx <= maxX; sx += 1) {
              if (mask[sy * width + sx]! >= 0.5) { on = 1; break; }
            }
          }
          reference[y * state.width + x] = on;
        }
      }
      expect(Array.from(realCoverage)).toEqual(Array.from(reference));

      const direct = new Uint8Array(state.width * state.height);
      buildBlockAcceleratedScreenCoverage({
        coverage: direct, width: state.width, screenMinX: state.screenMinX, screenMaxX: state.screenMaxX,
        rowStart: state.screenMinY, rowEnd: state.screenMaxY, rasterScale: state.rasterScale,
        rasterScaleX: scaleX, rasterScaleY: scaleY, panX: state.panX, panY: state.panY,
        zoomX: state.zoomX, zoomY: state.zoomY, sourceWidth: width, sourceHeight: height,
        sourceData: mask, summary: null,
      });
      expect(Array.from(direct)).toEqual(Array.from(reference));
      perfSpy.mockRestore();
    } finally {
      globalThis.document = originalDocument;
    }
  });
  it('invalidates on every geometry and presentation dependency', () => {
    const first = selection();
    const boundary = selectionBoundary(first, viewport, size, 'committed');
    expect(selectionBoundary(first, { ...viewport, zoom: 2 }, size, 'committed')).not.toBe(boundary);
    expect(selectionBoundary(first, { ...viewport, panX: 1 }, size, 'committed')).not.toBe(boundary);
    expect(selectionBoundary(first, viewport, { ...size, height: 720 }, 'committed')).not.toBe(boundary);
    expect(selectionBoundary(first, viewport, size, 'preview')).not.toBe(boundary);
    expect(selectionBoundary({ ...first, bounds: null }, viewport, size, 'committed')).not.toBe(boundary);
  });
  it('evicts an old view after four newer views instead of retaining unbounded raster boundaries', () => {
    const first = selection();
    const boundary = selectionBoundary(first, viewport, size, 'committed');
    for (let panY = 1; panY <= 4; panY++) selectionBoundary(first, { ...viewport, panY }, size, 'committed');
    expect(selectionBoundary(first, viewport, size, 'committed')).not.toBe(boundary);
  });
});

describe('zoomed-out ants stop at real selection edges, not the viewport frame', () => {
  const stubCanvas = (puts: ImageData[]) => ({
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext: () => ({
          createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
          putImageData: (image: ImageData) => { puts.push(image); },
        }),
      };
    },
  } as unknown as Document);
  const withCanvas = <T,>(run: (puts: ImageData[]) => T): T => {
    const originalDocument = globalThis.document;
    const puts: ImageData[] = [];
    globalThis.document = stubCanvas(puts);
    // The outline is scanned in time slices, and these cases read it after one slice. With the clock held still one
    // slice is the whole outline; on a slow machine a real one ends early and the outline is not complete yet.
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      return run(puts);
    } finally {
      clock.mockRestore();
      globalThis.document = originalDocument;
    }
  };
  const fullySelected = (side: number) => {
    const mask = new Float32Array(side * side).fill(1);
    const sel = createSelectionFromNormalizedMask(side, side, mask, 0, { x: 0, y: 0, w: side, h: side });
    attachSelectionBlockSummary(sel, buildSelectionBlockSummary(side, side, mask, sel.bounds));
    return sel;
  };
  const columnsAndRows = (indices: Uint32Array, width: number) => Array.from(indices, (index) => ({ x: index % width, y: Math.floor(index / width) }));

  // The first draw stops after a few milliseconds and later frames finish it, so the clock is set here: with a real
  // one, whether the outline is finished at once depends on how busy the machine is.
  it.each([['at once', 0], ['over several frames', 3]])('draws no ants when a large selection runs past every viewport edge, drawn %s', (_, msPerReading) => withCanvas(() => {
    let time = 0;
    const now = () => (time += msPerReading);
    const clock = vi.spyOn(performance, 'now').mockImplementation(now);
    onTestFinished(() => clock.mockRestore());
    const boundary = selectionBoundary(fullySelected(1000), { zoom: 0.5, panX: -100, panY: -100 }, { width: 300, height: 300, dpr: 1 }, 'committed');
    if (boundary.kind !== 'animated-raster') throw new Error('Expected an animated raster.');
    expect(boundary.state.complete).toBe(msPerReading === 0);
    expect(boundary.state.edgeIndices.length).toBe(0);
    for (let frame = 0; frame < 400 && !boundary.state.complete; frame += 1) {
      advanceSelectionBoundary(boundary, 4, now);
      expect(boundary.state.edgeIndices.length).toBe(0);
    }
    expect(boundary.state.complete).toBe(true);
  }));

  it('keeps ants on the document edge that is on screen and drops them on the edge that is not', () => withCanvas(() => {
    const boundary = selectionBoundary(fullySelected(1000), { zoom: 0.5, panX: 0, panY: -100 }, { width: 300, height: 300, dpr: 1 }, 'committed');
    if (boundary.kind !== 'animated-raster') throw new Error('Expected an animated raster.');
    const cells = columnsAndRows(boundary.state.edgeIndices, boundary.state.width);
    expect(cells.length).toBe(300);
    expect(cells.every((cell) => cell.x === 0)).toBe(true);
  }));

  it('applies the same rule on the raster fallback for intricate selections', () => withCanvas((puts) => {
    const side = 700;
    const mask = new Float32Array(side * side);
    for (let y = 0; y < side; y += 1) for (let x = (y & 1); x < side; x += 2) mask[y * side + x] = 1;
    const sel = createSelectionFromNormalizedMask(side, side, mask, 0, { x: 0, y: 0, w: side, h: side });
    const boundary = selectionBoundary(sel, { zoom: 0.5, panX: -50, panY: -50 }, { width: 200, height: 200, dpr: 1 }, 'committed');
    expect(boundary.kind).toBe('raster');
    const image = puts.at(-1)!;
    let painted = 0;
    for (let i = 3; i < image.data.length; i += 4) if (image.data[i]) painted += 1;
    expect(painted).toBe(0);
  }));
});
