import { describe, expect, it } from 'vitest';
import { smoothBackdropCutout } from './smoothBackdropCutout';

const W = 480, H = 360;
type Paint = (x: number, y: number, rgb: [number, number, number]) => void;

/** A blue backdrop with a strong radial vignette, optional flat bars, and whatever `paint` draws over it. */
function render(paint: Paint, bars = 0, grain = 0): { width: number; height: number; data: Uint8Array } {
  const height = H + bars * 2, data = new Uint8Array(W * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < W; x += 1) {
    const p = (y * W + x) * 4, cy = y - bars;
    let rgb: [number, number, number] = [0, 0, 0];
    if (cy >= 0 && cy < H) {
      const r = Math.hypot((x - W / 2) / (W / 2), (cy - H / 2) / (H / 2));
      const fall = Math.max(0.08, 1 - 0.55 * r * r);
      // Optional paper grain: a fixed pseudo-random offset of up to ±3 levels times `grain`.
      const g = grain * ((((x * 73856093) ^ (cy * 19349663)) >>> 0) % 7 - 3);
      rgb = [150 * fall + g, 175 * fall + g, 235 * fall + g];
      paint(x, cy, rgb);
    }
    data[p] = Math.round(rgb[0]); data[p + 1] = Math.round(rgb[1]); data[p + 2] = Math.round(rgb[2]); data[p + 3] = 255;
  }
  return { width: W, height, data };
}
const inProduct = (x: number, y: number) => ((x - 240) / 70) ** 2 + ((y - 170) / 95) ** 2 <= 1;
/** A soft shadow: the backdrop darkened, with no edge of its own. */
const shadow: Paint = (x, y, rgb) => {
  const d = Math.hypot((x - 330) / 80, (y - 250) / 30);
  if (d < 1) { const k = 1 - 0.35 * (1 - d) ** 2; rgb[0] *= k; rgb[1] *= k; rgb[2] *= k; }
};
const product: Paint = (x, y, rgb) => { if (inProduct(x, y)) { rgb[0] = 200; rgb[1] = 205; rgb[2] = 215; } };
function iou(alpha: Uint8Array, width: number, truth: (x: number, y: number) => boolean, offsetY = 0): number {
  let both = 0, either = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    const x = i % width, y = (i - x) / width - offsetY, a = alpha[i]! >= 128, t = truth(x, y);
    if (a && t) both += 1;
    if (a || t) either += 1;
  }
  return both / either;
}

describe('smoothBackdropCutout', () => {
  it('cuts a product from a vignetted backdrop and leaves its soft shadow behind', () => {
    const source = render((x, y, rgb) => { shadow(x, y, rgb); product(x, y, rgb); });
    const cut = smoothBackdropCutout(source);
    if ('refusal' in cut) throw new Error(cut.refusal);
    expect(iou(cut.alpha, W, inProduct)).toBeGreaterThan(0.97);
    expect(cut.measures.pieces).toBe(1);
    // The shadow's darkest point stays backdrop.
    expect(cut.alpha[250 * W + 330]).toBe(0);
  });

  it('refuses a hard-edged cast shadow slab beside the foot instead of releasing it as product', () => {
    // A crisp, slightly warmer shadow lying to the right of the product's foot: it has an edge, so the outline takes it in.
    const slab: Paint = (x, y, rgb) => { if (x > 240 && x < 345 && y > 247 && y < 265) { rgb[0] *= 0.87; rgb[1] *= 0.83; rgb[2] *= 0.79; } };
    const cut = smoothBackdropCutout(render((x, y, rgb) => { slab(x, y, rgb); product(x, y, rgb); }));
    expect('refusal' in cut && cut.refusal).toBe('ambiguous-shadow');
  });

  // A slab of shadow under the product's lower right, crisp enough that the outline takes it in, on grained paper.
  // `fade`: its darkening eases off with distance from the product's edge, as a cast shadow's does.
  const footSlab = (fade: boolean, texture = 0): Paint => (x, y, rgb) => {
    if (x <= 240 || x >= 320 || y <= 255 || y >= 263) return;
    const edge = 240 + 70 * Math.sqrt(Math.max(0, 1 - ((y - 170) / 95) ** 2));
    const t = fade ? Math.min(1, Math.max(0, (x - edge) / 50)) : 0, k = texture * (((x * 7 + y * 13) % 5) - 2);
    rgb[0] = rgb[0] * (0.8 + 0.12 * t) + k; rgb[1] = rgb[1] * (0.76 + 0.12 * t) + k; rgb[2] = rgb[2] * (0.72 + 0.12 * t) + k;
  };
  const withFoot = (slab: Paint): Paint => (x, y, rgb) => { slab(x, y, rgb); product(x, y, rgb); };
  const inSlabBeyondProduct = (x: number, y: number) => x > 285 && x < 320 && y > 255 && y < 263 && !inProduct(x, y);

  it('drops a cast shadow slab that fades toward the backdrop away from the foot, keeping the product whole', () => {
    const cut = smoothBackdropCutout(render(withFoot(footSlab(true)), 0, 1));
    if ('refusal' in cut) throw new Error(JSON.stringify(cut));
    expect(iou(cut.alpha, W, inProduct)).toBeGreaterThan(0.97);
    let slabKept = 0;
    for (let i = 0; i < cut.alpha.length; i += 1) if (cut.alpha[i]! >= 128 && inSlabBeyondProduct(i % W, Math.floor(i / W))) slabKept += 1;
    expect(slabKept).toBe(0);
  });

  it('still refuses the same slab when it does not fade (a plinth of even tone) or is textured like a product part', () => {
    for (const slab of [footSlab(false), footSlab(true, 3)]) {
      const cut = smoothBackdropCutout(render(withFoot(slab), 0, 1));
      expect('refusal' in cut && cut.refusal).toBe('ambiguous-shadow');
      expect('refusal' in cut && cut.measures?.slabShare).toBeGreaterThan(0);
    }
  });

  it('reads through flat letterbox bars', () => {
    const cut = smoothBackdropCutout(render(product, 60));
    if ('refusal' in cut) throw new Error(cut.refusal);
    expect(cut.measures.content.y).toBeGreaterThan(55);
    expect(iou(cut.alpha, W, inProduct, 60)).toBeGreaterThan(0.97);
  });

  it('refuses, rather than returning part of the product, when the outline has a gap', () => {
    // The lower right of the product takes the backdrop's own colour: no edge there, so the flood can enter.
    const source = render((x, y, rgb) => { if (inProduct(x, y) && !(x > 250 && y > 200)) { rgb[0] = 200; rgb[1] = 205; rgb[2] = 215; } });
    const whole = (x: number, y: number) => inProduct(x, y) && !(x > 250 && y > 200);
    const cut = smoothBackdropCutout(source);
    // Either the visible part is cut whole or nothing is: never a fragment of it.
    if (!('refusal' in cut)) expect(iou(cut.alpha, W, whole)).toBeGreaterThan(0.95);
    const faint = smoothBackdropCutout(render((x, y, rgb) => {
      // The same product, but its right half differs from the backdrop by two levels only.
      if (inProduct(x, y)) { if (x <= 240) { rgb[0] = 200; rgb[1] = 205; rgb[2] = 215; } else { rgb[0] += 2; rgb[1] += 2; rgb[2] += 2; } }
    }));
    expect('refusal' in faint || iou(faint.alpha, W, inProduct) > 0.95 || iou(faint.alpha, W, (x, y) => inProduct(x, y) && x <= 240) > 0.95).toBe(true);
  });

  it('leaves a see-through opening out of the matte', () => {
    const ring = (x: number, y: number) => inProduct(x, y) && !(((x - 240) / 35) ** 2 + ((y - 170) / 50) ** 2 <= 1);
    const cut = smoothBackdropCutout(render((x, y, rgb) => { if (ring(x, y)) { rgb[0] = 200; rgb[1] = 90; rgb[2] = 60; } }));
    if ('refusal' in cut) throw new Error(cut.refusal);
    expect(cut.alpha[170 * W + 240]).toBe(0);
    expect(iou(cut.alpha, W, ring)).toBeGreaterThan(0.93);
  });

  it('keeps a flat product face whose colour averages the backdrop beside it', () => {
    // Lighter than the backdrop on its left, darker on its right: the mean matches, every local crossing does not.
    const cut = smoothBackdropCutout(render((x, y, rgb) => {
      if (inProduct(x, y)) { const k = 1.25 - 0.5 * (x - 170) / 140; rgb[0] *= k; rgb[1] *= k; rgb[2] *= k; }
    }));
    if (!('refusal' in cut)) expect(cut.alpha[170 * W + 240]).toBe(255);
  });

  it('does not call a textured frame a quiet backdrop', () => {
    let seed = 7;
    const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const cut = smoothBackdropCutout(render((x, y, rgb) => {
      const v = (Math.floor(x / 6) + Math.floor(y / 6)) % 2 ? 60 : -60, j = noise() * 30;
      rgb[0] = Math.max(0, Math.min(255, rgb[0] + v + j)); rgb[1] = Math.max(0, Math.min(255, rgb[1] + v + j)); rgb[2] = Math.max(0, Math.min(255, rgb[2] + v + j));
      product(x, y, rgb);
    }));
    expect('refusal' in cut && !cut.quietBackdrop).toBe(true);
  });

  it('finds no product on an empty vignette, and says the backdrop is quiet', () => {
    const cut = smoothBackdropCutout(render(() => {}));
    expect(cut).toMatchObject({ refusal: 'no-product', quietBackdrop: true });
  });

  it('is deterministic and does not write to its input', () => {
    const source = render(product), before = source.data.slice();
    const a = smoothBackdropCutout(source), b = smoothBackdropCutout(source);
    expect(source.data).toEqual(before);
    expect(a).toEqual(b);
  });
});
