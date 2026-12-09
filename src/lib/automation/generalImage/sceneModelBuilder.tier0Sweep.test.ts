import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel, cornerWindowPercentileRgb } from './sceneModelBuilder';

// Every estimator call reachable from outside plainBackgroundCutout is counted, including the one
// studioSweepCutout makes through its default argument.
const sweepCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/lib/marketplace/plainBackgroundCutout', async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/marketplace/plainBackgroundCutout')>();
  const estimateStudioSweepField: typeof original.estimateStudioSweepField = (source, options) => {
    sweepCalls.count += 1;
    return original.estimateStudioSweepField(source, options);
  };
  const studioSweepCutout: typeof original.studioSweepCutout = (source, sweep) =>
    original.studioSweepCutout(source, sweep === undefined ? estimateStudioSweepField(source) : sweep);
  return { ...original, estimateStudioSweepField, studioSweepCutout };
});

type Rgb = readonly [number, number, number];

function prng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

const W = 384, H = 288;
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

interface SceneSpec {
  /** Backdrop colour at (x, y), smooth shading included. */
  readonly backdrop: (x: number, y: number) => Rgb;
  /** Product colour at (x, y) or null outside it; shading included. */
  readonly product: (x: number, y: number) => Rgb | null;
  readonly transparentBackdrop?: boolean;
  readonly specks?: boolean;
}

function render(spec: SceneSpec): Uint8Array {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = (y * W + x) * 4;
    const product = spec.product(x, y);
    const rgb = product ?? spec.backdrop(x, y);
    data[p] = clamp(rgb[0]); data[p + 1] = clamp(rgb[1]); data[p + 2] = clamp(rgb[2]);
    data[p + 3] = product || !spec.transparentBackdrop ? 255 : 0;
  }
  if (spec.specks) {
    // A few dark detached specks in the bottom-right corner window.
    for (const [cx, cy] of [[W - 30, H - 14], [W - 60, H - 22], [W - 95, H - 10]] as const) {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const p = ((cy + dy) * W + cx + dx) * 4;
        data[p] = 70; data[p + 1] = 66; data[p + 2] = 60;
      }
    }
  }
  return data;
}

const insideEllipse = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) =>
  ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;

const shadedBox = (x0: number, y0: number, x1: number, y1: number, base: Rgb) => (x: number, y: number): Rgb | null =>
  x >= x0 && x < x1 && y >= y0 && y < y1
    ? [base[0] + 0.12 * (x - x0) - 0.05 * (y - y0), base[1] + 0.1 * (x - x0) - 0.04 * (y - y0), base[2] + 0.08 * (x - x0)]
    : null;

const SCENES: Readonly<Record<string, SceneSpec>> = {
  'white sweep': {
    backdrop: (x, y) => { const v = 246 - 0.012 * x - 0.018 * y; return [v, v, v + 1]; },
    product: shadedBox(130, 80, 250, 220, [52, 60, 84]),
    specks: true,
  },
  'tinted sweep with vignette': {
    backdrop: (x, y) => {
      const r2 = ((x - W / 2) / W) ** 2 + ((y - H / 2) / H) ** 2;
      const k = 1 - 0.1 * r2;
      return [236 * k, 226 * k, 210 * k];
    },
    product: (x, y) => insideEllipse(x, y, 192, 150, 70, 95) ? [120 - 0.2 * (x - 122), 36 + 0.1 * (y - 55), 40] : null,
  },
  'room-like backdrop': {
    backdrop: (x, y) => y < 170
      ? [168 + 18 * Math.sin(x * 0.05) + 0.05 * y, 150 + 10 * Math.sin(x * 0.05 + y * 0.02), 132]
      : [96 + 20 * Math.sin(x * 0.11 + y * 0.3), 70 + 0.1 * x, 52 + 0.05 * (y - 170)],
    product: shadedBox(150, 110, 240, 230, [30, 110, 160]),
  },
  'alpha cutout': {
    backdrop: () => [255, 255, 255],
    product: (x, y) => insideEllipse(x, y, 190, 140, 90, 100) ? [200 - 0.3 * (x - 100), 90 + 0.2 * (y - 40), 50] : null,
    transparentBackdrop: true,
  },
  'refractive subject': {
    backdrop: (x, y) => { const v = 244 - 0.01 * x - 0.02 * y; return [v, v, v]; },
    // A clear bottle: thin shaded walls, a dark base, and an interior that transmits the sweep.
    product: (x, y) => {
      const inBody = x >= 162 && x < 222 && y >= 110 && y < 262;
      const inNeck = x >= 182 && x < 202 && y >= 40 && y < 110;
      if (!inBody && !inNeck) return null;
      const edge = inBody ? Math.min(x - 162, 221 - x, y - 110, 261 - y) : Math.min(x - 182, 201 - x, y - 40);
      if (edge < 3 || (inBody && y >= 250)) return [120 + 0.1 * y, 124 + 0.1 * y, 130];
      const v = 240 - 0.01 * x - 0.02 * y;
      return [v, v + 1, v + 2];
    },
  },
  'product touching the frame': {
    backdrop: (x, y) => { const v = 240 - 0.015 * x - 0.01 * y; return [v + 2, v, v - 2]; },
    product: shadedBox(110, 90, 270, H, [70, 44, 30]),
  },
};

/** A deterministic projection of the model: mask handles become their resolved masks, methods are dropped. */
function canonical(value: unknown, stack: unknown[] = []): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
    return typeof value === 'function' ? undefined : value;
  }
  if (stack.includes(value)) return '[cycle]';
  if (ArrayBuffer.isView(value)) {
    return { [value.constructor.name]: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64') };
  }
  const next = [...stack, value];
  if (Array.isArray(value)) return value.map(item => canonical(item, next) ?? null);
  if (value instanceof Map) return { map: [...value.entries()].map(entry => canonical(entry, next)) };
  if (value instanceof Set) return { set: [...value].map(item => canonical(item, next)) };
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    if (key === 'tier0ElapsedMs' || key === '_tier0ElapsedMs') continue;
    const item = canonical(record[key], next);
    if (item !== undefined) out[key] = item;
  }
  if (typeof record.resolveWorkingMask === 'function') {
    out.workingMask = canonical((record.resolveWorkingMask as () => Uint8Array)(), next);
    out.nativeMask = canonical((record.resolveNativeMask as () => Uint8Array)(), next);
  }
  return out;
}

function build(name: string) {
  const data = render(SCENES[name]!);
  return buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(W, H, data)!,
    nativeSize: { width: W * 2, height: H * 2 },
    documentRevision: `tier0-sweep:${name}`,
  });
}

function project(model: NonNullable<ReturnType<typeof buildTier0SceneModel>>) {
  return {
    model, geometry: model.geometry, tierState: model.tierState, parts: model.listParts(), relations: model.listRelations(),
    frameFacts: model.getFrameFacts(), cornerRepairs: model.getCornerRepairs(), facts: model.toOperationFacts(),
    description: model.toCompactDescription(), summary: model.toSummaryText(), pixels: model.classifyPixels(),
  };
}

const digest = (model: NonNullable<ReturnType<typeof buildTier0SceneModel>>) =>
  createHash('sha256').update(JSON.stringify(canonical(project(model)))).digest('hex');

function routeOf(model: NonNullable<ReturnType<typeof buildTier0SceneModel>>): string {
  const facts = model.getFrameFacts();
  const kinds = model.listParts().map(part => part.kind).sort().join(',');
  return `${facts ? facts.sourceAlphaCutout ? 'source-alpha' : facts.refractiveTrimap ? 'glass' : 'plain' : 'no-frame-facts'}:${kinds}`;
}

// Captured on main at 8f6c0e69b1e7 with this file's fixtures. `mainSweepCalls` counts estimator calls there; `sweepCalls`
// counts them after the subject analysis hands its measured field to the builder.
const MAIN: Readonly<Record<string, { readonly digest: string; readonly route: string; readonly mainSweepCalls: number; readonly sweepCalls: number }>> = {
  'white sweep': { digest: '2317d35c5f82d73dd6b1aa254f18344efbc8e66cb4ba414e921dbe9336af10fe', route: 'plain:backdrop,contact-shadow,logo,product', mainSweepCalls: 2, sweepCalls: 1 },
  'tinted sweep with vignette': { digest: '9ee4b7efe9fa1fe5adb73e3f966494be5dcf7ae9f3667a3297204c1200e492ac', route: 'plain:backdrop,contact-shadow,product', mainSweepCalls: 2, sweepCalls: 1 },
  'room-like backdrop': { digest: 'f3d8165cae57de42118451e33d63f37c24840c47f9dd0ca6a1aa4fde19f4b4fe', route: 'no-frame-facts:floor,wall', mainSweepCalls: 0, sweepCalls: 0 },
  'alpha cutout': { digest: '27a1b93fbeea4693bd1cc821da0eed10dfc38393ea78ec0c450764ef1fc197ec', route: 'source-alpha:backdrop,contact-shadow,product', mainSweepCalls: 0, sweepCalls: 0 },
  'refractive subject': { digest: 'f27ff2fae514c01c84969f88ff4027a432466647e97b25d56dcb5fe1b2a70e16', route: 'glass:backdrop,contact-shadow,interior-hole,product', mainSweepCalls: 1, sweepCalls: 1 },
  // The sweep here is measured inside the plain cutout itself (uncounted); main's builder measured it again.
  'product touching the frame': { digest: '5ec5caecf9c7b3898db886160bf57de8665df4d2c8ceea2da91871f1f1047ab9', route: 'plain:backdrop,contact-shadow,product', mainSweepCalls: 1, sweepCalls: 0 },
};

describe('tier-0 scene model measures the studio sweep once', () => {
  beforeEach(() => { sweepCalls.count = 0; });

  it('calls estimateStudioSweepField once for one tier-0 build of a plain-sweep scene', () => {
    const model = build('white sweep');
    expect(model).not.toBeNull();
    expect(model!.geometry.backdropRgb).not.toBeNull();
    expect(sweepCalls.count).toBe(1);
  });

  it.each(Object.keys(SCENES))('builds a model identical to main on the %s scene', async name => {
    const model = build(name)!;
    const facts = { digest: digest(model), route: routeOf(model) };
    if (process.env.TIER0_SWEEP_DUMP) (await import('node:fs')).writeFileSync(`${process.env.TIER0_SWEEP_DUMP}/${name}.json`, JSON.stringify(canonical(project(model)), null, 1));
    if (process.env.TIER0_SWEEP_PRINT) console.log(JSON.stringify({ [name]: { ...facts, sweepCalls: sweepCalls.count } }));
    expect({ ...facts, sweepCalls: sweepCalls.count })
      .toStrictEqual({ digest: MAIN[name]?.digest, route: MAIN[name]?.route, sweepCalls: MAIN[name]?.sweepCalls });
  });
});

describe('corner backdrop percentile from per-channel histograms', () => {
  function sortedPercentile(image: { width: number; height: number; data: Uint8Array }, wx: number, wy: number, ww: number, wh: number) {
    const rs: number[] = [], gs: number[] = [], bs: number[] = [];
    for (let ly = 0; ly < wh; ly++) for (let lx = 0; lx < ww; lx++) {
      const p = ((wy + ly) * image.width + wx + lx) * 4;
      if (image.data[p + 3]! < 240) return null;
      rs.push(image.data[p]!); gs.push(image.data[p + 1]!); bs.push(image.data[p + 2]!);
    }
    rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
    return [rs[Math.floor(rs.length * 0.8)]!, gs[Math.floor(gs.length * 0.8)]!, bs[Math.floor(bs.length * 0.8)]!];
  }

  it('equals the sorted 80th percentile on 200 seeded random windows', () => {
    const rand = prng(20261208);
    for (let trial = 0; trial < 200; trial++) {
      const width = 1 + Math.floor(rand() * 60), height = 1 + Math.floor(rand() * 40);
      const data = new Uint8Array(width * height * 4);
      const mode = trial % 4;
      const flat = [Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256)];
      for (let i = 0; i < width * height; i++) {
        for (let c = 0; c < 3; c++) {
          data[i * 4 + c] = mode === 0 ? flat[c]! : mode === 1 ? flat[c]! + (rand() < 0.5 ? 0 : 1) * (flat[c]! < 255 ? 1 : -1)
            : Math.floor(rand() * 256);
        }
        data[i * 4 + 3] = 255;
      }
      const image = { width, height, data };
      const one = trial < 20;
      const ww = one ? 1 : 1 + Math.floor(rand() * width), wh = one ? 1 : 1 + Math.floor(rand() * height);
      const wx = Math.floor(rand() * (width - ww + 1)), wy = Math.floor(rand() * (height - wh + 1));
      const expected = sortedPercentile(image, wx, wy, ww, wh);
      expect(expected).not.toBeNull();
      expect(cornerWindowPercentileRgb(image, wx, wy, ww, wh, 0.8), `trial ${trial}`).toStrictEqual(expected);
    }
  });

  it('returns null when one pixel of the window is under alpha 240', () => {
    const width = 40, height = 20;
    const data = new Uint8Array(width * height * 4).fill(250);
    data[(13 * width + 27) * 4 + 3] = 239;
    expect(cornerWindowPercentileRgb({ width, height, data }, 20, 10, 20, 10, 0.8)).toBeNull();
    expect(cornerWindowPercentileRgb({ width, height, data }, 0, 0, 20, 10, 0.8)).toStrictEqual([250, 250, 250]);
  });
});
