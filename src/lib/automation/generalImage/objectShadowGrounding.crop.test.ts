import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectAttachedObjectShadow, detectAttachedObjectShadowWholeFrame, measureAttachedShadowConfidence,
  measureAttachedShadowConfidenceWholeFrame, type AttachedObjectShadow,
} from './objectShadowGrounding';

type Pixel = readonly [number, number, number];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SceneSpec {
  readonly name: string;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  /** Object box, inclusive-exclusive. */
  readonly object: { left: number; top: number; right: number; bottom: number };
  /** Light kept at (x, y) by a shadow, 1 = none; `d` is the Chebyshev gap to the object box. */
  readonly shadow?: (x: number, y: number, d: number) => number;
  /** Mirror the object below its bottom edge with this gain. */
  readonly reflection?: number;
  readonly protect?: (x: number, y: number) => boolean;
  readonly bound?: (x: number, y: number) => boolean;
  /** Paint a dark product here. */
  readonly neighbour?: (x: number, y: number) => boolean;
  readonly maxReach?: number;
  /** Soft (sub-threshold) core values on the object's rim. */
  readonly softRim?: boolean;
  readonly expect: (found: AttachedObjectShadow | null, spec: SceneSpec) => void;
}

function render(spec: SceneSpec) {
  const { width: W, height: H, object: o } = spec;
  const random = rng(spec.seed);
  const data = new Uint8Array(W * H * 4);
  const core = new Uint8Array(W * H);
  const inObject = (x: number, y: number) => x >= o.left && x < o.right && y >= o.top && y < o.bottom;
  // Structured object (stripes and a gradient) so a reflection has something to match.
  const objectColour = (x: number, y: number): Pixel => {
    const stripe = ((x - o.left) >> 3) % 2 ? 60 : 0;
    const v = 120 + Math.round(80 * (y - o.top) / Math.max(1, o.bottom - o.top)) + stripe;
    return [Math.min(255, v), Math.min(255, v - 20), Math.min(255, v - 50)];
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    // Smooth shading over the whole frame plus noise, so a misaligned window reads a different surface.
    const light = 0.78 + 0.12 * Math.sin(x / 97) * Math.cos(y / 71) + 0.08 * (x + y) / (W + H);
    const noise = () => (random() - 0.5) * 6;
    let colour: Pixel = [205 * light + noise(), 170 * light + noise(), 130 * light + noise()];
    if (inObject(x, y)) colour = objectColour(x, y);
    else if (spec.neighbour?.(x, y)) colour = [28 + noise(), 26 + noise(), 30 + noise()];
    else {
      const d = Math.max(o.left - x, x - o.right + 1, o.top - y, y - o.bottom + 1, 0);
      const k = spec.shadow ? spec.shadow(x, y, d) : 1;
      colour = colour.map(v => v * k) as unknown as Pixel;
      if (spec.reflection && x >= o.left && x < o.right && y >= o.bottom) {
        const mirror = 2 * o.bottom - 1 - y;
        if (mirror >= o.top) {
          const obj = objectColour(x, mirror);
          colour = colour.map((v, c) => v + spec.reflection! * (obj[c]! - v)) as unknown as Pixel;
        }
      }
    }
    data.set([...colour.map(v => Math.max(0, Math.min(255, Math.round(v)))), 255], i * 4);
    if (inObject(x, y)) {
      const rim = x === o.left || y === o.top || x === o.right - 1 || y === o.bottom - 1;
      core[i] = spec.softRim && rim ? 100 : 255;
    }
  }
  const plane = (f?: (x: number, y: number) => boolean) => {
    if (!f) return null;
    const out = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (f(x, y)) out[y * W + x] = 255;
    return out;
  };
  return { source: { width: W, height: H, data }, core, protectedMask: plane(spec.protect), bound: plane(spec.bound) };
}

const centred = (W: number, H: number, size: number) => ({
  left: (W - size) >> 1, top: (H - size) >> 1, right: ((W - size) >> 1) + size, bottom: ((H - size) >> 1) + size,
});
/** Soft shadow on every side out to `length` px, `contact` light at the object. */
const ambient = (length: number, contact = 0.55) => (_x: number, _y: number, d: number) =>
  d >= 1 && d <= length ? contact + (1 - contact) * (d - 1) / length : 1;
const found = (shadow: AttachedObjectShadow | null) => { expect(shadow).not.toBeNull(); return shadow!; };

const BIG = { width: 1536, height: 1024 };
const SCENES: readonly SceneSpec[] = [
  { name: 'no shadow', seed: 1, ...BIG, object: centred(1536, 1024, 120), expect: shadow => expect(shadow).toBeNull() },
  {
    name: 'short ambient shadow', seed: 2, ...BIG, object: centred(1536, 1024, 120), shadow: ambient(9),
    expect: shadow => expect(found(shadow).reach).toBe(40),
  },
  {
    name: 'long shadow that needs the extended reach', seed: 3, ...BIG, object: { left: 500, top: 400, right: 620, bottom: 520 },
    shadow: (x, y, d) => x >= 620 && y >= 410 && y < 510 && d <= 110 ? 0.45 + 0.55 * (d - 1) / 110 : 1,
    expect: shadow => expect(found(shadow).reach).toBeGreaterThan(40),
  },
  {
    name: 'glossy reflection', seed: 4, ...BIG, object: { left: 700, top: 300, right: 820, bottom: 420 }, reflection: 0.35,
    expect: shadow => expect(found(shadow).reflectionPixels).toBeGreaterThan(0),
  },
  {
    name: 'mark at the left frame edge', seed: 5, ...BIG, object: { left: 0, top: 450, right: 120, bottom: 570 }, shadow: ambient(14),
    expect: shadow => expect(found(shadow).pixels).toBeGreaterThan(0),
  },
  {
    name: 'mark in the bottom-right corner', seed: 6, ...BIG, object: { left: 1416, top: 904, right: 1536, bottom: 1024 },
    shadow: ambient(20, 0.5), expect: shadow => expect(found(shadow).pixels).toBeGreaterThan(0),
  },
  {
    name: 'protected neighbour inside the reach', seed: 7, ...BIG, object: centred(1536, 1024, 120), shadow: ambient(12),
    protect: (x, y) => x >= 828 && x < 860 && y >= 450 && y < 560,
    expect: shadow => expect(found(shadow).pixels).toBeGreaterThan(0),
  },
  {
    name: 'bound that cuts the shadow', seed: 8, ...BIG, object: { left: 500, top: 400, right: 620, bottom: 520 },
    shadow: (x, y, d) => x >= 620 && y >= 410 && y < 510 && d <= 110 ? 0.45 + 0.55 * (d - 1) / 110 : 1,
    bound: x => x < 680, expect: shadow => expect(found(shadow).pixels).toBeGreaterThan(0),
  },
  {
    name: 'diagonal shadow on a small frame (fractional cap)', seed: 9, width: 301, height: 203,
    object: { left: 100, top: 60, right: 160, bottom: 120 },
    shadow: (x, y, d) => x >= 104 && y >= 64 && d >= 1 && d <= 30 ? 0.5 + 0.5 * (d - 1) / 30 : 1,
    expect: shadow => expect(found(shadow).pixels).toBeGreaterThan(0),
  },
  {
    name: 'explicit reach', seed: 10, ...BIG, object: centred(1536, 1024, 120), shadow: ambient(30), maxReach: 24,
    expect: shadow => expect(found(shadow).reach).toBe(24),
  },
  {
    name: 'dark product touching the object', seed: 11, ...BIG, object: centred(1536, 1024, 120),
    neighbour: (x, y) => x >= 828 && x < 900 && y >= 470 && y < 540, expect: () => undefined,
  },
  {
    name: 'odd frame, soft core rim, shadow near the top edge', seed: 12, width: 777, height: 513,
    object: { left: 333, top: 3, right: 451, bottom: 95 }, softRim: true, shadow: ambient(16, 0.5),
    expect: shadow => expect(found(shadow).pixels).toBeGreaterThan(0),
  },
];

describe('windowed attached-shadow measures equal the whole-frame run', () => {
  for (const spec of SCENES) {
    it(spec.name, () => {
      const { source, core, protectedMask, bound } = render(spec);
      const input = { source, core, protectedMask, bound, ...(spec.maxReach ? { maxReach: spec.maxReach } : {}) };
      const reference = detectAttachedObjectShadowWholeFrame(input);
      spec.expect(reference, spec);
      const windowed = detectAttachedObjectShadow(input);
      if (!reference) expect(windowed).toBeNull();
      else {
        expect(windowed).not.toBeNull();
        expect(Buffer.from(windowed!.mask).equals(Buffer.from(reference.mask))).toBe(true);
        expect({ ...windowed!, mask: null }).toStrictEqual({ ...reference, mask: null });
      }
      // Confidence on the measured shadow, and on shadows that touch the frame edge or sit away from the core.
      const shadows = [reference?.mask ?? new Uint8Array(core.length)];
      const edge = new Uint8Array(core.length);
      for (let y = 0; y < source.height; y++) for (let x = 0; x < 6; x++) edge[y * source.width + x] = 255;
      shadows.push(edge);
      for (const shadow of shadows) {
        const whole = measureAttachedShadowConfidenceWholeFrame({ source, core, shadow });
        expect(measureAttachedShadowConfidence({ source, core, shadow })).toStrictEqual(whole);
      }
    });
  }

  it('confidence equals the whole frame when the shadow is the only body, and on mismatched planes', () => {
    const spec = SCENES[1]!;
    const { source, core } = render(spec);
    const shadow = detectAttachedObjectShadowWholeFrame({ source, core })!.mask;
    const empty = new Uint8Array(core.length);
    for (const args of [{ source, core: empty, shadow }, { source, core, shadow: new Uint8Array(10) }]) {
      expect(measureAttachedShadowConfidence(args)).toStrictEqual(measureAttachedShadowConfidenceWholeFrame(args));
    }
  });
});

/** Counts typed-array allocations at least `min` elements long while `run` executes. */
function countLargeAllocations(min: number, run: () => void): number {
  let count = 0;
  const spy = <T extends abstract new (...args: never[]) => unknown>(ctor: T): T => new Proxy(ctor, {
    construct(target, args) {
      const length = typeof args[0] === 'number' ? args[0] : (args[0] as ArrayLike<unknown> | undefined)?.length ?? 0;
      if (length >= min) count++;
      return Reflect.construct(target, args) as object;
    },
  });
  for (const name of ['Uint8Array', 'Int16Array', 'Int32Array', 'Float32Array', 'Float64Array'] as const) {
    vi.stubGlobal(name, spy(globalThis[name]));
  }
  try { run(); } finally { vi.unstubAllGlobals(); }
  return count;
}

describe('the attached-shadow measures work on a window around the object', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('allocates no frame-sized working plane beyond the returned mask', () => {
    const { source, core } = render(SCENES[1]!);
    const n = source.width * source.height;
    let shadow = null as AttachedObjectShadow | null;
    // The returned mask is the one frame-sized plane; distance, ratio, labels and the integral images are windowed.
    expect(countLargeAllocations(n, () => { shadow = detectAttachedObjectShadow({ source, core }); })).toBe(1);
    expect(countLargeAllocations(n, () => { measureAttachedShadowConfidence({ source, core, shadow: shadow!.mask }); })).toBe(0);
  });

  it('is faster than the whole-frame run (logged ratio)', () => {
    const cases = [SCENES[0]!, SCENES[1]!].map(render);
    const time = (run: () => void) => {
      run();
      const start = performance.now();
      for (let k = 0; k < 3; k++) run();
      return (performance.now() - start) / 3;
    };
    for (const [index, { source, core }] of cases.entries()) {
      const reference = detectAttachedObjectShadowWholeFrame({ source, core });
      const shadow = reference?.mask ?? (() => {
        const ring = new Uint8Array(core.length);
        for (let i = 0; i < core.length; i++) if (!core[i] && core[i + 3]) ring[i] = 255;
        return ring;
      })();
      const detectWhole = time(() => detectAttachedObjectShadowWholeFrame({ source, core }));
      const detectWindow = time(() => detectAttachedObjectShadow({ source, core }));
      const confWhole = time(() => measureAttachedShadowConfidenceWholeFrame({ source, core, shadow }));
      const confWindow = time(() => measureAttachedShadowConfidence({ source, core, shadow }));
      console.log(`[shadowcrop] ${index ? 'shadow' : 'no shadow'} 1536x1024: detect ${detectWhole.toFixed(1)} -> ${detectWindow.toFixed(1)} ms`
        + ` (x${(detectWhole / detectWindow).toFixed(1)}); confidence ${confWhole.toFixed(1)} -> ${confWindow.toFixed(1)} ms`
        + ` (x${(confWhole / confWindow).toFixed(1)})`);
      expect(detectWindow).toBeLessThan(detectWhole);
      expect(confWindow).toBeLessThan(confWhole);
    }
  });
});
