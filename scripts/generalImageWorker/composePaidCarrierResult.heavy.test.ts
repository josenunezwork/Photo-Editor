import { describe, expect, it, afterEach } from 'vitest';
import { composePaidCarrierResult } from './composePaidCarrierResult';
import { PASTE_ZONE_TOO_COMPLEX } from '@/lib/automation/generalImage/pasteZone';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { CAST, HELD, inside, MARK, scene, SENT, WIDE } from './composePaidCarrierResult.pasteZone.testFixture';

const width = 256, height = 256;
const mask = new Uint8Array(width * height * 4);
for (let y = 96; y < 160; y++) mask.fill(255, (y * width + 96) * 4, (y * width + 160) * 4);

function raster(pixel: (x: number, y: number) => readonly number[]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    data.set(pixel(x, y), (y * width + x) * 4);
  }
  return data;
}

it.each(['clean-plate', 'remove'] as const)(
  'omits the 2 px inward feather for %s so a 4 px stroke at the mask edge leaves no rim, whether or not Poisson runs',
  patchKind => {
    const bg = 160;
    const stroke = 30;
    const contrast = bg - stroke;
    const strokeMask = new Uint8Array(width * height * 4);
    // 4 px wide mask right around a 4 px dark stroke: every in-mask pixel is within 2 px of the edge.
    for (let y = 72; y < 184; y++) {
      for (let x = 124; x < 128; x++) {
        strokeMask[(y * width + x) * 4 + 3] = 255;
      }
    }
    const source = raster((x, y) => {
      // Adversarial dark hardware neighbour touching the left mask edge at x = 123.
      if (x === 123 && y >= 100 && y < 156) return [24, 24, 24, 255];
      if (strokeMask[(y * width + x) * 4 + 3]! > 0) return [stroke, stroke, stroke, 255];
      return [bg, bg, bg, 255];
    });
    // Exact grey clean-plate candidate matching the surround: Poisson does not need to run.
    const cleanCandidate = raster((x, y) => {
      if (x === 123 && y >= 100 && y < 156) return [24, 24, 24, 255];
      return [bg, bg, bg, 255];
    });

    for (const regionalPatch of [undefined, true as const]) {
      const noPoisson = composePaidCarrierResult({
        source: source.slice(),
        frame: cleanCandidate.slice(),
        mask: strokeMask,
        width,
        height,
        target: { source: source.slice(), mask: strokeMask, width, height },
        focus: null,
        fullFrame: true,
        gateMode: 'off',
        targetRects: null,
        ...(regionalPatch ? { regionalPatch } : {}),
        patchKind,
        prompt: 'Rebuild the blank grey plate.',
      });

      expect(noPoisson.measurements.seamBlendDrivenSamples).toBeUndefined();
      expect(noPoisson.measurements.outsideFeatherMaxDelta).toBe(0);
      let maxRetainedContrast = 0;
      for (let y = 72; y < 184; y++) {
        for (let x = 124; x < 128; x++) {
          const off = (y * width + x) * 4;
          const retained = Math.max(
            Math.abs(noPoisson.pixels[off]! - bg),
            Math.abs(noPoisson.pixels[off + 1]! - bg),
            Math.abs(noPoisson.pixels[off + 2]! - bg),
          );
          if (retained > maxRetainedContrast) maxRetainedContrast = retained;
        }
      }
      expect(maxRetainedContrast).toBeLessThanOrEqual(contrast * 0.1);
      // Every outside pixel, including the dark neighbour touching x = 123, stays byte-identical.
      for (let i = 0; i < width * height; i++) {
        if (strokeMask[i * 4 + 3]! > 0) continue;
        for (let c = 0; c < 4; c++) {
          expect(noPoisson.pixels[i * 4 + c]).toBe(source[i * 4 + c]);
        }
      }
    }

    // Also verify when Poisson runs: a wider mask with a 4 px edge stroke and a slight interior tone offset.
    const wideSource = raster((x, y) => {
      if (x >= 96 && x < 100 && y >= 100 && y < 156) return [stroke, stroke, stroke, 255];
      return [bg, bg, bg, 255];
    });
    const wideFrame = raster((x, y) => {
      if (x >= 96 && x < 160 && y >= 96 && y < 160) return [bg - 12, bg - 12, bg - 12, 255];
      return [bg, bg, bg, 255];
    });
    const withPoisson = composePaidCarrierResult({
      source: wideSource.slice(),
      frame: wideFrame.slice(),
      mask,
      width,
      height,
      target: { source: wideSource.slice(), mask, width, height },
      focus: null,
      fullFrame: true,
      gateMode: 'off',
      targetRects: null,
      regionalPatch: true,
      patchKind,
      prompt: 'Rebuild the blank grey plate.',
    });
    expect(withPoisson.measurements.seamBlendDrivenSamples).toBeGreaterThan(0);
    expect(withPoisson.measurements.outsideFeatherMaxDelta).toBe(0);
    for (let y = 100; y < 156; y++) {
      for (let x = 96; x < 98; x++) {
        const off = (y * width + x) * 4;
        const retained = Math.abs(withPoisson.pixels[off]! - bg);
        expect(retained).toBeLessThanOrEqual(contrast * 0.1);
      }
    }
  },
);

describe('composePaidCarrierResult.collateralDraft', () => {
// The composer's object-level collateral check (removalCollateralDraft.ts) on synthetic scenes: the round-1 and round-2
// reviewer scenes of lane q5-collateral, written as ordinary passing tests. A removal zone (x 100..399, y 180..339 unless
// stated) holds a cable bar (the soft-zone core); a neighbour the zone cuts must keep its own colour.

// Long synchronous pixel loops: give the worker's event loop a turn between tests, or the runner's task updates time
// out on a loaded machine and the run exits non-zero with every test green.
afterEach(() => new Promise<void>(resolve => { setImmediate(resolve); }));

const W = 512, H = 512, P = W * H;
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

// Precompute the shared 512x512 procedural ground buffers once at module load so scenes clone via Uint8Array.from
// instead of recomputing trig/grain and allocating ~100M short-lived RGB arrays per run.
const GRAIN = new Float64Array(P);
const WOOD_BASE = new Uint8Array(P * 4);
const LIGHT_WOOD_BASE = new Uint8Array(P * 4);
const LINEN_BASE = new Uint8Array(P * 4);
const COUNTER_BASE = new Uint8Array(P * 4);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x, at = i * 4;
    const hash = ((x * 73856093) ^ (y * 19349663)) >>> 0;
    const g = 28 * Math.sin(y / 3 + Math.sin(x / 40) * 2) + (hash % 31) - 15;
    GRAIN[i] = g;
    WOOD_BASE[at] = clamp(120 + g);
    WOOD_BASE[at + 1] = clamp(72 + g * 0.6);
    WOOD_BASE[at + 2] = clamp(40 + g * 0.3);
    WOOD_BASE[at + 3] = 255;
    LIGHT_WOOD_BASE[at] = clamp(196 + g * 0.9);
    LIGHT_WOOD_BASE[at + 1] = clamp(184 + g * 0.85);
    LIGHT_WOOD_BASE[at + 2] = clamp(168 + g * 0.75);
    LIGHT_WOOD_BASE[at + 3] = 255;
    LINEN_BASE[at] = clamp(205 + g);
    LINEN_BASE[at + 1] = clamp(200 + g);
    LINEN_BASE[at + 2] = clamp(192 + g);
    LINEN_BASE[at + 3] = 255;
    const n = (hash % 3) - 1;
    COUNTER_BASE[at] = 212 + n;
    COUNTER_BASE[at + 1] = 210 + n;
    COUNTER_BASE[at + 2] = 206 + n;
    COUNTER_BASE[at + 3] = 255;
  }
}

const putRgb = (buf: Uint8Array, at: number, r: number, g: number, b: number) => {
  buf[at] = r; buf[at + 1] = g; buf[at + 2] = b; buf[at + 3] = 255;
};
const copyPx = (from: Uint8Array, to: Uint8Array, at: number) => {
  to[at] = from[at]!; to[at + 1] = from[at + 1]!; to[at + 2] = from[at + 2]!; to[at + 3] = 255;
};
const putWood = (buf: Uint8Array, at: number, i: number, light = 1) => {
  if (light === 1) { copyPx(WOOD_BASE, buf, at); return; }
  const g = GRAIN[i]!;
  putRgb(buf, at, clamp((120 + g) * light), clamp((72 + g * 0.6) * light), clamp((40 + g * 0.3) * light));
};
const putCup = (cx: number, buf: Uint8Array, at: number, x: number, y: number, light = 1) => {
  putRgb(buf, at, Math.round((200 + (x - cx) / 10) * light), Math.round((190 + (y - 260) / 10) * light), Math.round(172 * light));
};
const standardZone = (x: number, y: number) => x >= 100 && x < 400 && y >= 180 && y < 340;

type PixelWriter = (buf: Uint8Array, at: number, x: number, y: number, i: number) => void;

interface Scene {
  /** Optional precomputed 512x512 RGBA base cloned into source before `source` writes overrides. */
  base?: Uint8Array;
  /** Writes the colour of the source at (x, y) into `buf` at byte offset `at`. */
  source: PixelWriter;
  /** Writes the colour of the reply inside the zone at (x, y); outside the zone the reply equals the source. */
  reply: PixelWriter;
  inZone?(x: number, y: number): boolean;
  inBar(x: number, y: number): boolean;
}

function compose(scene: Scene) {
  const inZone = scene.inZone ?? standardZone;
  const source = scene.base ? Uint8Array.from(scene.base) : new Uint8Array(P * 4);
  const zone = new Uint8Array(P * 4), core = new Uint8Array(P);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const i = row + x, at = i * 4;
      scene.source(source, at, x, y, i);
      if (inZone(x, y)) zone[at + 3] = 255;
      if (scene.inBar(x, y)) core[i] = 255;
    }
  }
  const reply = Uint8Array.from(source);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      if (!inZone(x, y)) continue;
      const i = row + x;
      scene.reply(reply, i * 4, x, y, i);
    }
  }
  const checkTrace: Record<string, number | string> = {};
  let message = '', pixels = null as Uint8Array | null;
  try {
    pixels = composePaidCarrierResult({ source, frame: reply, mask: zone, width: W, height: H, target: { source, mask: zone, width: W, height: H },
      focus: null, fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true, patchKind: 'remove',
      prompt: 'Remove the cable.', softZone: { core, protectedPixels: new Uint8Array(P) }, checkTrace }).pixels;
  } catch (error) { message = error instanceof Error ? error.message : String(error); }
  return { checkTrace, message, pixels };
}

const bar = (x: number, y: number) => x >= 150 && x < 330 && y >= 240 && y < 260;
const cupAt = (cx: number, radius: number) => (x: number, y: number) => Math.hypot(x - cx, y - 260) < radius;

/** Wood with a pale cable bar, its cast shadow below, and a pale cup the zone's right edge cuts. */
function cupScene(reply: 'clean' | 'erased-flat' | 'erased-grain' | 'half' | 'no-cup'): Scene {
  const inCup = reply === 'no-cup' ? () => false : cupAt(430, 70);
  const inShadow = (x: number, y: number) => x >= 150 && x < 330 && y >= 260 && y < 285;
  return {
    base: WOOD_BASE,
    inBar: bar,
    source: (buf, at, x, y, i) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (inCup(x, y)) putCup(430, buf, at, x, y);
      else if (inShadow(x, y)) putWood(buf, at, i, 0.55);
    },
    reply: (buf, at, x, y) => {
      if (!inCup(x, y) || bar(x, y)) { copyPx(WOOD_BASE, buf, at); return; }
      if (reply === 'erased-flat') { putRgb(buf, at, 120, 72, 40); return; }
      if (reply === 'erased-grain' || (reply === 'half' && y < 255)) { copyPx(WOOD_BASE, buf, at); return; }
      putCup(430, buf, at, x, y);
    },
  };
}

describe('q5-collateral review round 2 scenes', () => {
  // Fable round 2: dark mat on pale linen (and pale mat on wood); the shadow lifted, the mat kept. The six dark-mat shapes
  // the round-2 code refused, and the corners of the 48-shape grid for both polarities (the full grid was run by hand).
  const shapes: (readonly [boolean, number, number, number])[] = [[false, 0.3, 395, 40], [false, 0.4, 400, 40], [false, 0.5, 410, 40],
    [false, 0.4, 395, 20], [false, 0.5, 395, 30], [false, 0.5, 400, 30]];
  for (const pale of [false, true]) for (const depth of [0.3, 0.6]) for (const centreX of [385, 410]) for (const sx of [20, 40]) shapes.push([pale, depth, centreX, sx]);

  it('fable A: accepts every shadow shape lifted off a kept mat, dark on linen and pale on wood', { timeout: 120_000 }, () => {
    const refusedHere: string[] = [];
    for (const [pale, depth, centreX, sx] of shapes) {
      const groundBase = pale ? WOOD_BASE : LINEN_BASE;
      const mat = (x: number, y: number) => x >= 350 && y >= 150 && y < 400;
      const shade = (x: number, y: number) => 1 - depth * Math.exp(-(((x - centreX) / sx) ** 2 + ((y - 285) / (sx + 5)) ** 2) / 2);
      const putMat = (buf: Uint8Array, at: number, x: number, y: number, light = 1) => {
        if (pale) putRgb(buf, at, Math.round((200 + (x - 430) / 10) * light), Math.round((190 + (y - 260) / 10) * light), Math.round(172 * light));
        else putRgb(buf, at, Math.round((120 + (x - 430) / 10) * light), Math.round((126 + (y - 260) / 10) * light), Math.round(134 * light));
      };
      const { checkTrace } = compose({ base: groundBase, inBar: bar,
        source: (buf, at, x, y) => {
          if (bar(x, y)) putRgb(buf, at, 200, 40, 40);
          else if (mat(x, y)) putMat(buf, at, x, y, shade(x, y));
        },
        reply: (buf, at, x, y) => {
          if (mat(x, y)) putMat(buf, at, x, y);
          else copyPx(groundBase, buf, at);
        } });
      // Some of these are refused earlier by the hardware inventory, which is not this check.
      if (checkTrace.rejectedCheck === 'collateral-object-erased') refusedHere.push(`${pale ? 'pale' : 'dark'} ${depth} ${centreX} ${sx}`);
    }
    expect(refusedHere).toEqual([]);
  });
});

// Review (sonnet) round 1, finding 1: a clean removal on a periodic pattern, regenerated out of phase, with no neighbour.
// The class: vertical and horizontal stripes of several periods and phase shifts, and a checkerboard of tiles.
describe('periodic patterns regenerated out of phase are not an erased neighbour', () => {
  const putRedBeige = (buf: Uint8Array, at: number, isRed: boolean) => {
    if (isRed) putRgb(buf, at, 200, 60, 60);
    else putRgb(buf, at, 235, 215, 180);
  };
  const cases: (readonly [string, (x: number, y: number, shift: number) => boolean, number])[] = [];
  for (const [period, shift] of [[8, 8], [16, 8], [16, 12], [24, 8], [24, 12], [32, 16], [48, 24]] as const) {
    cases.push([`vertical stripes period ${period} shift ${shift}`, (x, _y, s) => Math.floor((x + s) / period) % 2 !== 0, shift]);
    if (period !== 24 || shift !== 8) cases.push([`horizontal stripes period ${period} shift ${shift}`, (_x, y, s) => Math.floor((y + s) / period) % 2 !== 0, shift]);
  }
  for (const [tile, shift] of [[16, 8], [32, 16]] as const) {
    cases.push([`tiles ${tile} shift ${shift}`, (x, y, s) => (Math.floor((x + s) / tile) + Math.floor((y + s) / tile)) % 2 !== 0, shift]);
  }

  it('accepts every case', { timeout: 120_000 }, () => {
    const refused: string[] = [];
    for (const [name, isRed, shift] of cases) {
      const { checkTrace } = compose({ inBar: bar,
        source: (buf, at, x, y) => {
          if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
          else putRedBeige(buf, at, isRed(x, y, 0));
        },
        reply: (buf, at, x, y) => putRedBeige(buf, at, isRed(x, y, shift)) });
      if (checkTrace.rejectedCheck === 'collateral-object-erased') refused.push(`${name}: ${String(checkTrace.collateralObjectsDetail)}`);
    }
    expect(refused.join(' | ')).toBe('');
  });

  // Known limit (module note; review fable round 2, third pass): a white mug on red and white bands (period 64), cut by
  // the zone's right edge. Erased with the bands 16 or 18 px off, the reply is accepted end to end, as on a tree without
  // this check; kept with the bands 16 px off, it is refused. In phase or an eighth of a period off, the erasure is refused.
  describe('known limit: a neighbour sharing a colour with a banded ground', () => {
    const inMug = cupAt(430, 70);
    const putBand = (buf: Uint8Array, at: number, y: number, shift: number) => {
      if (Math.floor((y + shift) / 32) % 2 !== 0) putRgb(buf, at, 200, 60, 60);
      else putRgb(buf, at, 228, 226, 220);
    };
    const source: PixelWriter = (buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (inMug(x, y)) putRgb(buf, at, 240, 238, 232);
      else putBand(buf, at, y, 0);
    };
    for (const shift of [0, 8]) {
      it(`refuses the white mug erased, the bands ${shift} px out of phase`, () => {
        expect(compose({ inBar: bar, source, reply: (buf, at, _x, y) => putBand(buf, at, y, shift) }).checkTrace.rejectedCheck).toBe('collateral-object-erased');
      });
    }
    it('accepts the white mug erased with the bands 16 px out of phase (not protected)', () => {
      const { checkTrace, message } = compose({ inBar: bar, source, reply: (buf, at, _x, y) => putBand(buf, at, y, 16) });
      expect(message).toBe('');
      expect(checkTrace.collateralObjectsErased).toBe(0);
    });
    it('accepts the white mug erased with the bands 18 px out of phase (not protected)', () => {
      expect(compose({ inBar: bar, source, reply: (buf, at, _x, y) => putBand(buf, at, y, 18) }).message).toBe('');
    });
    // Exact inversion: this check lets the erasure through (measure-level test); another composer check refuses the reply.
    it('the white mug erased with the bands in exact inversion (32 px) is refused, by another check', () => {
      const { checkTrace } = compose({ inBar: bar, source, reply: (buf, at, _x, y) => putBand(buf, at, y, 32) });
      expect(checkTrace.rejectedCheck).toBeDefined();
      expect(checkTrace.rejectedCheck).not.toBe('collateral-object-erased');
    });
    // A fix of the limit must flip this one too: the reply is right and is refused.
    it('refuses the white mug kept with the bands 16 px out of phase (false refusal)', () => {
      expect(compose({ inBar: bar, source, reply: (buf, at, x, y) => {
        if (inMug(x, y)) putRgb(buf, at, 240, 238, 232);
        else putBand(buf, at, y, 16);
      } }).checkTrace.rejectedCheck).toBe('collateral-object-erased');
    });
  });

  it('still refuses the cup erased beside a kept striped border outside the zone', () => {
    const { checkTrace } = compose(cupScene('erased-flat'));
    expect(checkTrace.rejectedCheck).toBe('collateral-object-erased');
  });
});

// Review (fable) round 2: an erased neighbour must be refused whatever else the reply recoloured: a cup on a striped or
// checked cloth regenerated out of phase, several objects erased at once, an erased cup beside erased crumbs. Each piece
// is judged on its own (the zone-wide piece count no longer exempts anything).
describe('an erased neighbour is refused beside a regenerated pattern or other erasures', () => {
  const inSideCup = cupAt(430, 70);
  const putStripe = (buf: Uint8Array, at: number, x: number, shift: number) => {
    if (Math.floor((x + shift) / 16) % 2 !== 0) putRgb(buf, at, 200, 60, 60);
    else putRgb(buf, at, 235, 215, 180);
  };
  const putTile = (buf: Uint8Array, at: number, x: number, y: number, shift: number) => {
    if ((Math.floor((x + shift) / 24) + Math.floor(y / 24)) % 2 !== 0) putRgb(buf, at, 70, 100, 190);
    else putRgb(buf, at, 225, 225, 220);
  };
  const refusedBy = (scene: Scene) => compose(scene).checkTrace.rejectedCheck;
  const stripeCup: PixelWriter = (buf, at, x, y) => {
    if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
    else if (inSideCup(x, y)) putRgb(buf, at, 60, 90, 200);
    else putStripe(buf, at, x, 0);
  };
  const tileCup: PixelWriter = (buf, at, x, y) => {
    if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
    else if (inSideCup(x, y)) putRgb(buf, at, 190, 120, 60);
    else putTile(buf, at, x, y, 0);
  };

  it('refuses a blue cup on stripes erased, the stripes in phase (saturated cup: the rim does not hide it)', () => {
    expect(refusedBy({ inBar: bar, source: stripeCup, reply: (buf, at, x) => putStripe(buf, at, x, 0) })).toBe('collateral-object-erased');
  });
  it('refuses a blue cup on stripes erased, the stripes half a period out of phase', () => {
    expect(refusedBy({ inBar: bar, source: stripeCup, reply: (buf, at, x) => putStripe(buf, at, x, 8) })).toBe('collateral-object-erased');
  });
  it('refuses a blue cup on stripes erased, the stripes out of phase only far from it', () => {
    expect(refusedBy({ inBar: bar, source: stripeCup, reply: (buf, at, x) => putStripe(buf, at, x, x < 250 ? 8 : 0) })).toBe('collateral-object-erased');
  });
  it('refuses an orange cup on checked cloth erased, the tiles in phase and shifted', () => {
    expect(refusedBy({ inBar: bar, source: tileCup, reply: (buf, at, x, y) => putTile(buf, at, x, y, 0) })).toBe('collateral-object-erased');
    expect(refusedBy({ inBar: bar, source: tileCup, reply: (buf, at, x, y) => putTile(buf, at, x, y, 12) })).toBe('collateral-object-erased');
  });
  it('accepts the orange cup kept with the tiles shifted around it', () => {
    expect(refusedBy({ inBar: bar, source: tileCup, reply: (buf, at, x, y) => {
      if (inSideCup(x, y)) putRgb(buf, at, 190, 120, 60);
      else putTile(buf, at, x, y, 12);
    } })).toBeUndefined();
  });

  const jar = (x: number, y: number) => y >= 300 && x >= 110 && x < 390 && Math.floor((x - 110) / 28) % 2 === 0;
  const jars: PixelWriter = (buf, at, x, y) => {
    if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
    else if (jar(x, y) && y < 400) putRgb(buf, at, 200, 190, 172);
  };
  const inJarZone = (x: number, y: number) => standardZone(x, y);
  it('refuses five jars cut by the zone edge, all erased, as it refuses one', () => {
    expect(refusedBy({ base: WOOD_BASE, inBar: bar, inZone: inJarZone, source: jars, reply: (buf, at) => copyPx(WOOD_BASE, buf, at) })).toBe('collateral-object-erased');
    expect(refusedBy({ base: WOOD_BASE, inBar: bar, inZone: inJarZone, source: jars, reply: (buf, at, x, y) => {
      if (jar(x, y) && x >= 138) putRgb(buf, at, 200, 190, 172);
      else copyPx(WOOD_BASE, buf, at);
    } })).toBe('collateral-object-erased');
  });

  const crumb = (x: number, y: number) => y >= 300 && y < 320 && x >= 120 && x < 260 && Math.floor((x - 120) / 20) % 2 === 0;
  const crumbs: PixelWriter = (buf, at, x, y) => {
    if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
    else if (inSideCup(x, y)) putCup(430, buf, at, x, y);
    else if (crumb(x, y)) putRgb(buf, at, 70, 110, 60);
  };
  it('refuses a pale cup erased beside four erased crumbs (another check may refuse first)', () => {
    expect(refusedBy({ base: WOOD_BASE, inBar: bar, source: crumbs, reply: (buf, at) => copyPx(WOOD_BASE, buf, at) })).toBeDefined();
  });
});
});

describe.each(['gemini', 'openai'] as const)('a paste-back area wider than the sent mask, %s', provider => {
  const wide = (x: number, y: number) => inside(WIDE, x, y) && !inside(HELD, x, y);
  const past = (x: number, y: number) => inside(MARK, x, y) && !inside(SENT, x, y), cast = (x: number, y: number) => !inside(WIDE, x, y);
  // The second photo is over a third of the request's pixel limit, where no soft-zone picture can travel.
  it.each([[1400, 1000, true], [2400, 1300, false]] as const)('never reaches the provider, the crop or the hold, and is written from the reply inside it alone: %i x %i', async (width, height, picture) => {
    const { softZone, pasteZone, send, changed } = scene(width, height), whole = { x: 0, y: 0, w: width, h: height };
    const today = picture ? { softZone: softZone(wide) } : {};
    const before = await send(provider, picture ? { softZone: softZone(null) } : {}), old = decodeGeneralImagePixels(before.result.pixels)!;
    expect(before.sent.length).toBeGreaterThan(1000);
    expect(changed(old, MARK, past), 'cut at the sent mask').toBe(0);
    const replies = { labels: await send(provider, { ...today, pasteZone: pasteZone(wide) }), complex: await send(provider, { ...today, pasteZone: PASTE_ZONE_TOO_COMPLEX }),
      ...(picture ? { picture: await send(provider, today) } : {}) };
    // With no picture Gemini's tagged mask may be drawn from the labels (geminiImageService.hardMask.test.ts); nothing else is.
    const maskless = (sent: string) => {
      const body = JSON.parse(sent) as { input: { annotations?: { reference_type: string }[] }[] };
      return JSON.stringify({ ...body, input: body.input.filter(part => part.annotations?.[0]?.reference_type !== 'mask') });
    };
    for (const [name, after] of Object.entries(replies)) {
      const drawn = provider === 'gemini' && name === 'labels' && !picture, form = drawn ? maskless : (sent: string) => sent;
      expect(form(after.sent) === form(before.sent), `${name}: the same bytes are sent`).toBe(true);
      expect(after.result.measurements.hardMaskTight, `${name}: which mask went`).toBe(provider === 'gemini' && !picture ? Number(drawn) : undefined);
      expect([after.result.reservedMicros, after.result.chargedMicros, after.result.disclosure?.cropRect], name).toEqual([before.result.reservedMicros, before.result.chargedMicros, before.result.disclosure?.cropRect]);
      const pixels = decodeGeneralImagePixels(after.result.pixels)!;
      if (name === 'labels' || picture) {
        expect(changed(pixels, MARK, past), `${name}: taken from the reply`).toBeGreaterThan(0.9 * MARK.h * (MARK.x + MARK.w - SENT.x - SENT.w));
        expect(changed(pixels, HELD, () => true), `${name}: kept though it was sent`).toBe(0);
      } else expect(pixels, `${name}: as today`).toEqual(old);
      expect(after.result.measurements.pasteZoneTooComplex, name).toBe(name === 'complex' ? 1 : undefined);
      expect(changed(pixels, whole, (x, y) => !inside(WIDE, x, y) && !inside(SENT, x, y)), `${name}: nothing outside`).toBe(0);
      // Following is built but off (ADR 0288): the labels allow it, so the receipt says so and the cast shadow stays.
      expect(changed(pixels, CAST, cast), `${name}: no following`).toBe(0);
      expect(after.result.measurements.followedShadowOff, name).toBe(name === 'labels' ? 1 : undefined);
    }
  }, 60_000);
});
