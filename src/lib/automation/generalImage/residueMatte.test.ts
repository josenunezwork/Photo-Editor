import { describe, expect, it } from 'vitest';
import { measureRecolorResidueMatte, RESIDUE_MIN_COMPONENT_PIXELS } from './residueMatte';

const W = 64, H = 48;
const SILVER = [168, 170, 174] as const;
const BRONZE = [128, 98, 62] as const;
const WHITE = [246, 246, 244] as const;
const CHROME = [172, 174, 178] as const;

function raster(fill: readonly [number, number, number]) {
  const data = new Uint8Array(W * H * 4);
  for (let p = 0; p < W * H; p++) data.set([...fill, 255], p * 4);
  return { width: W, height: H, data };
}
function paint(r: ReturnType<typeof raster>, x0: number, y0: number, w: number, h: number, c: readonly number[]) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) r.data.set([c[0]!, c[1]!, c[2]!, 255], (y * W + x) * 4);
}
function rect(x0: number, y0: number, w: number, h: number) {
  const m = new Uint8Array(W * H);
  for (let y = y0; y < y0 + h; y++) m.fill(255, y * W + x0, y * W + x0 + w);
  return m;
}
const count = (alpha: Uint8Array, mask: Uint8Array) => alpha.reduce((n, v, i) => n + (v && mask[i] ? 1 : 0), 0);

/** Silver door recoloured bronze, with a 4x4 silver star left at a junction and a 2x2 speck elsewhere. */
function scene() {
  const source = raster(SILVER);
  const draft = raster(BRONZE);
  paint(draft, 20, 20, 4, 4, SILVER); // residue island, 16 px
  paint(draft, 40, 10, 2, 2, SILVER); // anti-aliasing speck, 4 px
  return { source, draft };
}

describe('measureRecolorResidueMatte', () => {
  it('finds the leftover surface island, drops specks below the minimum and dilates by 1 px', () => {
    const { source, draft } = scene();
    const matte = measureRecolorResidueMatte({ source, draft, box: { x: 0, y: 0, width: W, height: H }, part: null, exclude: null });
    expect(matte).not.toBeNull();
    expect(matte!.components).toBe(1);
    expect(matte!.surface).toEqual(SILVER);
    expect(matte!.pixels).toBe(6 * 6);
    expect(count(matte!.alpha, rect(19, 19, 6, 6))).toBe(36);
    expect(count(matte!.alpha, rect(39, 9, 4, 4))).toBe(0);
    expect(RESIDUE_MIN_COMPONENT_PIXELS).toBe(9);
  });

  it('never writes a white label or a chrome lock inside the box, even touching the residue', () => {
    const { source, draft } = scene();
    // White label: never the surface colour, left white by the recolour.
    paint(source, 30, 30, 8, 5, WHITE); paint(draft, 30, 30, 8, 5, WHITE);
    // Chrome lock: within dE00 8 of silver paint and touching the residue; only the protect/hardware mask keeps it out.
    paint(source, 24, 20, 3, 4, CHROME); paint(draft, 24, 20, 3, 4, CHROME);
    const lock = rect(24, 20, 3, 4);
    const label = rect(30, 30, 8, 5);
    const unprotected = measureRecolorResidueMatte({ source, draft, box: { x: 0, y: 0, width: W, height: H }, part: null, exclude: null });
    expect(count(unprotected!.alpha, lock)).toBeGreaterThan(0); // the neighbour is adversarial: colour alone cannot tell
    expect(count(unprotected!.alpha, label)).toBe(0);
    const exclude = new Uint8Array(W * H);
    lock.forEach((v, i) => { if (v) exclude[i] = 255; });
    label.forEach((v, i) => { if (v) exclude[i] = 255; });
    const matte = measureRecolorResidueMatte({ source, draft, box: { x: 0, y: 0, width: W, height: H }, part: null, exclude });
    expect(matte).not.toBeNull();
    expect(count(matte!.alpha, lock)).toBe(0);
    expect(count(matte!.alpha, label)).toBe(0);
    expect(count(matte!.alpha, rect(20, 20, 4, 4))).toBe(16);
  });

  it('stays inside the box and the part', () => {
    const { source, draft } = scene();
    const box = { x: 0, y: 0, width: 22, height: H };
    const matte = measureRecolorResidueMatte({ source, draft, box, part: null, exclude: null });
    // Only the 2 residue columns inside the box remain (2x4 = 8 px < 9): no component.
    expect(matte).toBeNull();
    const part = rect(0, 0, W, 22);
    const clipped = measureRecolorResidueMatte({ source, draft, box: { x: 0, y: 0, width: W, height: H }, part, exclude: null });
    expect(clipped).toBeNull(); // 4x2 = 8 px inside the part
  });

  it('returns null when nothing was recoloured or the residue is absent', () => {
    const source = raster(SILVER);
    expect(measureRecolorResidueMatte({ source, draft: raster(SILVER), box: { x: 0, y: 0, width: W, height: H }, part: null, exclude: null })).toBeNull();
    expect(measureRecolorResidueMatte({ source, draft: raster(BRONZE), box: { x: 0, y: 0, width: W, height: H }, part: null, exclude: null })).toBeNull();
  });
});
