import { afterEach, describe, expect, it } from 'vitest';
import { measureRemovalCollateralDraft } from './removalCollateralDraft';

// Synthetic, deterministic scenes: a removal zone (x 100..399, y 180..339) on wood grain with a pale cable bar as the
// soft-zone core. Pixel functions give the source and the reply; the reply equals the source outside the zone.
const W = 512, H = 512, P = W * H;
const grain = (x: number, y: number) => {
  const hash = ((x * 73856093) ^ (y * 19349663)) >>> 0;
  return 28 * Math.sin(y / 3 + Math.sin(x / 40) * 2) + (hash % 31) - 15;
};
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const wood = (x: number, y: number, light = 1) => { const g = grain(x, y); return [120 + g, 72 + g * 0.6, 40 + g * 0.3].map(v => clamp(v * light)); };
const inZone = (x: number, y: number) => x >= 100 && x < 400 && y >= 180 && y < 340;
const bar = (x: number, y: number) => x >= 150 && x < 330 && y >= 240 && y < 260;
const inCup = (x: number, y: number) => Math.hypot(x - 430, y - 260) < 70;
const cup = (x: number, y: number, light = 1) => [200 + (x - 430) / 10, 190 + (y - 260) / 10, 172].map(v => clamp(v * light));

function measure(source: (x: number, y: number) => number[], reply: (x: number, y: number) => number[], options: { written?: boolean; softZone?: boolean } = {}) {
  const src = new Uint8Array(P * 4), out = new Uint8Array(P * 4), zone = new Uint8Array(P * 4), lock = new Uint8Array(P * 4), core = new Uint8Array(P);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, at = i * 4, colour = source(x, y);
    src.set([...colour, 255], at);
    out.set([...(inZone(x, y) ? reply(x, y) : colour), 255], at);
    if (inZone(x, y)) { zone[at + 3] = 255; if (options.written !== false || bar(x, y)) lock[at + 3] = 255; }
    if (bar(x, y)) core[i] = 255;
  }
  const before = [Uint8Array.from(src), Uint8Array.from(out)];
  const report = measureRemovalCollateralDraft(src, out, zone, lock, W, H, options.softZone === false ? null : { core, protectedPixels: new Uint8Array(P) });
  // Byte comparison: toEqual walks a 1 MiB typed array element by element (about 2.8 s each, most of this file's time).
  expect(Buffer.compare(src, before[0]!)).toBe(0);
  expect(Buffer.compare(out, before[1]!)).toBe(0);
  return report;
}

const cupSource = (x: number, y: number) => bar(x, y) ? [232, 230, 226] : inCup(x, y) ? cup(x, y) : wood(x, y);

// These tests are long synchronous pixel loops: give the worker's event loop a turn between them, or the runner's
// task updates time out on a loaded machine and the run exits non-zero with every test green.
afterEach(() => new Promise<void>(resolve => { setImmediate(resolve); }));

describe('measureRemovalCollateralDraft', () => {
  it('refuses the cup the zone cuts when the reply repaints it in the wood colour', () => {
    const report = measure(cupSource, (x, y) => inCup(x, y) ? [120, 72, 40] : wood(x, y));
    expect(report).not.toBeNull();
    expect(report!.erased).toBe(1);
    expect(report!.regions.find(region => region.erased)!.kind).toBe('recoloured');
  });

  it('measures nothing when the reply keeps the cup and only removes the bar', () => {
    expect(measure(cupSource, (x, y) => inCup(x, y) ? cup(x, y) : wood(x, y))).toBeNull();
  });

  it('a luminance-only change of the cup (a shadow lifted off it) is no loss', () => {
    const shaded = (x: number, y: number) => bar(x, y) ? [232, 230, 226] : inCup(x, y) ? cup(x, y, 0.6) : wood(x, y);
    expect(measure(shaded, (x, y) => inCup(x, y) ? cup(x, y) : wood(x, y))).toBeNull();
  });

  it('judges only written pixels, and does not run without a soft zone', () => {
    const erased = (x: number, y: number) => inCup(x, y) ? [120, 72, 40] : wood(x, y);
    expect(measure(cupSource, erased, { written: false })).toBeNull();
    expect(measure(cupSource, erased, { softZone: false })).toBeNull();
  });

  // A dark contact strip at the cup's foot, where the cup meets the wood, running past the zone edge.
  const strip = (x: number, y: number) => y >= 330 && y < 345 && x >= 250 && x < 470;
  const footCup = (x: number, y: number) => x >= 360 && x < 480 && y >= 290 && y < 330;
  it('refuses a reply that lifted the contact strip where a kept cup meets the wood', () => {
    const source = (x: number, y: number) => bar(x, y) ? [232, 230, 226] : strip(x, y) ? [12, 9, 6] : footCup(x, y) ? cup(x, y) : wood(x, y);
    const report = measure(source, (x, y) => footCup(x, y) ? cup(x, y) : wood(x, y));
    expect(report).not.toBeNull();
    expect(report!.regions.find(region => region.erased)?.kind).toBe('contact');
  });

  it('accepts the same dark strip lifted where only wood meets it (a cast shadow, not a contact)', () => {
    const source = (x: number, y: number) => bar(x, y) ? [232, 230, 226] : strip(x, y) ? [12, 9, 6] : wood(x, y);
    const report = measure(source, (x, y) => wood(x, y));
    expect(report?.erased ?? 0).toBe(0);
  });

  // Review (sonnet) round 1, finding 5: a 12 MP frame with a phase-shifted stripe zone of 7.7 MP.
  it('bounds the cost on a 12 MP frame (zone box averaged down to 1.6 MP)', { timeout: 60_000 }, () => {
    const w = 4096, h = 3072, p = w * h, src = new Uint8Array(p * 4), out = new Uint8Array(p * 4), zone = new Uint8Array(p * 4), core = new Uint8Array(p);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const at = (y * w + x) * 4, z = x > 300 && x < 3800 && y > 400 && y < 2600;
      src.set([...(Math.floor(x / 12) % 2 ? [200, 60, 60] : [235, 215, 180]), 255], at);
      out.set([...(z ? (Math.floor((x + 6) / 12) % 2 ? [200, 60, 60] : [235, 215, 180]) : src.subarray(at, at + 3)), 255], at);
      if (z) zone[at + 3] = 255;
      if (z && y > 1400 && y < 1450 && x < 3000) core[y * w + x] = 255;
    }
    const started = performance.now();
    const report = measureRemovalCollateralDraft(src, out, zone, zone, w, h, { core, protectedPixels: new Uint8Array(p) });
    const elapsed = performance.now() - started;
    console.log(`12 MP measure: ${Math.round(elapsed)} ms`);
    expect(report?.erased ?? 0).toBe(0);
    expect(elapsed).toBeLessThan(2000);
  });
});

// Known limits (module note), pinned so a change in them is seen. Review (sonnet) round 1, findings 2 to 4.
describe('measureRemovalCollateralDraft known limits', () => {
  const inSideCup = (x: number, y: number) => Math.hypot(x - 430, y - 260) < 70;
  const grey = (x: number, y: number) => [150, 150, 150].map(v => clamp(v + grain(x, y) / 4));
  for (const [name, base, colour] of [
    ['grey cup on a grey counter', grey, (x: number, y: number) => [210 + (x - 430) / 10, 210 + (y - 260) / 10, 210]],
    ['black bowl on wood', wood, () => [16, 14, 14]],
  ] as const) {
    it(`does not protect a ${name} (brightness-only or dark neighbour)`, () => {
      const report = measure((x, y) => bar(x, y) ? [232, 230, 226] : inSideCup(x, y) ? colour(x, y).map(Math.round) : base(x, y), (x, y) => base(x, y));
      expect(report?.erased ?? 0).toBe(0);
    });
  }

  it('refuses a near-black target shadow lifted where it touches a kept mat (read as the mat\'s contact strip)', () => {
    const mat = (x: number, y: number) => x >= 380 && y >= 150 && y < 400, strip = (x: number, y: number) => x >= 340 && x < 380 && y >= 150 && y < 400;
    const report = measure((x, y) => bar(x, y) ? [232, 230, 226] : mat(x, y) ? [200, 190, 172] : strip(x, y) ? [12, 9, 6] : wood(x, y), (x, y) => mat(x, y) ? [200, 190, 172] : wood(x, y));
    expect(report?.regions.find(region => region.erased)?.kind).toBe('contact');
  });

  it('refuses a strong sun stripe (+80) the reply removes (read as a recoloured piece)', () => {
    const stripe = (x: number, y: number) => Math.abs(y - 200 - (x - 100) * 0.3) < 14;
    const report = measure((x, y) => bar(x, y) ? [232, 230, 226] : stripe(x, y) ? wood(x, y).map(v => clamp(v + 80)) : wood(x, y), (x, y) => wood(x, y));
    expect(report?.regions.find(region => region.erased)?.kind).toBe('recoloured');
  });
});

// Review (fable) round 2, third pass: a neighbour that shares a colour with a banded ground. Horizontal bands 32 px high
// (period 64), red and a pale colour; a cup within 0.2 of the pale colour, cut by the zone's right edge.
describe('measureRemovalCollateralDraft neighbour sharing a colour with a banded ground', () => {
  const BAR = [232, 230, 226], RED = [200, 60, 60];
  const bands = (pale: readonly number[], shift: number) => (_x: number, y: number) => (Math.floor((y + shift) / 32) % 2 ? RED : [...pale]);
  for (const [name, pale, colour] of [
    ['pale cup on red and beige bands', [235, 215, 180], [200, 190, 172]],
    ['white mug on red and white bands', [228, 226, 220], [240, 238, 232]],
    ['cream cup on red and beige bands', [235, 215, 180], [225, 200, 150]],
  ] as const) {
    const source = (x: number, y: number) => bar(x, y) ? BAR : inCup(x, y) ? [...colour] : bands(pale, 0)(x, y);
    for (const shift of [0, 8]) {
      it(`refuses the ${name} erased, the bands ${shift} px out of phase`, () => {
        expect(measure(source, bands(pale, shift))?.erased ?? 0).toBeGreaterThanOrEqual(1);
      });
    }
    it(`known limit: does not protect the ${name} erased with the bands a quarter period (16 px) out of phase`, () => {
      const report = measure(source, bands(pale, 16));
      expect(report?.erased).toBe(0);
      // The piece over the cup's footprint is read as moved: the shifted band holds its colour and puts it on new pixels.
      expect(report!.regions.filter(region => region.continuesOut >= 256 && region.held >= 0.25 && region.moved >= 0.25).length).toBeGreaterThanOrEqual(3);
    });
    // The whole window, on this check alone: 1 = erasure refused, 0 = let through. It runs from a quarter to just over
    // half a period (16 to 36 px of 64), exact inversion (32 px) included, with a second narrow gap at 5 px.
    it(`known limit: does not protect the ${name} erased from a quarter to just over half a period out of phase, or at 5 px`, { timeout: 60_000 }, () => {
      const seen = [2, 5, 12, 16, 24, 32, 36, 40, 48].map(shift => `${shift}:${Math.min(1, measure(source, bands(pale, shift))?.erased ?? 0)}`).join(' ');
      expect(seen).toBe('2:1 5:0 12:1 16:0 24:0 32:0 36:0 40:1 48:1');
    });
    // A fix of the limit above must flip this one too: the reply is right and is refused (one paid reply, no wrong pixel).
    it(`known limit: refuses the ${name} kept with the bands a quarter period out of phase (the edge band reads as erased)`, () => {
      expect(measure(source, (x, y) => inCup(x, y) ? [...colour] : bands(pale, 16)(x, y))?.erased).toBe(1);
    });
  }
});

// Review (fable) round 2: the measure itself refuses these (the composer test covers them end to end).
describe('measureRemovalCollateralDraft per-piece judgement', () => {
  const BAR = [232, 230, 226];
  const mat = (x: number, y: number) => x >= 352 && y >= 120 && y < 420;
  const matScene = (x: number, y: number) => bar(x, y) ? BAR : mat(x, y) ? [200, 190, 172] : wood(x, y);
  for (const [from, to] of [[352, 400], [360, 388], [370, 386], [372, 386], [374, 386]] as const) {
    it(`refuses a strip x ${from}..${to - 1} bitten out of a kept mat (its colour is put nowhere new)`, () => {
      const bite = (x: number, y: number) => x >= from && x < to && y >= 200 && y < 320;
      expect(measure(matScene, (x, y) => mat(x, y) && !bite(x, y) ? [200, 190, 172] : wood(x, y))?.erased ?? 0).toBeGreaterThanOrEqual(1);
    });
  }
  const crumb = (x: number, y: number) => y >= 300 && y < 320 && x >= 120 && x < 260 && Math.floor((x - 120) / 20) % 2 === 0;
  it('refuses a pale cup erased beside four erased crumbs', () => {
    expect(measure((x, y) => bar(x, y) ? BAR : inCup(x, y) ? cup(x, y) : crumb(x, y) ? [70, 110, 60] : wood(x, y), (x, y) => wood(x, y))?.erased ?? 0).toBeGreaterThanOrEqual(1);
  });
});

// Review (fable) round 2, finding 2: on a large frame the right and bottom frame edges count whatever the box's width.
describe('measureRemovalCollateralDraft large-frame edges', () => {
  function big(w: number, zx0: number, cupX: number, edge: 'left' | 'right') {
    const h = 3000, p = w * h, src = new Uint8Array(p * 4), out = new Uint8Array(p * 4), zone = new Uint8Array(p * 4), core = new Uint8Array(p);
    const zx1 = edge === 'left' ? 2200 : w;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const at = (y * w + x) * 4, z = x >= zx0 && x < zx1 && y >= 600 && y < 2000;
      const isBar = y >= 1280 && y < 1330 && (edge === 'right' ? x >= zx0 + 300 && x < zx1 - 600 : x >= zx0 + 600 && x < zx1 - 300);
      const s = isBar ? [232, 230, 226] : Math.hypot(x - cupX, y - 1300) < 300 ? [200, 190, 172] : [120, 72, 40];
      src.set([...s, 255], at);
      out.set([...(z ? [120, 72, 40] : s), 255], at);
      if (z) zone[at + 3] = 255;
      if (isBar) core[y * w + x] = 255;
    }
    return measureRemovalCollateralDraft(src, out, zone, zone, w, h, { core, protectedPixels: new Uint8Array(p) });
  }
  for (const [w, zx0] of [[4000, 1800], [4000, 1801], [4001, 1801]] as const) {
    it(`refuses a cup cut by the right frame edge, erased (${w} wide, zone from x ${zx0})`, { timeout: 30_000 }, () => {
      expect(big(w, zx0, w - 1, 'right')?.erased ?? 0).toBeGreaterThanOrEqual(1);
    });
  }
  it('refuses a cup cut by the left frame edge, erased', { timeout: 30_000 }, () => {
    expect(big(4001, 0, 0, 'left')?.erased ?? 0).toBeGreaterThanOrEqual(1);
  });
});

