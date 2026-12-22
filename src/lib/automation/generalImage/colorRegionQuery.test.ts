import { describe, expect, it } from 'vitest';
import { cpuBudgetMs, measureCpuMs } from '@/test/cpuBudget';
import { colorRegionQuery } from './colorRegionQuery';

const W = 60, H = 40;
function canvas(bg: [number, number, number]) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) data.set([...bg, 255], i * 4);
  return { data, width: W, height: H };
}
function fill(img: ReturnType<typeof canvas>, x: number, y: number, w: number, h: number, c: [number, number, number]) {
  for (let j = y; j < y + h; j += 1) for (let i = x; i < x + w; i += 1) img.data.set([...c, 255], (j * W + i) * 4);
}
const RED: [number, number, number] = [200, 30, 30];

describe('colorRegionQuery', () => {
  const img = canvas([230, 230, 230]);
  fill(img, 5, 5, 10, 10, RED);
  fill(img, 40, 20, 8, 8, [205, 32, 28]);
  fill(img, 0, 35, 60, 1, RED); // 1px line

  it('selects both blobs and suppresses the thin line', () => {
    const r = colorRegionQuery({ image: img, rgb: RED, toleranceDe: 6 });
    expect(r.components.filter((c) => c.selected)).toHaveLength(2);
    expect(r.selectedPixels).toBe(100 + 64);
    expect(r.matte[35 * W + 30]).toBe(0);
    expect(r.candidatePixels).toBe(100 + 64 + 60);
  });
  it('keeps the line when thinning is off', () => {
    const r = colorRegionQuery({ image: img, rgb: RED, toleranceDe: 6, minThicknessPx: 1 });
    expect(r.matte[35 * W + 30]).toBe(255);
  });
  it('restricts to within', () => {
    const within = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < 30; x += 1) within[y * W + x] = 1;
    const r = colorRegionQuery({ image: img, rgb: RED, toleranceDe: 6, within });
    expect(r.selectedPixels).toBe(100);
    expect(r.matte[22 * W + 44]).toBe(0);
  });
  it('picks the component nearest to near', () => {
    const r = colorRegionQuery({ image: img, rgb: RED, toleranceDe: 6, near: { x: 45, y: 22 } });
    expect(r.selectedPixels).toBe(64);
    expect(r.components.find((c) => c.selected)!.distanceToNear).toBe(0);
  });
  it('derives the reference from sampleBox and respects tolerance', () => {
    const r = colorRegionQuery({ image: img, sampleBox: { x: 6, y: 6, width: 4, height: 4 }, toleranceDe: 0.5 });
    expect(r.selectedPixels).toBe(100);
  });
  it('is deterministic and drops small components', () => {
    const a = colorRegionQuery({ image: img, rgb: RED, toleranceDe: 6, minPixels: 80 });
    const b = colorRegionQuery({ image: img, rgb: RED, toleranceDe: 6, minPixels: 80 });
    expect(a.selectedPixels).toBe(100);
    expect(Buffer.from(a.matte).equals(Buffer.from(b.matte))).toBe(true);
  });
  it('does not select a same-colour neighbour outside within, touching the mark', () => {
    const t = canvas([230, 230, 230]);
    fill(t, 10, 10, 20, 10, RED);
    const within = new Uint8Array(W * H);
    for (let y = 10; y < 20; y += 1) for (let x = 10; x < 20; x += 1) within[y * W + x] = 1;
    const r = colorRegionQuery({ image: t, rgb: RED, toleranceDe: 4, within });
    expect(r.selectedPixels).toBe(100);
    expect(r.matte[15 * W + 25]).toBe(0);
  });
  it('runs fast on a large image', () => {
    const big = { data: new Uint8ClampedArray(4000 * 3000 * 4).fill(200), width: 4000, height: 3000 };
    // This thread's CPU time, not wall time: a busy machine's scheduling delay is not the query's speed.
    const { cpuMs } = measureCpuMs(() => colorRegionQuery({ image: big, rgb: [200, 200, 200], toleranceDe: 3 }));
    expect(cpuMs).toBeLessThan(cpuBudgetMs(4000, 1));
  });
});

describe('colorRegionQuery memory', () => {
  // A dense 2^24 colour table cost 16 MiB per call, even on a 64x64 box: count the typed-array bytes one call allocates.
  it('allocates in proportion to the box on a 64x64 box, never a 16 MiB colour table', () => {
    const size = 64;
    const data = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < size * size; i += 1) data.set([(i * 7) & 255, (i * 13) & 255, (i * 29) & 255, 255], i * 4);
    for (let y = 24; y < 44; y += 1) for (let x = 24; x < 44; x += 1) data.set([...RED, 255], (y * size + x) * 4);
    const allocations: number[] = [];
    const Original = globalThis.Uint8Array;
    globalThis.Uint8Array = new Proxy(Original, {
      construct(target, args, newTarget) {
        const array = Reflect.construct(target, args, newTarget) as Uint8Array;
        allocations.push(array.byteLength);
        return array;
      },
    });
    let result: ReturnType<typeof colorRegionQuery>;
    try {
      result = colorRegionQuery({ image: { data, width: size, height: size }, sampleBox: { x: 30, y: 30, width: 3, height: 3 }, toleranceDe: 10, near: { x: 31, y: 31 } });
    } finally {
      globalThis.Uint8Array = Original;
    }
    console.info(`[colorRegionQuery alloc] calls=${allocations.length} largest=${Math.max(...allocations)} total=${allocations.reduce((a, b) => a + b, 0)}`);
    expect(result.selectedPixels).toBeGreaterThan(0);
    expect(allocations.length).toBeGreaterThan(0);
    expect(Math.max(...allocations)).toBeLessThanOrEqual(size * size);
  });
});
