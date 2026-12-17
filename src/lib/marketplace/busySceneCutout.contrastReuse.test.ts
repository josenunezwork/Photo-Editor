import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import { contrastSubjectCutout } from './contrastSubjectCutout';
import { segmentBusySceneSubject } from './busySceneCutout';

// e-busycontrast: deriveClassicalSubject hands its contrast candidate to segmentBusySceneSubject, which reuses it
// only for the very raster object it was measured on with no model alpha. Every result below must match the bytes
// recorded on the code before the reuse, and contrastSubjectCutout must run once per busy photo, not twice.

const calls = vi.hoisted(() => ({ contrast: 0 }));
vi.mock('./contrastSubjectCutout', async original => {
  const real = await original<typeof import('./contrastSubjectCutout')>();
  return {
    ...real,
    contrastSubjectCutout: (...args: Parameters<typeof real.contrastSubjectCutout>) => {
      calls.contrast += 1;
      return real.contrastSubjectCutout(...args);
    },
  };
});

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
      const stripe = x % 60 < 7 || y % 60 < 7;
      const k = (Math.floor(x / 60) + Math.floor(y / 60)) % 3;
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

const W = 1200;
const H = 900;

const SCENES: Record<string, () => Scene> = {
  'plaid-central-product': () => { const s = canvas(W, H, 1); plaid(s); s.disc(600, 470, 190, 230, [236, 214, 120]); s.box(560, 300, 640, 360, [40, 120, 60]); return s; },
  'shelf-three-products': () => { const s = canvas(W, H, 2); shelf(s); s.box(180, 430, 360, 750, [200, 60, 40]); s.box(520, 430, 700, 750, [40, 160, 200]); s.box(860, 430, 1040, 750, [210, 190, 60]); return s; },
  'clutter-one-salient': () => { const s = canvas(W, H, 3); s.box(0, 0, W, H, [120, 110, 96]); s.box(0, 0, 220, 260, [60, 90, 140]); s.box(1000, 640, W, H, [150, 70, 60]); s.disc(610, 450, 230, 260, [232, 228, 210]); s.disc(610, 450, 120, 140, [180, 40, 50]); return s; },
  'one-side-touch-left': () => { const s = canvas(W, H, 4); for (let y = 0; y < H; y += 1) s.box(0, y, W, y + 1, [70 + ((y / 9) | 0) % 40, 92, 120 - ((y / 13) | 0) % 30]); s.box(0, 330, 520, 590, [226, 180, 52]); s.disc(560, 460, 140, 170, [226, 180, 52]); s.box(820, 120, 1080, 260, [30, 30, 30]); return s; },
  'matched-pair-studio': () => { const s = canvas(W, H, 5); s.box(0, 0, W, H, [238, 238, 236]); s.box(250, 300, 480, 640, [40, 70, 160]); s.box(720, 300, 950, 640, [42, 72, 162]); return s; },
  'random-blocks': () => { const s = canvas(W, H, 6); const r = rng(66); s.box(0, 0, W, H, [90, 140, 90]); for (let k = 0; k < 30; k += 1) { const x0 = (r() * W) | 0, y0 = (r() * H) | 0; s.box(x0, y0, x0 + ((r() * 300) | 0), y0 + ((r() * 240) | 0), [(r() * 255) | 0, (r() * 255) | 0, (r() * 255) | 0]); } s.disc(600, 450, 200, 220, [250, 250, 250]); return s; },
};

function digest(value: object | null | undefined): string {
  const hash = createHash('sha256');
  if (value && 'alpha' in value && value.alpha instanceof Uint8Array) {
    hash.update(value.alpha);
    const { alpha: _alpha, ...rest } = value;
    hash.update(JSON.stringify(rest));
  } else {
    hash.update(JSON.stringify(value ?? null));
  }
  return hash.digest('hex').slice(0, 24);
}

function buffer(name: string) {
  const s = SCENES[name]!();
  return { width: s.width, height: s.height, data: s.data };
}

// Recorded on main (df9de8e64d) before the reuse: segmentBusySceneSubject(source) with no candidate.
const FROZEN_SEGMENT: Record<string, string> = {
  'plaid-central-product': '55d80cc6cbfdbf7a489d6d6d',
  'shelf-three-products': '81c4cf25d6b589e84e49d441',
  'clutter-one-salient': 'c26e88f61761f258704ab6e0',
  'one-side-touch-left': '99d31fb408b5e2ac7f706324',
  'matched-pair-studio': '34cc51647a8c18c39a642da7',
  'random-blocks': '8886c892c4127bb496c4adcd',
};
// Recorded on main: deriveClassicalSubject on the RGBA source (route, busy flag, working alpha, evidence).
const FROZEN_CLASSICAL: Record<string, { readonly busy: boolean; readonly digest: string }> = {
  'plaid-central-product': { busy: true, digest: 'ab24f51f031faef69fced327' },
  'shelf-three-products': { busy: true, digest: '5ed2788d909aa83eaf7fbaf8' },
  'clutter-one-salient': { busy: false, digest: 'a75e9e451a59f7baa8e7f700' },
  'one-side-touch-left': { busy: true, digest: '01f67c0474e3a9fcece8fb5b' },
  'matched-pair-studio': { busy: false, digest: '6ae27ce3d0dbd58a76b520c0' },
  'random-blocks': { busy: true, digest: '5ed2788d909aa83eaf7fbaf8' },
};

beforeEach(() => { calls.contrast = 0; });

describe('segmentBusySceneSubject reuses only a candidate measured on the same raster', () => {
  for (const name of Object.keys(SCENES)) {
    it(`${name}: same bytes with and without the passed candidate; contrast runs once`, () => {
      const source = buffer(name);
      const plain = segmentBusySceneSubject(source);
      console.log(`[contrastReuse] segment ${name} digest=${digest(plain)}`);
      calls.contrast = 0;
      const cutout = contrastSubjectCutout(source);
      const reused = segmentBusySceneSubject(source, null, undefined, { source, cutout });
      expect(calls.contrast).toBe(1);
      expect(digest(reused)).toBe(digest(plain));
      expect(digest(plain)).toBe(FROZEN_SEGMENT[name]);
    });
  }

  it('ignores a candidate from a different raster or under a model alpha', () => {
    const pair = buffer('matched-pair-studio');
    const other = buffer('plaid-central-product');
    const otherCutout = contrastSubjectCutout(other);
    const pairPlain = segmentBusySceneSubject(pair);
    // A candidate measured on another raster must not steer this one (a mutant that drops the identity check is red here).
    calls.contrast = 0;
    expect(digest(segmentBusySceneSubject(pair, null, undefined, { source: other, cutout: otherCutout }))).toBe(digest(pairPlain));
    expect(calls.contrast).toBe(1);
    // Same pixels in a different buffer object are not "provably the same": recompute.
    const copy = { width: pair.width, height: pair.height, data: pair.data.slice() };
    calls.contrast = 0;
    expect(digest(segmentBusySceneSubject(copy, null, undefined, { source: pair, cutout: contrastSubjectCutout(pair) }))).toBe(digest(pairPlain));
    expect(calls.contrast).toBe(2);
    // A model alpha changes what contrastSubjectCutout measures: the no-alpha candidate is never reused there.
    const modelAlpha = new Uint8Array(pair.width * pair.height);
    const withAlpha = segmentBusySceneSubject(pair, modelAlpha);
    calls.contrast = 0;
    expect(digest(segmentBusySceneSubject(pair, modelAlpha, undefined, { source: pair, cutout: otherCutout }))).toBe(digest(withAlpha));
    expect(calls.contrast).toBe(1);
  });
});

describe('deriveClassicalSubject measures the contrast candidate once per busy photo', () => {
  for (const name of Object.keys(SCENES)) {
    it(`${name}: frozen output; one contrastSubjectCutout call`, () => {
      const s = buffer(name);
      const source = { width: s.width, height: s.height, rgba: s.data };
      calls.contrast = 0;
      const got = deriveClassicalSubject(source);
      const count = calls.contrast;
      const reading = { busy: got.busy, digest: digest({ alpha: got.workingAlpha ?? new Uint8Array(0), evidence: got.evidence, quietBusy: got.quietBusy ?? false }) };
      console.log(`[contrastReuse] ${name} busy=${got.busy} contrastCalls=${count} digest=${reading.digest}`);
      expect(reading).toEqual(FROZEN_CLASSICAL[name]);
      if (got.busy) expect(count).toBe(1);
    });
  }
});
