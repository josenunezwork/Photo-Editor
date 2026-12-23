import { describe, expect, it, afterEach } from 'vitest';
import { composePaidCarrierResult } from './composePaidCarrierResult';
import { encodePasteZone, PASTE_ZONE, PASTE_ZONE_TOO_COMPLEX } from '@/lib/automation/generalImage/pasteZone';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageServiceRequest,
  type GeneralImageServiceResult,
} from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { createGeminiFullFrameImageService } from './geminiImageService';
import { createOpenAIImageService } from './openAIImageService';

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

describe('composePaidCarrierResult object-level collateral check (reference difference)', () => {

  for (const reply of ['erased-grain', 'half'] as const) {
    it(`refuses the cup repainted as wood grain (${reply}; main's hardware inventory already catches it first)`, () => {
      const { checkTrace, message } = compose(cupScene(reply));
      expect(message).not.toBe('');
      expect(['hardware-inventory', 'collateral-object-erased']).toContain(checkTrace.rejectedCheck);
    });
  }
});

describe('q5-collateral review round 1 scenes', () => {

  // Fable round 1: the cable's soft shadow on a smooth pale placemat the zone edge cuts, lifted in the reply.
  for (const [depth, centreX] of [[0.3, 375], [0.45, 375], [0.45, 395]] as const) {
    it(`fable: accepts the soft shadow (depth ${depth}, centre x ${centreX}) lifted off a kept pale placemat`, () => {
      const mat = (x: number, y: number) => x >= 350 && y >= 150 && y < 400;
      const shade = (x: number, y: number) => 1 - depth * Math.exp(-(((x - centreX) / 30) ** 2 + ((y - 285) / 35) ** 2) / 2);
      const { checkTrace, message } = compose({ base: WOOD_BASE, inBar: bar,
        source: (buf, at, x, y) => {
          if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
          else if (mat(x, y)) putCup(430, buf, at, x, y, shade(x, y));
        },
        reply: (buf, at, x, y) => {
          if (mat(x, y)) putCup(430, buf, at, x, y);
          else copyPx(WOOD_BASE, buf, at);
        } });
      expect(message).toBe('');
      expect(checkTrace.rejectedCheck).toBeUndefined();
    });
  }
});

describe('q5-collateral review round 2 scenes', () => {
  for (const centreX of [375, 395]) {
    it(`neon F1: accepts the shadow lifted off a kept taupe mat darker than the light oak (centre x ${centreX})`, () => {
      const mat = (x: number, y: number) => x >= 350 && y >= 150 && y < 400;
      const shade = (x: number, y: number) => 1 - 0.45 * Math.exp(-(((x - centreX) / 30) ** 2 + ((y - 285) / 35) ** 2) / 2);
      const putMat = (buf: Uint8Array, at: number, x: number, y: number, light = 1) => {
        putRgb(buf, at, clamp((152 + (x - 430) / 15) * light), clamp((146 + (y - 260) / 15) * light), clamp(138 * light));
      };
      const { checkTrace, message } = compose({ base: LIGHT_WOOD_BASE, inBar: bar,
        source: (buf, at, x, y) => {
          if (bar(x, y)) putRgb(buf, at, 48, 46, 44);
          else if (mat(x, y)) putMat(buf, at, x, y, shade(x, y));
        },
        reply: (buf, at, x, y) => {
          if (mat(x, y)) putMat(buf, at, x, y);
          else copyPx(LIGHT_WOOD_BASE, buf, at);
        } });
      expect(message).toBe('');
      expect(checkTrace.rejectedCheck).toBeUndefined();
    });
  }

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

  for (const shadow of [0, 0.5, 0.25]) for (const edge of ['right', 'bottom-right'] as const) {
    it(`fable B: accepts a frame-edge zone on wood with no neighbour (shadow light ${shadow}, ${edge})`, () => {
      const inZone = (x: number, y: number) => edge === 'right' ? (x >= 200 && y >= 180 && y < 340) : (x >= 200 && y >= 352);
      const by = edge === 'right' ? 240 : 420;
      const edgeBar = (x: number, y: number) => x >= 240 && x < 410 && y >= by && y < by + 20;
      const inShadow = (x: number, y: number) => shadow > 0 && x >= 430 && y >= by - 20 && y < by + 60;
      const { checkTrace, message } = compose({ base: WOOD_BASE, inZone, inBar: edgeBar,
        source: (buf, at, x, y, i) => {
          if (edgeBar(x, y)) putRgb(buf, at, 232, 230, 226);
          else if (inShadow(x, y)) putWood(buf, at, i, shadow);
        },
        reply: (buf, at) => copyPx(WOOD_BASE, buf, at) });
      expect(message).toBe('');
      expect(checkTrace.rejectedCheck).toBeUndefined();
    });
  }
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

  // Known limits: a band along the zone's top or bottom edge whose colour the composed reply mostly keeps but does not
  // put anywhere new (horizontal period 24, shift 8: held 0.47, moved 0.17, like the erased saved bowl's 0.60 / 0.19),
  // and wide bands (period 64) in exact inversion, read as erased bands. A false refusal costs one paid reply.
  for (const [period, shift] of [[24, 8], [64, 32]] as const) {
    it(`known limit: horizontal bands period ${period} shift ${shift} read as an erased band`, () => {
      const { checkTrace } = compose({ inBar: bar,
        source: (buf, at, x, y) => {
          if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
          else putRedBeige(buf, at, Math.floor(y / period) % 2 !== 0);
        },
        reply: (buf, at, _x, y) => putRedBeige(buf, at, Math.floor((y + shift) / period) % 2 !== 0) });
      expect(checkTrace.rejectedCheck).toBe('collateral-object-erased');
    });
  }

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
  });
});

// Review (fable) round 2: an erased neighbour must be refused whatever else the reply recoloured: a cup on a striped or
// checked cloth regenerated out of phase, several objects erased at once, an erased cup beside erased crumbs. Each piece
// is judged on its own (the zone-wide piece count no longer exempts anything).
describe('an erased neighbour is refused beside a regenerated pattern or other erasures', () => {
  const inSideCup = cupAt(430, 70);
  const putTile = (buf: Uint8Array, at: number, x: number, y: number, shift: number) => {
    if ((Math.floor((x + shift) / 24) + Math.floor(y / 24)) % 2 !== 0) putRgb(buf, at, 70, 100, 190);
    else putRgb(buf, at, 225, 225, 220);
  };
  const refusedBy = (scene: Scene) => compose(scene).checkTrace.rejectedCheck;
  const tileCup: PixelWriter = (buf, at, x, y) => {
    if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
    else if (inSideCup(x, y)) putRgb(buf, at, 190, 120, 60);
    else putTile(buf, at, x, y, 0);
  };
  it('refuses an orange cup on checked cloth erased, the tiles in phase and shifted', () => {
    expect(refusedBy({ inBar: bar, source: tileCup, reply: (buf, at, x, y) => putTile(buf, at, x, y, 0) })).toBe('collateral-object-erased');
    expect(refusedBy({ inBar: bar, source: tileCup, reply: (buf, at, x, y) => putTile(buf, at, x, y, 12) })).toBe('collateral-object-erased');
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

  const mat = (x: number, y: number) => x >= 352 && y >= 120 && y < 420;
  const matScene: PixelWriter = (buf, at, x, y) => {
    if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
    else if (mat(x, y)) putRgb(buf, at, 200, 190, 172);
  };
  for (const [from, to] of [[352, 400], [360, 388], [370, 386], [374, 386]] as const) {
    it(`refuses a strip x ${from}..${to - 1} bitten out of a kept mat (another check may refuse first)`, () => {
      const bite = (x: number, y: number) => x >= from && x < to && y >= 200 && y < 320;
      expect(refusedBy({ base: WOOD_BASE, inBar: bar, source: matScene, reply: (buf, at, x, y) => {
        if (mat(x, y) && !bite(x, y)) putRgb(buf, at, 200, 190, 172);
        else copyPx(WOOD_BASE, buf, at);
      } })).toBeDefined();
    });
  }
});
});

describe('paidPasteZone', () => {
// A removal may be written over a wider area than the mask it was sent with (ADR 0228). That area is for the worker
// alone: were it to reach the crop, the mask, the image size or the quote, more of the photo would leave the device and
// more money would be held than the person agreed to.
const CAP = 500_000;
interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
const inside = (box: Box, x: number, y: number) => x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
/** A red mark and the green-tinted shadow on its right; the sent mask stops inside the shadow, as a search box does. */
const MARK: Box = { x: 640, y: 460, w: 90, h: 50 }, SHADOW_FROM = 680, SENT: Box = { x: 630, y: 450, w: 84, h: 70 }, WIDE: Box = { x: 630, y: 450, w: 112, h: 70 };
/** A strip of the sent mask the paste-back must leave alone (a part the target leaves out). */
const HELD: Box = { x: 640, y: 460, w: 10, h: 50 };
/** A grey cast shadow below the mark, past every zone, and how far the worker may follow it. */
const CAST: Box = { x: 655, y: 505, w: 36, h: 30 }, SHADE = 0.42, REACH: Box = { x: 560, y: 380, w: 250, h: 210 };
/** The reply: what was sent, with every mark and shadow pixel filled from the nearest clean one on its left, and the cast shadow lit again. */
async function answer(png: Buffer): Promise<string> {
  const base = await decodePngPixels(png);
  for (let y = 0; y < base.height; y++) for (let x = 1; x < base.width; x++) {
    const at = (y * base.width + x) * 4;
    if (base.data[at]! > base.data[at + 1]! + 70 || base.data[at]! < base.data[at + 1]!) base.data.copyWithin(at, at - 4, at);
    else if (base.data[at]! < 75) for (let c = 0; c < 3; c++) base.data[at + c] = Math.round(base.data[at + c]! / SHADE);
  }
  return Buffer.from(encodeRgba8Png(base)).toString('base64');
}
interface Call { readonly sent: string; readonly result: GeneralImageServiceResult }
/** A photo of this size; the mark, its boxes and the crop are the same at every size. */
function scene(width: number, height: number) {
  const plane = (paint: (x: number, y: number) => readonly [number, number, number, number]) => {
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set(paint(x, y), (y * width + x) * 4);
    return rgba;
  };
  let seed = 12345;
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed % 7) - 3; };
  const source = plane((x, y) => {
    const light = 110 + 60 * (x / width) + 20 * Math.sin(y / 37), grain = 10 * Math.sin(y / 3 + Math.sin(x / 41) * 2) + noise();
    const surface = [Math.round(light + grain), Math.round(light * 0.8 + grain), Math.round(light * 0.55 + grain), 255] as const;
    if (inside(CAST, x, y)) return [surface[0] * SHADE, surface[1] * SHADE, surface[2] * SHADE, 255];
    return !inside(MARK, x, y) ? surface : x < SHADOW_FROM ? [220, 30, 40, 255] : [surface[1] - 2, surface[1], surface[2], 255];
  });
  const asset = (role: 'source' | 'mask', rgba: Uint8Array) => ({ ...encodeGeneralImagePixels(width, height, rgba)!, id: role, name: role, role }) as GeneralImageAsset;
  const photo = asset('source', source), mask = asset('mask', plane((x, y) => inside(SENT, x, y) ? [255, 255, 255, 255] : [0, 0, 0, 0]));
  const softZone = (paste: ((x: number, y: number) => boolean) | null) => encodeGeneralImagePixels(width, height,
    plane((x, y) => [inside(MARK, x, y) && x < SHADOW_FROM ? 255 : 0, 0, paste?.(x, y) ? 255 : 0, 255]))!;

  const pasteZone = (paste: (x: number, y: number) => boolean) => encodePasteZone(Uint8Array.from({ length: width * height }, (_, i) => {
    const x = i % width, y = Math.floor(i / width);
    return (inside(MARK, x, y) && x < SHADOW_FROM ? PASTE_ZONE.target : 0) | (paste(x, y) ? PASTE_ZONE.write : inside(REACH, x, y) && !inside(WIDE, x, y) ? PASTE_ZONE.follow : 0);
  }), width, height)!;
  async function send(provider: 'gemini' | 'openai', zones: Pick<GeneralImageServiceRequest, 'softZone' | 'pasteZone'>): Promise<Call> {
    let sent = '';
    const fetcher = (async (_url: unknown, init?: RequestInit) => {
      if (init?.method !== 'POST') return Response.json({ models: [{ name: 'models/gemini-nano-banana-3' }] });
      if (provider === 'openai') {
        const form = init.body instanceof FormData ? init.body : await new Response(init.body, { headers: init.headers }).formData(), parts: string[] = [];
        for (const [name, entry] of form.entries()) parts.push(`${name}=${typeof entry === 'string' ? entry : Buffer.from(await entry.arrayBuffer()).toString('base64')}`);
        sent = parts.join('\n');
        return Response.json({ data: [{ b64_json: await answer(Buffer.from(await (form.get('image[]') as Blob).arrayBuffer())) }] });
      }
      sent = String(init.body);
      const body = JSON.parse(sent) as { model: string; input: { type: string; data?: string }[] };
      return Response.json({ status: 'completed', model: body.model, usage: { total_input_tokens: 2600, total_output_tokens: 1200, total_thought_tokens: 90, total_tokens: 3890,
        input_tokens_by_modality: [{ modality: 'text', tokens: 400 }, { modality: 'image', tokens: 2200 }], output_tokens_by_modality: [{ modality: 'image', tokens: 1200 }] },
      steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: await answer(Buffer.from(body.input.find(part => part.type === 'image')!.data!, 'base64')) }] }] });
    }) as typeof fetch;
    const signal = new AbortController().signal;
    const gemini = provider === 'gemini' ? createGeminiFullFrameImageService({ model: 'gemini-nano-banana-3', apiKey: 'fixture-key', maxCostMicrosPerCall: CAP, regionalMask: 'hard-mask', fetcher }) : null;
    const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'paste-zone', intentEpoch: 0, prompt: 'the red sticker', source: photo, mask,
      ...zones, cropOnly: true, quality: 'low', patchKind: 'remove', maxCostMicros: CAP, ...(gemini ? { imageService: await gemini.status(signal) } : {}) };
    const service = gemini ?? createOpenAIImageService({ apiKey: 'fixture-key', maxCostMicrosPerCall: CAP, fetcher });
    const result = await service.imageEdit(request, signal);
    return { sent, result };
  }
  const changed = (pixels: Uint8Array, box: Box, within: (x: number, y: number) => boolean) => {
    let count = 0;
    for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) {
      const at = (y * width + x) * 4;
      if (within(x, y) && (pixels[at] !== source[at] || pixels[at + 1] !== source[at + 1] || pixels[at + 2] !== source[at + 2])) count++;
    }
    return count;
  };
  return { softZone, pasteZone, send, changed };
}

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
    for (const [name, after] of Object.entries(replies)) {
      expect(after.sent === before.sent, `${name}: the same bytes are sent`).toBe(true);
      expect([after.result.reservedMicros, after.result.chargedMicros, after.result.disclosure], name).toEqual([before.result.reservedMicros, before.result.chargedMicros, before.result.disclosure]);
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
});
