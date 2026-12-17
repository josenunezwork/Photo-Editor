import { describe, expect, it } from 'vitest';
import { estimateStudioSweepField, studioSweepCutout } from './plainBackgroundCutout';

type Rgb = readonly [number, number, number];
const W = 420, H = 560, LEFT = 130, RIGHT = 270, TOP = 90, FOOT = 450;

/** Deterministic sensor noise of about one level. */
function noise(i: number, c: number): number {
  const v = Math.sin(i * 12.9898 + c * 78.233) * 43758.5453;
  return (v - Math.floor(v)) * 2 - 1;
}

interface Scene {
  readonly backdrop: Rgb;
  /** Product tone at its lit side and at its shaded side, as a multiple of the backdrop. */
  readonly lit: number;
  readonly shaded: number;
  /** Which side the light leaves in shade and the shadow falls on. */
  readonly side?: 1 | -1;
  readonly shadow?: number;
  /** A flat door panel in the product's upper half, the tone of the backdrop in light shade. */
  readonly panel?: boolean;
  /** The shaded side takes the shadow's own tone near the floor, so there is no outline to find. */
  readonly melts?: boolean;
  /** A ring handle, a top knob and a separate post, each this thin and dark, away from the shadow. */
  readonly thin?: number;
  /** A matte grey, flat-bottomed base from this row down, darker than the backdrop and the tone of its own shadow. */
  readonly baseTop?: number;
  /** A thin pale foot ring showing under that base. */
  readonly lip?: boolean;
  /** A second small pale object standing in the shadow. */
  readonly companion?: boolean;
}

/** A pale upright product on a grey or tinted sweep, its cast shadow lying on the floor beside its foot. */
function photograph(scene: Scene) {
  const { backdrop, lit, shaded, side = 1, shadow = 0.42 } = scene;
  const part = new Uint8Array(W * H);
  const data = new Uint8ClampedArray(W * H * 4), product = new Uint8Array(W * H), shade = new Uint8Array(W * H);
  const footX = side === 1 ? RIGHT : LEFT;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x, light = 1.02 - 0.05 * y / H;
    // Strong beside the foot, gone by about 100 px out; its steep rim is what the mask swallows.
    const u = (x - footX) * side / 105, v = (y - FOOT + 14) / 42;
    const depth = u < -1.4 ? 0 : shadow * Math.max(0, 1 - Math.hypot(Math.max(0, u), v) ** 2);
    const round = (x - (LEFT + RIGHT) / 2) / ((RIGHT - LEFT) / 2);
    const inside = x >= LEFT && x < RIGHT && y >= TOP && y < FOOT + (scene.baseTop === undefined || scene.lip ? 10 * Math.sqrt(Math.max(0, 1 - round * round)) : 5);
    const companion = scene.companion === true && Math.abs(x - footX - side * 50) < 14 && y > FOOT - 45 && y < FOOT + 6;
    const half = (scene.thin ?? 0) / 2;
    const thin = !inside && half > 0 && (Math.abs(Math.hypot(x - LEFT, y - 200) - 50) < half
      || (Math.abs(x - 200) < half && y >= TOP - 30 && y < TOP) || (Math.abs(x - 50) < half + 2 && y > 200 && y < 330));
    let tone = light * (1 - depth);
    if (inside) {
      const t = side === 1 ? (x - LEFT) / (RIGHT - LEFT) : (RIGHT - x) / (RIGHT - LEFT);
      // Ribs, as on fluted ceramic: without them the finder drops a smooth shaded side before any shade is peeled.
      tone = (lit + (shaded - lit) * t * t) * (1 + 0.07 * Math.sin(x * 0.62));
      if (scene.panel && x > LEFT + 8 && y > TOP + 8 && y < TOP + 170 && x < RIGHT - 1) tone = light * 0.93;
      if (scene.melts) {
        const ease = (v: number) => { const k = Math.max(0, Math.min(1, v)); return k * k * (3 - 2 * k); };
        const blend = ease((t - 0.35) / 0.45) * ease((y - FOOT + 170) / 90);
        tone += (light * (1 - shadow * Math.max(0, 1 - ((y - FOOT + 14) / 120) ** 2)) - tone) * blend;
      }
      if (scene.baseTop !== undefined && y >= scene.baseTop && y < FOOT + 5) tone = 0.74;
    } else if (companion) tone = lit;
    else if (thin) tone = 0.3;
    if (thin) part[i] = 1;
    if (inside || companion || thin) product[i] = 1;
    else if (depth > 0.08) shade[i] = 1;
    for (let c = 0; c < 3; c += 1) data[i * 4 + c] = backdrop[c]! * tone + noise(i, c);
    data[i * 4 + 3] = 255;
  }
  return { source: { width: W, height: H, data }, product, shade, part };
}

function measure(scene: Scene) {
  const { source, product, shade, part } = photograph(scene);
  const sweep = estimateStudioSweepField(source);
  expect(sweep).not.toBeNull();
  const cut = studioSweepCutout(source, sweep!);
  expect(cut).not.toBeNull();
  let parts = 0, partLost = 0, products = 0, lost = 0, shades = 0, swallowed = 0;
  for (let i = 0; i < product.length; i += 1) {
    const kept = cut!.alpha[i]! >= 128;
    if (product[i]) { products += 1; if (!kept) lost += 1; }
    if (part[i]) { parts += 1; if (!kept) partLost += 1; }
    if (shade[i]) { shades += 1; if (kept) swallowed += 1; }
  }
  return { lost: lost / products, swallowed: swallowed / shades, partLost: partLost / Math.max(1, parts) };
}

const GREY: Rgb = [190, 190, 190], BEIGE: Rgb = [200, 188, 170];

describe('cast shadow beside a pale product', () => {
  it.each<[string, Scene]>([
    ['on grey', { backdrop: GREY, lit: 1.24, shaded: 0.84 }],
    ['on beige', { backdrop: BEIGE, lit: 1.22, shaded: 0.84 }],
    ['falling to the left', { backdrop: GREY, lit: 1.24, shaded: 0.84, side: -1 }],
  ])('leaves the matte, and the shaded side of the product stays: %s', (_name, scene) => {
    const result = measure(scene);
    expect(result.swallowed).toBeLessThan(0.12);
    expect(result.lost).toBeLessThan(0.01);
  });

  it.each([4, 6, 8])('keeps a handle, a knob and a post %i px thin while the shadow goes', thin => {
    const result = measure({ backdrop: GREY, lit: 1.24, shaded: 0.84, thin });
    expect(result.partLost).toBeLessThan(0.02);
    expect(result.swallowed).toBeLessThan(0.12);
  });

  it.each([320, 350, 380, 400])('keeps a matte grey base that starts at row %i', baseTop => {
    for (const shadow of [0.2, 0.3, 0.42]) for (const lip of [false, true]) {
      expect(measure({ backdrop: GREY, lit: 1.24, shaded: 0.84, baseTop, shadow, lip }).lost, `shadow ${shadow}, lip ${lip}`).toBeLessThan(0.02);
    }
  });

  it.each<[string, Scene]>([
    ['a flat panel the tone of the backdrop', { backdrop: GREY, lit: 1.24, shaded: 0.84, panel: true }],
    ['a shaded side with no outline against its shadow', { backdrop: GREY, lit: 1.24, shaded: 0.84, melts: true }],
    ['a second object standing in the shadow', { backdrop: GREY, lit: 1.24, shaded: 0.84, companion: true }],
  ])('never takes the product with it: %s', (_name, scene) => {
    expect(measure(scene).lost).toBeLessThan(0.02);
  });
});
