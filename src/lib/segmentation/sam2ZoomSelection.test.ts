import { describe, expect, it } from 'vitest';
import { PROMPT_OBJECT_CANDIDATES, PROMPT_OBJECT_MASK_SIZE } from './promptObjectModel';
import {
  clickIsBackdropLike, planeHalfWidth, resolveZoomMask, selectZoomThinPlane, zoomPlan, zoomProbePoints, type PromptZoomDecode, type PromptZoomWindow,
  pasteZoomPlanes, zoomCell, zoomCropFrame, zoomFrameRect, zoomLocalPoint, zoomPhotoEdgeBits, zoomSourceFrame, zoomWindowAround,
  PROMPT_ZOOM_SOURCE_EDGE, zoomProbeNeeded, zoomSourceUpgrade,
} from './sam2ZoomSelection';

const M = PROMPT_OBJECT_MASK_SIZE;
const PLANE = M * M;

describe('zoom windows', () => {
  it('are squares of a share of the long edge, shifted (never shrunk) to stay inside the frame', () => {
    const centred = zoomWindowAround({ x: 512, y: 341 }, 1024, 683, 1 / 3);
    expect((centred.x1 - centred.x0) * 1024).toBeCloseTo(1024 / 3, 6);
    expect((centred.y1 - centred.y0) * 683).toBeCloseTo(1024 / 3, 6);
    const corner = zoomWindowAround({ x: 17, y: 580 }, 1024, 683, 1 / 3);
    expect(corner.x0).toBe(0);
    expect(corner.y1).toBeCloseTo(1, 12);
    expect((corner.x1 - corner.x0) * 1024).toBeCloseTo(1024 / 3, 6);
    expect(zoomPhotoEdgeBits(corner)).toBe(2 | 4);
    expect(zoomPhotoEdgeBits(centred)).toBe(0);
  });

  it('round to whole source pixels and report the window those pixels cover, so prompts map exactly', () => {
    const rect = zoomFrameRect({ x0: 0.1003, y0: 0.2, x1: 0.4337, y1: 0.7}, 1024, 683);
    expect(rect).toMatchObject({ x: 103, y: 137, width: 341, height: 341 });
    expect(rect.window.x0 * 1024).toBe(103);
    // A point at a window pixel's centre lands on the same pixel of the crop, whatever the output size.
    const p = { x: ((103 + 10.5) / 1024) * 2048, y: ((137 + 20.5) / 683) * 1366 };
    const local = zoomLocalPoint(p, rect.window, 2048, 1366, rect.width, rect.height);
    expect(local.x).toBeCloseTo(10.5, 6);
    expect(local.y).toBeCloseTo(20.5, 6);
    expect(zoomCell({ x: 0, y: 0 }, rect.window, 1024, 683)).toBe(-1);
  });

  it('crop the source rectangle row by row and keep a source frame no larger than three encoder inputs', () => {
    const frame = { width: 4, height: 3, rgba: Uint8Array.from({ length: 48 }, (_, i) => i) };
    expect([...zoomCropFrame(frame, { x: 1, y: 1, width: 2, height: 2 })]).toEqual([20, 21, 22, 23, 24, 25, 26, 27, 36, 37, 38, 39, 40, 41, 42, 43]);
    expect(zoomSourceFrame(frame)).toBe(frame);
    const big = { width: PROMPT_ZOOM_SOURCE_EDGE * 2, height: 4, rgba: new Uint8Array(PROMPT_ZOOM_SOURCE_EDGE * 2 * 4 * 4).fill(200) };
    const small = zoomSourceFrame(big);
    expect([small.width, small.height]).toEqual([PROMPT_ZOOM_SOURCE_EDGE, 2]);
    expect(small.rgba.every((v) => v === 200)).toBe(true);
  });
});

describe('the larger photo for windows', () => {
  it('is taken only when it is larger and the same shape, and capped at the source edge', () => {
    const current = { width: 1024, height: 683, rgba: new Uint8Array(1024 * 683 * 4) };
    const native = { width: 1536, height: 1024, rgba: new Uint8Array(1536 * 1024 * 4) };
    expect(zoomSourceUpgrade(current, native)).toBe(native);
    expect(zoomSourceUpgrade(current, { width: 1536, height: 1536, rgba: new Uint8Array(1536 * 1536 * 4) })).toBeNull();
    expect(zoomSourceUpgrade(current, current)).toBeNull();
    expect(zoomSourceUpgrade(current, { ...native, rgba: new Uint8Array(16) })).toBeNull();
    const huge = zoomSourceUpgrade(current, { width: 6000, height: 4000, rgba: new Uint8Array(6000 * 4000 * 4) })!;
    expect([huge.width, huge.height]).toEqual([PROMPT_ZOOM_SOURCE_EDGE, 2048]);
  });
});

describe('pasting window logits into the frame', () => {
  it('maps each window cell to its own output pixels and leaves everything outside the window empty', () => {
    // A one-cell-wide vertical line in the middle of a window that covers the frame's left half at 2 output
    // pixels per cell: it pastes as a 2-pixel-wide line at the window's centre, nowhere else.
    const plane = new Float32Array(PLANE).fill(-4);
    for (let y = 0; y < M; y++) plane[y * M + 128] = 4;
    const out = pasteZoomPlanes([{ window: { x0: 0, y0: 0, x1: 0.5, y1: 1 }, plane }], 1024, 512);
    const row = Array.from(out.subarray(100 * 1024, 101 * 1024));
    const on = row.flatMap((v, x) => (v ? [x] : []));
    expect(on.length).toBeGreaterThanOrEqual(2);
    expect(on.length).toBeLessThanOrEqual(3);
    expect(Math.min(...on)).toBeGreaterThanOrEqual(255);
    expect(Math.max(...on)).toBeLessThanOrEqual(258);
    expect(row.slice(512).every((v) => v === 0)).toBe(true);
  });

  it('rejects a plane of the wrong size', () => {
    expect(() => pasteZoomPlanes([{ window: { x0: 0, y0: 0, x1: 1, y1: 1 }, plane: new Float32Array(PROMPT_OBJECT_CANDIDATES) }], 4, 4)).toThrow();
  });
});

// A 1024-square frame; the window is its lower-left quarter-square at 2 output pixels per cell. The click is on the
// "wall"; a vertical cord three cells wide runs 4 cells (8 px) to its right.
const W = 1024, H = 1024;
const WIN: PromptZoomWindow = { x0: 0, y0: 0.5, x1: 0.5, y1: 1 };
const CLICK = { x: 200.5, y: 700.5 };
const cellOf = (p: { x: number; y: number }) => [Math.floor(((p.x / W - WIN.x0) / 0.5) * M), Math.floor(((p.y / H - WIN.y0) / 0.5) * M)] as const;
function planeWhere(test: (x: number, y: number) => boolean): Float32Array {
  const plane = new Float32Array(PLANE).fill(-5);
  for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) if (test(x, y)) plane[y * M + x] = 5;
  return plane;
}
function zoomAt(point: { x: number; y: number }, planes: Float32Array[], iou = [0.95, 0.95, 0.95]): PromptZoomDecode {
  const logits = new Float32Array(PROMPT_OBJECT_CANDIDATES * PLANE).fill(-5);
  planes.forEach((plane, k) => logits.set(plane, k * PLANE));
  return { window: WIN, point, points: [point], logits, iou };
}
const [cx] = cellOf(CLICK);
const cord = planeWhere((x) => x >= cx + 4 && x <= cx + 6);
const onCord = (dy: number) => ({ x: CLICK.x + 10, y: CLICK.y + dy });

describe('a click that just missed a thin thing', () => {
  it('takes the cord three ring probes agree on, pasted at full output resolution', () => {
    const zooms = [-16, 0, 16].map((dy) => zoomAt(onCord(dy), [cord]));
    const decision = selectZoomThinPlane(CLICK, zooms, W, H);
    expect(decision).toMatchObject({ qualified: 3, votes: 3 });
    expect(decision.choice?.window).toEqual(WIN);
    const alpha = resolveZoomMask('click', [{ point: CLICK, points: [CLICK], logits: new Float32Array(3 * PLANE), iou: [0, 0, 0] }], zooms, W, H)!;
    const row = Array.from(alpha.subarray(700 * W, 701 * W)).flatMap((v, x) => (v ? [x] : []));
    expect(row).toEqual(Array.from({ length: 6 }, (_, i) => 2 * (cx + 4) + i));
  });

  it('keeps the full-frame answer with fewer votes, a wide region, a mask holding the click, a far cord or low confidence', () => {
    expect(selectZoomThinPlane(CLICK, [0, 16].map((dy) => zoomAt(onCord(dy), [cord])), W, H).choice).toBeNull();
    const wide = planeWhere((x) => x >= cx + 4 && x <= cx + 40);
    expect(selectZoomThinPlane(CLICK, [-16, 0, 16].map((dy) => zoomAt(onCord(dy), [wide])), W, H)).toMatchObject({ choice: null, qualified: 0 });
    const holds = planeWhere((x) => x >= cx && x <= cx + 6);
    expect(selectZoomThinPlane(CLICK, [-16, 0, 16].map((dy) => zoomAt(onCord(dy), [holds])), W, H).choice).toBeNull();
    const far = planeWhere((x) => x >= cx + 12 && x <= cx + 14);
    expect(selectZoomThinPlane(CLICK, [-16, 0, 16].map((dy) => zoomAt({ x: CLICK.x + 26, y: CLICK.y + dy }, [far])), W, H).choice).toBeNull();
    expect(selectZoomThinPlane(CLICK, [-16, 0, 16].map((dy) => zoomAt(onCord(dy), [cord], [0.8, 0.8, 0.8])), W, H).choice).toBeNull();
  });

  it('decodes only ring probes off the wall the click itself answers with in the window', () => {
    // The click's own window answer: c0 the wall left of the cord (confident), c2 the whole window (less confident).
    const wall = planeWhere((x) => x < cx + 4);
    const lead = zoomAt(CLICK, [wall, new Float32Array(PLANE).fill(-5), new Float32Array(PLANE).fill(5)], [0.95, 0.2, 0.5]);
    expect(zoomProbeNeeded(lead, onCord(0), W, H)).toBe(true);
    expect(zoomProbeNeeded(lead, { x: CLICK.x - 8, y: CLICK.y }, W, H)).toBe(false);
    // Nothing holds the click, or the probe is outside the window: decode it.
    expect(zoomProbeNeeded(zoomAt(CLICK, [cord]), { x: CLICK.x - 8, y: CLICK.y }, W, H)).toBe(true);
    expect(zoomProbeNeeded(lead, { x: 900, y: 100 }, W, H)).toBe(true);
    // The lead answer passed with the probes never qualifies (it holds the click), so the decision is the probes'.
    const zooms = [-16, 0, 16].map((dy) => zoomAt(onCord(dy), [cord]));
    expect(selectZoomThinPlane(CLICK, [lead, ...zooms], W, H)).toEqual(selectZoomThinPlane(CLICK, zooms, W, H));
  });

  it('measures half-width in cells', () => {
    expect(planeHalfWidth(new Uint8Array(PLANE).map((_, i) => ((i % M) >= 10 && (i % M) <= 14 ? 1 : 0)))).toBe(3);
  });
});

describe('the zoom plan', () => {
  const decode = (plane: Float32Array, point: { x: number; y: number }) => {
    const logits = new Float32Array(3 * PLANE).fill(-5);
    logits.set(plane, 0);
    return { point, points: [point], logits, iou: [0.9, 0.1, 0.1] };
  };
  it('re-encodes nothing for an object answer, and one window with 24 ring probes for a backdrop answer', () => {
    const click = { x: 512, y: 512 };
    const object = decode(planeWhere((x, y) => Math.hypot(x - 128, y - 128) < 30), click);
    expect(clickIsBackdropLike([object], W, H)).toBe(false);
    expect(zoomPlan('click', [object], W, H)).toEqual([]);
    const wall = decode(planeWhere((_x, y) => y < 200), { x: 512, y: 100 });
    expect(clickIsBackdropLike([wall], W, H)).toBe(true);
    const plan = zoomPlan('click', [wall], W, H);
    expect(plan).toHaveLength(1);
    expect(plan[0]!.prompts).toHaveLength(24);
    expect(plan[0]!.lead).toEqual([{ x: 512, y: 100 }]);
    expect(plan[0]!.prompts).toEqual(zoomProbePoints({ x: 512, y: 100 }, W, H).map((p) => [p]));
    expect(zoomPlan('stroke', [wall], W, H)).toEqual([]);
  });
});
