import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { attachSelectionBlockSummary, buildSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { extractScreenCoverageBoundaryEdges, selectionBoundary } from './selectionOutline';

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
