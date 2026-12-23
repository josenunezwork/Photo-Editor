import { describe, expect, it } from 'vitest';
import { analyseLightBackground, lightBackgroundSubjectMask, type LightBackgroundSample } from './lightBackground';
import { lightBackgroundLookMaskV1, lightBackgroundMaskHoldsProductV1, lightBackgroundProductMaskV1 } from './lightBackgroundProduct';

const W = 360, H = 240;
type Pixel = readonly [number, number, number, number];

/** Paints `paint(x, y)` (colour and coverage) over a 255 backdrop with a little grain on the product; truth 1 is product. */
function studio(paint: (x: number, y: number) => Pixel, grain = 1, seed = 7) {
  let state = seed;
  const noise = () => { state = (state * 1664525 + 1013904223) >>> 0; return (state / 4294967296 - 0.5) * 2 * grain; };
  const data = new Uint8Array(W * H * 4), truth = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b, cover] = paint(x + 0.5, y + 0.5), n = cover > 0 ? noise() : 0, i = (y * W + x) * 4;
    data.set([r, g, b].map(v => Math.round(Math.max(0, Math.min(255, 255 * (1 - cover) + (v + n) * cover)))), i);
    data[i + 3] = 255;
    truth[y * W + x] = cover >= 0.5 ? 1 : 0;
  }
  return { sample: { width: W, height: H, data } as LightBackgroundSample, truth };
}
const cover = (distance: number) => Math.max(0, Math.min(1, 0.5 - distance));
const box = (x: number, y: number, cx: number, cy: number, hw: number, hh: number) => Math.max(Math.abs(x - cx) - hw, Math.abs(y - cy) - hh);
const circle = (x: number, y: number, cx: number, cy: number, r: number) => Math.hypot(x - cx, y - cy) - r;
const line = (base: number, value: number, distance: number) => base + (value - base) * cover(distance);
/** Smooth value noise between 0 and 1 on a five pixel grid: wood grain islands a few pixels across. */
const grain = (() => {
  let state = 11;
  const random = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
  const step = 5, gw = Math.ceil(W / step) + 2, gh = Math.ceil(H / step) + 2, grid = Array.from({ length: gw * gh }, random);
  const ease = (t: number) => t * t * (3 - 2 * t);
  return (x: number, y: number) => {
    const ix = Math.floor(x / step), iy = Math.floor(y / step), fx = ease(x / step - ix), fy = ease(y / step - iy);
    const a = grid[iy * gw + ix]!, b = grid[iy * gw + ix + 1]!, c = grid[(iy + 1) * gw + ix]!, d = grid[(iy + 1) * gw + ix + 1]!;
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
})();

/** Share of product and backdrop pixels, two pixels clear of the outline, that the mask holds. */
function held(alpha: Uint8Array, truth: Uint8Array) {
  let product = 0, productHeld = 0, backdrop = 0, backdropHeld = 0;
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const p = y * W + x, t = truth[p]!;
    if (![p - 2, p + 2, p - 2 * W, p + 2 * W].every(q => truth[q] === t)) continue;
    if (t) { product++; if (alpha[p]! >= 128) productHeld++; } else { backdrop++; if (alpha[p]! > 0) backdropHeld++; }
  }
  return { product: productHeld / product, backdrop: backdropHeld / backdrop };
}

const reference = (sample: LightBackgroundSample) => analyseLightBackground(sample)!;
const flood = (sample: LightBackgroundSample) => lightBackgroundSubjectMask(sample, reference(sample)).alpha;
const decide = (sample: LightBackgroundSample) => lightBackgroundProductMaskV1(sample, reference(sample), null);
/** The mask only ever adds to the flood by tone. */
const addsOnly = (alpha: Uint8Array, base: Uint8Array) => expect(alpha.every((value, p) => value >= base[p]!)).toBe(true);

/** A white cabinet of six panels with faint bevels and a dark lock; only a faint line marks its sides. */
const panelledCabinet = () => studio((x, y) => {
  let v = line(246, 228, Math.abs(box(x, y, 180, 122, 92, 86)) - 0.5);
  for (let col = 0; col < 3; col++) for (let row = 0; row < 2; row++) {
    const cx = 119 + col * 61, cy = 79 + row * 86;
    v = line(v, 253, Math.abs(box(x, y, cx, cy, 26, 39)) - 0.4);
  }
  v = line(v, 95, box(x, y, 180, 120, 4, 6));
  return [v, v, v, cover(box(x, y, 180, 122, 92, 86))];
});

describe('a white product on a white backdrop', () => {
  it('adds every panel of a white cabinet, where the flood by tone took all but the lock', () => {
    const { sample, truth } = panelledCabinet();
    expect(held(flood(sample), truth).product).toBeLessThan(0.1);
    const decided = decide(sample);
    expect(decided).toMatchObject({ added: true, whole: true });
    expect(held(decided.mask.alpha, truth)).toEqual({ product: 1, backdrop: 0 });
    addsOnly(decided.mask.alpha, flood(sample));
  });

  /** One door, smooth down to a ragged line part way down, coarse grain below it; a lock the flood holds. */
  const halfGrainDoor = () => studio((x, y) => {
    let v = line(246, 228, Math.abs(box(x, y, 180, 120, 90, 90)) - 0.5);
    if (box(x, y, 180, 120, 88.5, 88.5) < 0) {
      const end = 100 + 30 * grain(x, 0);
      const speck = (Math.imul(Math.floor(x), 73856093) ^ Math.imul(Math.floor(y), 19349663)) >>> 0;
      v = y < end - 1 ? 238 : y < end + 1 ? 226 : (speck >>> 7) % 2 ? 222 : 252;
    }
    v = line(v, 95, box(x, y, 250, 120, 4, 6));
    return [v, v, v, cover(box(x, y, 180, 120, 90, 90))];
  }, 0);

  it('never ends an added face in the middle of a door: the door is changed to its edges or left as the flood had it', () => {
    const { sample } = halfGrainDoor();
    const alpha = decide(sample).mask.alpha, base = flood(sample);
    let inside = 0, held = 0, asFlood = 0;
    for (let y = 40; y <= 200; y++) for (let x = 100; x <= 260; x++) {
      const p = y * W + x;
      inside++;
      if (alpha[p]! >= 128) held++;
      if (alpha[p] === base[p]) asFlood++;
    }
    expect(held === inside || asFlood === inside).toBe(true);
  });

  it('holds that door whole when a stored cutout covers it, so a look said with a crop stays on the product', () => {
    // The cutout already holds the grain below the face, so the face ends in no unchanged surface.
    const { sample } = halfGrainDoor();
    const cutout = { width: W, height: H, alpha: new Uint8Array(W * H) };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (box(x + 0.5, y + 0.5, 180, 120, 90, 90) < 0) cutout.alpha[y * W + x] = 255;
    expect(lightBackgroundProductMaskV1(sample, reference(sample), null).whole).toBe(false);
    const decided = lightBackgroundProductMaskV1(sample, reference(sample), cutout);
    expect(decided.whole).toBe(true);
    for (let y = 40; y <= 200; y += 5) for (let x = 100; x <= 260; x += 5) expect(decided.mask.alpha[y * W + x]).toBeGreaterThanOrEqual(128);
  });

  it('keeps the faces of a door whose lower part is another surface, met along an edge', () => {
    // The door of the test above, its upper face grey and its lower part a plain panel too near the backdrop's tone to
    // be a face: a surface of its own, not the face running on.
    const { sample } = studio((x, y) => {
      let v = line(246, 228, Math.abs(box(x, y, 180, 120, 90, 90)) - 0.5);
      if (box(x, y, 180, 120, 88.5, 88.5) < 0) {
        v = y < 99 ? 225 : y < 101 ? 213 : 251;
      }
      v = line(v, 95, box(x, y, 250, 120, 4, 6));
      return [v, v, v, cover(box(x, y, 180, 120, 90, 90))];
    }, 0);
    const decided = decide(sample);
    expect(decided.added).toBe(true);
    for (let y = 50; y <= 90; y += 10) for (let x = 110; x <= 240; x += 10) expect(decided.mask.alpha[y * W + x]).toBeGreaterThanOrEqual(128);
  });

  it('leaves out the white a stored cutout takes past the product and beside it', () => {
    // A grey box the flood holds; the cutout runs three pixels past it and over a strip of white to its right.
    const { sample } = studio((x, y) => [180, 180, 180, cover(box(x, y, 180, 120, 60, 50))], 0);
    const cutout = { width: W, height: H, alpha: new Uint8Array(W * H) };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (box(x + 0.5, y + 0.5, 180, 120, 63, 53) < 0 || box(x + 0.5, y + 0.5, 255, 120, 14, 6) < 0) cutout.alpha[y * W + x] = 255;
    }
    const base = flood(sample), alpha = lightBackgroundProductMaskV1(sample, reference(sample), cutout).mask.alpha;
    for (let p = 0; p < W * H; p++) if (base[p]! < 128) expect(alpha[p]).toBe(base[p]);
  });

  it('leaves a product the flood holds none of fully, inside a faint rim, exactly as the flood had it', () => {
    const { sample } = studio((x, y) => {
      const d = circle(x, y, 180, 120, 70);
      const v = line(250, 205, Math.abs(d + 1.2) - 0.8);
      return [v, v, v, cover(d)];
    });
    const decided = decide(sample);
    expect(decided.added).toBe(false);
    expect(decided.mask.alpha).toEqual(flood(sample));
  });

  it('adds the body of a product with a handle and leaves the hole through the handle as the flood had it', () => {
    const { sample, truth } = studio((x, y) => {
      const body = box(x, y, 160, 124, 40, 56);
      const ring = Math.max(circle(x, y, 200, 124, 34), -circle(x, y, 200, 124, 20), 200 - x);
      const v = line(236 + 12 * (1 - ((x - 160) / 40) ** 2), 90, box(x, y, 150, 124, 5, 5));
      return [v, v, v, cover(Math.min(body, ring))];
    });
    const decided = decide(sample);
    expect(decided.added).toBe(true);
    const base = flood(sample);
    // The flood cannot reach the enclosed hole, so it holds it; only the flood decides it.
    const hole = (p: number) => circle(p % W + 0.5, Math.floor(p / W) + 0.5, 200, 124, 18) < 0 && p % W >= 202;
    for (let p = 0; p < W * H; p++) if (hole(p)) expect(decided.mask.alpha[p]).toBe(base[p]);
    expect(base[124 * W + 210]).toBe(0);
    // All but the pixels beside the dark plate, which the flood holds in part and keeps as it had them.
    const { product, backdrop } = held(decided.mask.alpha, truth);
    expect(product).toBeGreaterThan(0.99);
    expect(backdrop).toBe(0);
  });

  it('leaves the white between letters of a caption beside the product to the backdrop', () => {
    // Dark letters, three pixels wide and two apart, closed above and open below by one pixel in each gap.
    const { sample } = studio((x, y) => {
      const letters = y >= 200 && y < 216 && x >= 60 && x < 300 && ((x - 60) % 5 < 3 || y < 202 || (y >= 214 && (x - 60) % 5 !== 3));
      if (letters) return [60, 60, 60, 1];
      if (box(x, y, 180, 100, 5, 5) <= 0) return [80, 80, 80, 1];
      return [246, 246, 246, cover(box(x, y, 180, 100, 60, 60))];
    }, 0);
    const decided = decide(sample);
    const base = flood(sample);
    addsOnly(decided.mask.alpha, base);
    for (let y = 190; y < H; y++) for (let x = 0; x < W; x++) expect(decided.mask.alpha[y * W + x]).toBe(base[y * W + x]);
  });

  it('leaves a faint patch walled by drawn lines as the flood had it', () => {
    // Thin grey lines from a dark product close a patch only three levels off the backdrop.
    const { sample } = studio((x, y) => {
      if (box(x, y, 90, 120, 30, 50) <= 0) return [70, 70, 70, 1];
      if (Math.abs(y - 70) < 0.6 && x > 120 && x < 260 || Math.abs(y - 170) < 0.6 && x > 120 && x < 260 || Math.abs(x - 260) < 0.6 && y > 70 && y < 170) return [150, 150, 150, 1];
      if (x > 120 && x < 260 && y > 70 && y < 170) return [252, 252, 252, 1];
      return [255, 255, 255, 0];
    }, 0);
    const decided = decide(sample);
    expect(decided.mask.alpha).toEqual(flood(sample));
  });

  it('leaves a coloured product with its shadow exactly as the flood by tone found it', () => {
    const { sample } = studio((x, y) => [190, 50, 45, cover(box(x, y, 180, 120, 60, 70))]);
    const shade = { ...sample, data: sample.data.slice() };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4, g = 1 - 0.2 * Math.exp(-(((x - 180) / 90) ** 2 + ((y - 192) / 10) ** 2));
      if (shade.data[p] === 255 && shade.data[p + 1] === 255) shade.data.set([255 * g, 255 * g, 255 * g].map(Math.round), p);
    }
    for (const photo of [sample, shade]) {
      const decided = decide(photo);
      expect(decided).toMatchObject({ added: false, whole: true });
      expect(decided.mask.alpha).toEqual(flood(photo));
    }
  });

  it('keeps the flood by tone when a face fades into the backdrop, and says it does not hold the product whole', () => {
    const { sample } = studio((x, y) => {
      const v = line(244 + 11 * Math.max(0, Math.min(1, (x - 180) / 48)), 90, box(x, y, 140, 120, 5, 5));
      return [v, v, v, cover(box(x, y, 180, 120, 72, 60))];
    }, 0);
    const decided = decide(sample);
    expect(decided).toMatchObject({ added: false, whole: false });
    expect(decided.mask.alpha).toEqual(flood(sample));
    expect(lightBackgroundLookMaskV1(sample, reference(sample)).alpha).toEqual(flood(sample));
  });

  it('lets a stored subject mask keep a face out, never put one in', () => {
    const { sample, truth } = panelledCabinet();
    const none = { width: W, height: H, alpha: new Uint8Array(W * H) };
    const refused = lightBackgroundProductMaskV1(sample, reference(sample), none);
    expect(refused).toMatchObject({ added: false, whole: false });
    expect(refused.mask.alpha).toEqual(lightBackgroundSubjectMask(sample, reference(sample), none).alpha);
    const agrees = { width: W, height: H, alpha: truth.map(value => value * 255) };
    expect(lightBackgroundProductMaskV1(sample, reference(sample), agrees)).toMatchObject({ added: true, whole: true });
  });
});

describe('whether the mask holds the product, for a look said with a crop or turn', () => {
  /** A stored cutout that holds the product within `inset` pixels of its outline, down to row `bottom`. */
  const cutout = (truth: Uint8Array, inset: number, bottom = H) => {
    const alpha = new Uint8Array(W * H);
    for (let y = 0; y < Math.min(H, bottom); y++) for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if ([p, p - inset, p + inset, p - inset * W, p + inset * W].every(q => truth[q])) alpha[p] = 255;
    }
    return { width: W, height: H, alpha };
  };
  const holds = ({ sample, truth }: ReturnType<typeof studio>, inset: number, bottom?: number) =>
    lightBackgroundMaskHoldsProductV1(lightBackgroundProductMaskV1(sample, reference(sample), cutout(truth, inset, bottom)));
  /** A white mug, its middle brightening towards the backdrop, with a blue print. */
  const mug = (grain: number) => studio((x, y) => Math.hypot(x - 180, y - 124) < 24 ? [40, 90, 170, 1]
    : [...Array<number>(3).fill(253 - 28 * Math.abs((x - 180) / 60) ** 3), cover(box(x, y, 180, 124, 60, 68))] as unknown as Pixel, grain);

  it('does when a stored cutout misses the outline by a pixel or two', () => {
    for (const inset of [0, 1, 2]) expect(holds(panelledCabinet(), inset)).toBe(true);
  });

  it('does not when the cutout ends partway down the product, or the tone alone holds only its print', () => {
    for (const bottom of [100, 150, 170]) for (const product of [mug(0), mug(2)]) expect(holds(product, 0, bottom)).toBe(false);
    // The cabinet's own edges complete the mask when its cutout stops lower down.
    for (const bottom of [100, 150, 170]) {
      const cabinet = panelledCabinet(), decided = lightBackgroundProductMaskV1(cabinet.sample, reference(cabinet.sample), cutout(cabinet.truth, 0, bottom));
      expect([bottom, lightBackgroundMaskHoldsProductV1(decided)]).toEqual([bottom, held(decided.mask.alpha, cabinet.truth).product > 0.99]);
    }
    for (const grain of [0, 2]) expect(lightBackgroundMaskHoldsProductV1(decide(mug(grain).sample))).toBe(false);
  });

  it('does not when a left-out pastel section differs from white on one channel even if whole holds', () => {
    // A red product enclosing a pale yellow ([255, 255, 251], |light - 255| = 1.33 <= 3, max channel diff = 4) interior
    // with an opening to the backdrop so `whole` stays true, while `leftOut` must see the pastel interior.
    const { sample } = studio((x, y) => {
      if (x >= 110 && x < 250 && y >= 40 && y < 200) {
        if (y >= 85 && y < 155 && x >= 125 && x < 235 || y >= 115 && y < 125 && x >= 235) return [255, 255, 251, 1];
        return [180, 40, 50, 1];
      }
      return [255, 255, 255, 0];
    }, 0);
    const decided = decide(sample);
    expect(decided.whole).toBe(true);
    expect(decided.leftOut).toBeGreaterThan(0.15);
    expect(lightBackgroundMaskHoldsProductV1(decided)).toBe(false);
  });

  it('does for a coloured product over a soft shadow', () => {
    const { sample } = studio((x, y) => {
      const v = 255 - 30 * Math.exp(-(((x - 180) / 90) ** 2 + ((y - 192) / 10) ** 2));
      return box(x, y, 180, 120, 60, 70) < 0 ? [190, 50, 45, 1] : [v, v, v, 1];
    }, 0);
    expect(lightBackgroundMaskHoldsProductV1(decide(sample))).toBe(true);
  });

  it('does for open products over a mild vignette or a soft shadow inside the opening', () => {
    const cuffVignette = studio((x, y) => {
      const dx = (x - W / 2) / (W / 2), dy = (y - H / 2) / (H / 2);
      const bg = 255 - 7 * Math.min(1, (dx * dx + dy * dy) / 1.5);
      const d = Math.hypot(x - W / 2, y - H / 2);
      return d >= 54 && d <= 68 && !(x > W / 2 && Math.abs(y - H / 2) < 26) ? [180, 140, 50, 1] : [bg, bg, bg, 1];
    }, 0).sample;
    const lampShadow = studio((x, y) => {
      const hit = (x >= 105 && x < 220 && y >= 176 && y < 190) || (x >= 110 && x < 124 && y >= 64 && y < 176)
        || (x >= 110 && x < 230 && y >= 62 && y < 76) || (x >= 206 && x < 248 && y >= 76 && y < 100);
      const sh = 255 - 16 * Math.exp(-(((x - 176) / 76) ** 2 + ((y - 132) / 48) ** 2));
      return hit ? [35, 35, 40, 1] : [sh, sh, sh, 1];
    }, 0).sample;
    for (const sample of [cuffVignette, lampShadow]) {
      const decided = decide(sample);
      expect(decided.whole).toBe(true);
      expect(decided.leftOut).toBe(0);
      expect(lightBackgroundMaskHoldsProductV1(decided)).toBe(true);
    }
  });
});
