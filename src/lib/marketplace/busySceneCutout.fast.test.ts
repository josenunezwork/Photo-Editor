import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { contrastSubjectCutout } from './contrastSubjectCutout';
import { segmentBusySceneSubject, type SubjectCutoutHint } from './busySceneCutout';

// Frozen-output guard for the busy-scene speed work (e-busyscenefast): every digest below was recorded on the
// code before the speed-up, so any drift in a mask byte or a reported field turns this red. Scenes are larger
// than both working grids (320 and 768 px) so the downscales run, and one subject is reached from one side only.

type Rgb = readonly [number, number, number];

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function canvas(width: number, height: number, seed: number) {
  const data = new Uint8Array(width * height * 4);
  const r = rng(seed);
  const put = (x: number, y: number, rgb: Rgb) => {
    const p = (y * width + x) * 4;
    const n = (r() * 7) | 0;
    data[p] = Math.min(255, rgb[0] + n);
    data[p + 1] = Math.min(255, rgb[1] + n);
    data[p + 2] = Math.min(255, rgb[2] + n);
    data[p + 3] = 255;
  };
  const box = (x0: number, y0: number, x1: number, y1: number, rgb: Rgb) => {
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y += 1) for (let x = Math.max(0, x0); x < Math.min(width, x1); x += 1) put(x, y, rgb);
  };
  const disc = (cx: number, cy: number, rx: number, ry: number, rgb: Rgb) => {
    for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(height - 1, Math.ceil(cy + ry)); y += 1) {
      for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(width - 1, Math.ceil(cx + rx)); x += 1) {
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) put(x, y, rgb);
      }
    }
  };
  return { width, height, data, box, disc };
}

type Scene = ReturnType<typeof canvas>;

function plaid(scene: Scene): void {
  for (let y = 0; y < scene.height; y += 1) {
    for (let x = 0; x < scene.width; x += 1) {
      const tx = Math.floor(x / 60);
      const ty = Math.floor(y / 60);
      const stripe = x % 60 < 7 || y % 60 < 7;
      const k = (tx + ty) % 3;
      scene.box(x, y, x + 1, y + 1, stripe ? [228, 224, 226] : k === 0 ? [196, 26, 48] : k === 1 ? [28, 56, 152] : [118, 24, 68]);
    }
  }
}

function shelf(scene: Scene): void {
  const { width, height } = scene;
  scene.box(0, 0, width, height, [44, 38, 34]);
  scene.box(0, 0, width, 90, [86, 68, 48]);
  scene.box(0, 380, width, 420, [164, 148, 122]);
  scene.box(0, 760, width, 800, [152, 138, 112]);
  for (let x = 20; x < width - 60; x += 160) scene.box(x, 388, x + 80, 412, [215, 198, 72]);
}

interface Case {
  readonly name: string;
  readonly build: () => Scene;
  readonly hint?: SubjectCutoutHint;
}

const W = 1200;
const H = 900;

const CASES: readonly Case[] = [
  { name: 'plaid-central-product', build: () => { const s = canvas(W, H, 1); plaid(s); s.disc(600, 470, 190, 230, [236, 214, 120]); s.box(560, 300, 640, 360, [40, 120, 60]); return s; } },
  { name: 'shelf-three-products', build: () => { const s = canvas(W, H, 2); shelf(s); s.box(180, 430, 360, 750, [200, 60, 40]); s.box(520, 430, 700, 750, [40, 160, 200]); s.box(860, 430, 1040, 750, [210, 190, 60]); return s; } },
  { name: 'clutter-one-salient', build: () => { const s = canvas(W, H, 3); s.box(0, 0, W, H, [120, 110, 96]); s.box(0, 0, 220, 260, [60, 90, 140]); s.box(1000, 640, W, H, [150, 70, 60]); s.disc(610, 450, 230, 260, [232, 228, 210]); s.disc(610, 450, 120, 140, [180, 40, 50]); return s; } },
  // The subject enters from the left frame edge only: left-border seeds land on it, the other three sides do not.
  { name: 'one-side-touch-left', build: () => { const s = canvas(W, H, 4); for (let y = 0; y < H; y += 1) s.box(0, y, W, y + 1, [70 + ((y / 9) | 0) % 40, 92, 120 - ((y / 13) | 0) % 30]); s.box(0, 330, 520, 590, [226, 180, 52]); s.disc(560, 460, 140, 170, [226, 180, 52]); s.box(820, 120, 1080, 260, [30, 30, 30]); return s; } },
  { name: 'matched-pair-studio', build: () => { const s = canvas(W, H, 5); s.box(0, 0, W, H, [238, 238, 236]); s.box(250, 300, 480, 640, [40, 70, 160]); s.box(720, 300, 950, 640, [42, 72, 162]); return s; } },
  { name: 'random-blocks', build: () => { const s = canvas(W, H, 6); const r = rng(66); s.box(0, 0, W, H, [90, 140, 90]); for (let k = 0; k < 30; k += 1) { const x0 = (r() * W) | 0, y0 = (r() * H) | 0; s.box(x0, y0, x0 + ((r() * 300) | 0), y0 + ((r() * 240) | 0), [(r() * 255) | 0, (r() * 255) | 0, (r() * 255) | 0]); } s.disc(600, 450, 200, 220, [250, 250, 250]); return s; } },
  { name: 'shelf-point-hint', build: () => { const s = canvas(W, H, 2); shelf(s); s.box(180, 430, 360, 750, [200, 60, 40]); s.box(520, 430, 700, 750, [40, 160, 200]); s.box(860, 430, 1040, 750, [210, 190, 60]); return s; }, hint: { point: { x: 610 / W, y: 590 / H } } },
  {
    name: 'shelf-region-hint',
    build: () => { const s = canvas(W, H, 2); shelf(s); s.box(180, 430, 360, 750, [200, 60, 40]); s.box(520, 430, 700, 750, [40, 160, 200]); s.box(860, 430, 1040, 750, [210, 190, 60]); return s; },
    hint: (() => { const m = new Uint8Array(120 * 90); for (let y = 38; y < 80; y += 1) for (let x = 47; x < 75; x += 1) m[y * 120 + x] = 255; return { regionMask: m, regionWidth: 120, regionHeight: 90 }; })(),
  },
];

function digest(value: object | null): string {
  const hash = createHash('sha256');
  if (value && 'alpha' in value && value.alpha instanceof Uint8Array) {
    hash.update(value.alpha);
    const { alpha: _alpha, ...rest } = value;
    hash.update(JSON.stringify(rest));
  } else {
    hash.update(JSON.stringify(value));
  }
  return hash.digest('hex').slice(0, 24);
}

const FROZEN: Record<string, { readonly status: string; readonly segment: string; readonly contrast: string }> = {
  'plaid-central-product': { status: 'cutout', segment: '55d80cc6cbfdbf7a489d6d6d', contrast: 'fb4c6edb0f750e68abb3b331' },
  'shelf-three-products': { status: 'ambiguous', segment: '81c4cf25d6b589e84e49d441', contrast: '2c18f7935e8c3fb3ce2f166b' },
  'clutter-one-salient': { status: 'cutout', segment: 'c26e88f61761f258704ab6e0', contrast: 'bf3bcd4894c8635ad81f1e14' },
  'one-side-touch-left': { status: 'cutout', segment: '99d31fb408b5e2ac7f706324', contrast: '74234e98afe7498fb5daf1f3' },
  'matched-pair-studio': { status: 'cutout', segment: '34cc51647a8c18c39a642da7', contrast: '64a111bec5c1a9a99620401b' },
  'random-blocks': { status: 'ambiguous', segment: '8886c892c4127bb496c4adcd', contrast: 'bc2b9111f40f96a5b0b9a14f' },
  'shelf-point-hint': { status: 'cutout', segment: 'fe3aab1e153680ed052f0a30', contrast: '2c18f7935e8c3fb3ce2f166b' },
  'shelf-region-hint': { status: 'cutout', segment: 'feae9069390323c88bb0b395', contrast: '2c18f7935e8c3fb3ce2f166b' },
};

describe('busy-scene speed-up keeps every output byte', () => {
  for (const c of CASES) {
    it(`${c.name}: segmentBusySceneSubject and contrastSubjectCutout match the frozen digests`, () => {
      const scene = c.build();
      const source = { width: scene.width, height: scene.height, data: scene.data };
      const result = segmentBusySceneSubject(source, null, c.hint);
      const contrast = contrastSubjectCutout(source);
      const got = { status: result ? result.status : 'null', segment: digest(result), contrast: digest(contrast) };
      expect(got).toEqual(FROZEN[c.name]);
    });
  }

  it('refuses a raster with one translucent pixel and reads an unaligned view the same as an aligned one', () => {
    const scene = CASES[0]!.build();
    const translucent = scene.data.slice();
    translucent[(450 * W + 600) * 4 + 3] = 254;
    expect(segmentBusySceneSubject({ width: W, height: H, data: translucent })).toBeNull();
    expect(contrastSubjectCutout({ width: W, height: H, data: translucent })).toBeNull();
    // A view at byte offset 1 cannot take the 32-bit word path; it must give the frozen bytes too.
    const shifted = new Uint8Array(scene.data.length + 1);
    shifted.set(scene.data, 1);
    const view = shifted.subarray(1);
    expect(view.byteOffset % 4).toBe(1);
    const result = segmentBusySceneSubject({ width: W, height: H, data: view });
    expect(digest(result)).toBe(FROZEN['plaid-central-product']!.segment);
    const shiftedTranslucent = new Uint8Array(translucent.length + 1);
    shiftedTranslucent.set(translucent, 1);
    expect(segmentBusySceneSubject({ width: W, height: H, data: shiftedTranslucent.subarray(1) })).toBeNull();
  });
});
