import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { measureCpuMs } from '@/test/cpuBudget';
import { measureRemovalCollateralDraft } from './removalCollateralDraft';

// Synthetic, deterministic scenes: a removal zone (x 100..399, y 180..339) on wood grain with a pale cable bar as the
// soft-zone core. Pixel writers fill the source and reply; the reply equals the source outside the zone.
const W = 512, H = 512, P = W * H;
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

// Precompute shared 512x512 ground buffers once at module scope so tests clone via Uint8Array.from instead of
// recomputing trig/grain and allocating short-lived RGB arrays per pixel.
const WOOD_BASE = new Uint8Array(P * 4);
const GREY_BASE = new Uint8Array(P * 4);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x, at = i * 4;
    const hash = ((x * 73856093) ^ (y * 19349663)) >>> 0;
    const g = 28 * Math.sin(y / 3 + Math.sin(x / 40) * 2) + (hash % 31) - 15;
    WOOD_BASE[at] = clamp(120 + g);
    WOOD_BASE[at + 1] = clamp(72 + g * 0.6);
    WOOD_BASE[at + 2] = clamp(40 + g * 0.3);
    WOOD_BASE[at + 3] = 255;
    const gv = clamp(150 + g / 4);
    GREY_BASE[at] = gv;
    GREY_BASE[at + 1] = gv;
    GREY_BASE[at + 2] = gv;
    GREY_BASE[at + 3] = 255;
  }
}

const WOOD_BASE_SHA256 = '0466ce019e635538aa8b1bd1888644b6ff671d296b199bd9679eb2256befe999';

const putRgb = (buf: Uint8Array, at: number, r: number, g: number, b: number) => {
  buf[at] = r; buf[at + 1] = g; buf[at + 2] = b; buf[at + 3] = 255;
};
const copyPx = (from: Uint8Array, to: Uint8Array, at: number) => {
  to[at] = from[at]!; to[at + 1] = from[at + 1]!; to[at + 2] = from[at + 2]!; to[at + 3] = 255;
};
const inZone = (x: number, y: number) => x >= 100 && x < 400 && y >= 180 && y < 340;
const bar = (x: number, y: number) => x >= 150 && x < 330 && y >= 240 && y < 260;
const inCup = (x: number, y: number) => Math.hypot(x - 430, y - 260) < 70;
const putCup = (buf: Uint8Array, at: number, x: number, y: number, light = 1) => {
  putRgb(buf, at, clamp((200 + (x - 430) / 10) * light), clamp((190 + (y - 260) / 10) * light), clamp(172 * light));
};

type PixelWriter = (buf: Uint8Array, at: number, x: number, y: number) => void;

const STANDARD_ZONE = new Uint8Array(P * 4);
const STANDARD_CORE = new Uint8Array(P);
const STANDARD_LOCK_WRITTEN = new Uint8Array(P * 4);
const STANDARD_LOCK_BAR_ONLY = new Uint8Array(P * 4);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x, at = i * 4;
    if (inZone(x, y)) {
      STANDARD_ZONE[at + 3] = 255;
      STANDARD_LOCK_WRITTEN[at + 3] = 255;
      if (bar(x, y)) STANDARD_LOCK_BAR_ONLY[at + 3] = 255;
    }
    if (bar(x, y)) STANDARD_CORE[i] = 255;
  }
}

function measure(
  source: PixelWriter,
  reply: PixelWriter,
  options: { written?: boolean; softZone?: boolean; base?: Uint8Array } = {},
) {
  const src = options.base ? Uint8Array.from(options.base) : new Uint8Array(P * 4);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) source(src, (row + x) * 4, x, y);
  }
  const out = Uint8Array.from(src);
  for (let y = 180; y < 340; y++) {
    const row = y * W;
    for (let x = 100; x < 400; x++) reply(out, (row + x) * 4, x, y);
  }
  const lock = options.written === false ? STANDARD_LOCK_BAR_ONLY : STANDARD_LOCK_WRITTEN;
  const before = [Uint8Array.from(src), Uint8Array.from(out)];
  const report = measureRemovalCollateralDraft(
    src, out, STANDARD_ZONE, lock, W, H,
    options.softZone === false ? null : { core: STANDARD_CORE, protectedPixels: new Uint8Array(P) },
  );
  // Byte comparison: toEqual walks a 1 MiB typed array element by element (about 2.8 s each, most of this file's time).
  expect(Buffer.compare(src, before[0]!)).toBe(0);
  expect(Buffer.compare(out, before[1]!)).toBe(0);
  return report;
}

const cupSource: PixelWriter = (buf, at, x, y) => {
  if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
  else if (inCup(x, y)) putCup(buf, at, x, y);
};

// These tests are long synchronous pixel loops: give the worker's event loop a turn between them, or the runner's
// task updates time out on a loaded machine and the run exits non-zero with every test green.
afterEach(() => new Promise<void>(resolve => { setImmediate(resolve); }));

describe('measureRemovalCollateralDraft', () => {
  it('pins the precomputed wood base buffer to the exact original pixel formula', () => {
    expect(createHash('sha256').update(WOOD_BASE).digest('hex')).toBe(WOOD_BASE_SHA256);
  });

  it('refuses the cup the zone cuts when the reply repaints it in the wood colour', () => {
    const report = measure(cupSource, (buf, at, x, y) => {
      if (inCup(x, y)) putRgb(buf, at, 120, 72, 40);
      else copyPx(WOOD_BASE, buf, at);
    }, { base: WOOD_BASE });
    expect(report).not.toBeNull();
    expect(report!.erased).toBe(1);
    expect(report!.regions.find(region => region.erased)!.kind).toBe('recoloured');
  });

  it('measures nothing when the reply keeps the cup and only removes the bar', () => {
    expect(measure(cupSource, (buf, at, x, y) => {
      if (inCup(x, y)) putCup(buf, at, x, y);
      else copyPx(WOOD_BASE, buf, at);
    }, { base: WOOD_BASE })).toBeNull();
  });

  it('a luminance-only change of the cup (a shadow lifted off it) is no loss', () => {
    const shaded: PixelWriter = (buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (inCup(x, y)) putCup(buf, at, x, y, 0.6);
    };
    expect(measure(shaded, (buf, at, x, y) => {
      if (inCup(x, y)) putCup(buf, at, x, y);
      else copyPx(WOOD_BASE, buf, at);
    }, { base: WOOD_BASE })).toBeNull();
  });

  it('judges only written pixels, and does not run without a soft zone', () => {
    const erased: PixelWriter = (buf, at, x, y) => {
      if (inCup(x, y)) putRgb(buf, at, 120, 72, 40);
      else copyPx(WOOD_BASE, buf, at);
    };
    expect(measure(cupSource, erased, { base: WOOD_BASE, written: false })).toBeNull();
    expect(measure(cupSource, erased, { base: WOOD_BASE, softZone: false })).toBeNull();
  });

  // A dark contact strip at the cup's foot, where the cup meets the wood, running past the zone edge.
  const strip = (x: number, y: number) => y >= 330 && y < 345 && x >= 250 && x < 470;
  const footCup = (x: number, y: number) => x >= 360 && x < 480 && y >= 290 && y < 330;
  it('refuses a reply that lifted the contact strip where a kept cup meets the wood', () => {
    const source: PixelWriter = (buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (strip(x, y)) putRgb(buf, at, 12, 9, 6);
      else if (footCup(x, y)) putCup(buf, at, x, y);
    };
    const report = measure(source, (buf, at, x, y) => {
      if (footCup(x, y)) putCup(buf, at, x, y);
      else copyPx(WOOD_BASE, buf, at);
    }, { base: WOOD_BASE });
    expect(report).not.toBeNull();
    expect(report!.regions.find(region => region.erased)?.kind).toBe('contact');
  });

  it('accepts the same dark strip lifted where only wood meets it (a cast shadow, not a contact)', () => {
    const source: PixelWriter = (buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (strip(x, y)) putRgb(buf, at, 12, 9, 6);
    };
    const report = measure(source, (buf, at) => copyPx(WOOD_BASE, buf, at), { base: WOOD_BASE });
    expect(report?.erased ?? 0).toBe(0);
  });

  // Review (sonnet) round 1, finding 5: a 12 MP frame with a phase-shifted stripe zone of 7.7 MP.
  it('bounds the cost on a 12 MP frame (zone box averaged down to 1.6 MP)', { timeout: 60_000 }, () => {
    const w = 4096, h = 3072, p = w * h, src = new Uint8Array(p * 4), out = new Uint8Array(p * 4), zone = new Uint8Array(p * 4), core = new Uint8Array(p);
    for (let y = 0; y < h; y++) {
      const yZone = y > 400 && y < 2600;
      const yCore = yZone && y > 1400 && y < 1450;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = row + x, at = i * 4;
        const z = yZone && x > 300 && x < 3800;
        const srcRed = Math.floor(x / 12) % 2 !== 0;
        const sr = srcRed ? 200 : 235, sg = srcRed ? 60 : 215, sb = srcRed ? 60 : 180;
        src[at] = sr; src[at + 1] = sg; src[at + 2] = sb; src[at + 3] = 255;
        if (z) {
          const outRed = Math.floor((x + 6) / 12) % 2 !== 0;
          out[at] = outRed ? 200 : 235; out[at + 1] = outRed ? 60 : 215; out[at + 2] = outRed ? 60 : 180; out[at + 3] = 255;
          zone[at + 3] = 255;
          if (yCore && x < 3000) core[i] = 255;
        } else {
          out[at] = sr; out[at + 1] = sg; out[at + 2] = sb; out[at + 3] = 255;
        }
      }
    }
    const softZone = { core, protectedPixels: new Uint8Array(p) };
    // Thread CPU time, best of two: synchronous single-threaded work without OS scheduling jitter under load.
    let elapsed = Infinity;
    let report = null as ReturnType<typeof measureRemovalCollateralDraft> | null;
    for (let run = 0; run < 2; run++) {
      const measured = measureCpuMs(() => measureRemovalCollateralDraft(src, out, zone, zone, w, h, softZone));
      report = measured.result;
      elapsed = Math.min(elapsed, measured.cpuMs);
    }
    console.log(`12 MP measure: ${Math.round(elapsed)} ms CPU`);
    expect(report?.erased ?? 0).toBe(0);
    expect(elapsed).toBeLessThan(process.env.CI ? 3200 : 2000);
  });
});

// Known limits (module note), pinned so a change in them is seen. Review (sonnet) round 1, findings 2 to 4.
describe('measureRemovalCollateralDraft known limits', () => {
  const inSideCup = (x: number, y: number) => Math.hypot(x - 430, y - 260) < 70;
  for (const [name, base, writeColour] of [
    ['grey cup on a grey counter', GREY_BASE, (buf: Uint8Array, at: number, x: number, y: number) =>
      putRgb(buf, at, Math.round(210 + (x - 430) / 10), Math.round(210 + (y - 260) / 10), 210)],
    ['black bowl on wood', WOOD_BASE, (buf: Uint8Array, at: number) => putRgb(buf, at, 16, 14, 14)],
  ] as const) {
    it(`does not protect a ${name} (brightness-only or dark neighbour)`, () => {
      const report = measure((buf, at, x, y) => {
        if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
        else if (inSideCup(x, y)) writeColour(buf, at, x, y);
      }, (buf, at) => copyPx(base, buf, at), { base });
      expect(report?.erased ?? 0).toBe(0);
    });
  }

  it('refuses a near-black target shadow lifted where it touches a kept mat (read as the mat\'s contact strip)', () => {
    const mat = (x: number, y: number) => x >= 380 && y >= 150 && y < 400, strip = (x: number, y: number) => x >= 340 && x < 380 && y >= 150 && y < 400;
    const report = measure((buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (mat(x, y)) putRgb(buf, at, 200, 190, 172);
      else if (strip(x, y)) putRgb(buf, at, 12, 9, 6);
    }, (buf, at, x, y) => {
      if (mat(x, y)) putRgb(buf, at, 200, 190, 172);
      else copyPx(WOOD_BASE, buf, at);
    }, { base: WOOD_BASE });
    expect(report?.regions.find(region => region.erased)?.kind).toBe('contact');
  });

  it('refuses a strong sun stripe (+80) the reply removes (read as a recoloured piece)', () => {
    const stripe = (x: number, y: number) => Math.abs(y - 200 - (x - 100) * 0.3) < 14;
    const report = measure((buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (stripe(x, y)) putRgb(buf, at, clamp(WOOD_BASE[at]! + 80), clamp(WOOD_BASE[at + 1]! + 80), clamp(WOOD_BASE[at + 2]! + 80));
    }, (buf, at) => copyPx(WOOD_BASE, buf, at), { base: WOOD_BASE });
    expect(report?.regions.find(region => region.erased)?.kind).toBe('recoloured');
  });
});

// Review (fable) round 2, third pass: a neighbour that shares a colour with a banded ground. Horizontal bands 32 px high
// (period 64), red and a pale colour; a cup within 0.2 of the pale colour, cut by the zone's right edge.
describe('measureRemovalCollateralDraft neighbour sharing a colour with a banded ground', () => {
  const putBand = (buf: Uint8Array, at: number, y: number, pale: readonly [number, number, number], shift: number) => {
    if (Math.floor((y + shift) / 32) % 2 !== 0) putRgb(buf, at, 200, 60, 60);
    else putRgb(buf, at, pale[0], pale[1], pale[2]);
  };
  for (const [name, pale, colour] of [
    ['pale cup on red and beige bands', [235, 215, 180] as const, [200, 190, 172] as const],
    ['white mug on red and white bands', [228, 226, 220] as const, [240, 238, 232] as const],
    ['cream cup on red and beige bands', [235, 215, 180] as const, [225, 200, 150] as const],
  ] as const) {
    const source: PixelWriter = (buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (inCup(x, y)) putRgb(buf, at, colour[0], colour[1], colour[2]);
      else putBand(buf, at, y, pale, 0);
    };
    const bands = (shift: number): PixelWriter => (buf, at, _x, y) => putBand(buf, at, y, pale, shift);
    for (const shift of [0, 8]) {
      it(`refuses the ${name} erased, the bands ${shift} px out of phase`, () => {
        expect(measure(source, bands(shift))?.erased ?? 0).toBeGreaterThanOrEqual(1);
      });
    }
    it(`known limit: does not protect the ${name} erased with the bands a quarter period (16 px) out of phase`, () => {
      const report = measure(source, bands(16));
      expect(report?.erased).toBe(0);
      // The piece over the cup's footprint is read as moved: the shifted band holds its colour and puts it on new pixels.
      expect(report!.regions.filter(region => region.continuesOut >= 256 && region.held >= 0.25 && region.moved >= 0.25).length).toBeGreaterThanOrEqual(3);
    });
    // The whole window, on this check alone: 1 = erasure refused, 0 = let through. It runs from a quarter to just over
    // half a period (16 to 36 px of 64), exact inversion (32 px) included, with a second narrow gap at 5 px.
    it(`known limit: does not protect the ${name} erased from a quarter to just over half a period out of phase, or at 5 px`, { timeout: 60_000 }, () => {
      const seen = [2, 5, 12, 16, 24, 32, 36, 40, 48].map(shift => `${shift}:${Math.min(1, measure(source, bands(shift))?.erased ?? 0)}`).join(' ');
      expect(seen).toBe('2:1 5:0 12:1 16:0 24:0 32:0 36:0 40:1 48:1');
    });
    // A fix of the limit above must flip this one too: the reply is right and is refused (one paid reply, no wrong pixel).
    it(`known limit: refuses the ${name} kept with the bands a quarter period out of phase (the edge band reads as erased)`, () => {
      expect(measure(source, (buf, at, x, y) => {
        if (inCup(x, y)) putRgb(buf, at, colour[0], colour[1], colour[2]);
        else putBand(buf, at, y, pale, 16);
      })?.erased).toBe(1);
    });
  }
});

// Review (fable) round 2: the measure itself refuses these (the composer test covers them end to end).
describe('measureRemovalCollateralDraft per-piece judgement', () => {
  const mat = (x: number, y: number) => x >= 352 && y >= 120 && y < 420;
  const matScene: PixelWriter = (buf, at, x, y) => {
    if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
    else if (mat(x, y)) putRgb(buf, at, 200, 190, 172);
  };
  for (const [from, to] of [[352, 400], [360, 388], [370, 386], [372, 386], [374, 386]] as const) {
    it(`refuses a strip x ${from}..${to - 1} bitten out of a kept mat (its colour is put nowhere new)`, () => {
      const bite = (x: number, y: number) => x >= from && x < to && y >= 200 && y < 320;
      expect(measure(matScene, (buf, at, x, y) => {
        if (mat(x, y) && !bite(x, y)) putRgb(buf, at, 200, 190, 172);
        else copyPx(WOOD_BASE, buf, at);
      }, { base: WOOD_BASE })?.erased ?? 0).toBeGreaterThanOrEqual(1);
    });
  }
  const crumb = (x: number, y: number) => y >= 300 && y < 320 && x >= 120 && x < 260 && Math.floor((x - 120) / 20) % 2 === 0;
  it('refuses a pale cup erased beside four erased crumbs', () => {
    expect(measure((buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (inCup(x, y)) putCup(buf, at, x, y);
      else if (crumb(x, y)) putRgb(buf, at, 70, 110, 60);
    }, (buf, at) => copyPx(WOOD_BASE, buf, at), { base: WOOD_BASE })?.erased ?? 0).toBeGreaterThanOrEqual(1);
  });
});

// Review (fable) round 2, finding 2: on a large frame the right and bottom frame edges count whatever the box's width.
describe('measureRemovalCollateralDraft large-frame edges', () => {
  function big(w: number, zx0: number, cupX: number, edge: 'left' | 'right') {
    const h = 3000, p = w * h, src = new Uint8Array(p * 4), out = new Uint8Array(p * 4), zone = new Uint8Array(p * 4), core = new Uint8Array(p);
    const zx1 = edge === 'left' ? 2200 : w;
    const barX0 = edge === 'right' ? zx0 + 300 : zx0 + 600;
    const barX1 = edge === 'right' ? zx1 - 600 : zx1 - 300;
    for (let y = 0; y < h; y++) {
      const yZone = y >= 600 && y < 2000;
      const yBar = y >= 1280 && y < 1330;
      const dy = y - 1300, dy2 = dy * dy;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = row + x, at = i * 4;
        const z = yZone && x >= zx0 && x < zx1;
        const isBar = yBar && x >= barX0 && x < barX1;
        let sr = 120, sg = 72, sb = 40;
        if (isBar) { sr = 232; sg = 230; sb = 226; }
        else {
          const dx = x - cupX;
          if (dx * dx + dy2 < 90_000) { sr = 200; sg = 190; sb = 172; }
        }
        src[at] = sr; src[at + 1] = sg; src[at + 2] = sb; src[at + 3] = 255;
        if (z) {
          out[at] = 120; out[at + 1] = 72; out[at + 2] = 40; out[at + 3] = 255;
          zone[at + 3] = 255;
        } else {
          out[at] = sr; out[at + 1] = sg; out[at + 2] = sb; out[at + 3] = 255;
        }
        if (isBar) core[i] = 255;
      }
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
