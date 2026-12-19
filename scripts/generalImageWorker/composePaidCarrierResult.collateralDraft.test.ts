import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { composePaidCarrierResult } from './composePaidCarrierResult';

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

const WOOD_BASE_SHA256 = '0466ce019e635538aa8b1bd1888644b6ff671d296b199bd9679eb2256befe999';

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
  it('pins the precomputed wood base buffer to the exact original pixel formula', () => {
    expect(createHash('sha256').update(WOOD_BASE).digest('hex')).toBe(WOOD_BASE_SHA256);
  });

  it('refuses a removal reply that painted the cup over in the wood colour', () => {
    const { checkTrace, message } = compose(cupScene('erased-flat'));
    expect(message).toMatch(/check collateral-object-erased/);
    expect(checkTrace.rejectedCheck).toBe('collateral-object-erased');
    expect(checkTrace.collateralObjectsErased).toBeGreaterThanOrEqual(1);
  });

  for (const reply of ['erased-grain', 'half'] as const) {
    it(`refuses the cup repainted as wood grain (${reply}; main's hardware inventory already catches it first)`, () => {
      const { checkTrace, message } = compose(cupScene(reply));
      expect(message).not.toBe('');
      expect(['hardware-inventory', 'collateral-object-erased']).toContain(checkTrace.rejectedCheck);
    });
  }

  it('accepts the reply that kept the cup and lifted the cable shadow, without measuring anything', () => {
    const { checkTrace, message, pixels } = compose(cupScene('clean'));
    expect(message).toBe('');
    expect(pixels).not.toBeNull();
    expect(checkTrace.rejectedCheck).toBeUndefined();
    expect('collateralObjects' in checkTrace).toBe(false);
  });

  it('leaves a zone with no neighbour unmeasured', () => {
    const { checkTrace, message } = compose(cupScene('no-cup'));
    expect(message).toBe('');
    expect('collateralObjects' in checkTrace).toBe(false);
  });
});

describe('q5-collateral review round 1 scenes', () => {
  it('neon 1a: accepts a clean removal on a plain counter with a clipped sun stripe crossing the zone edge', () => {
    const shortBar = (x: number, y: number) => x >= 150 && x < 300 && y >= 240 && y < 260;
    const stripe = (x: number, y: number) => x >= 340 && x < 460 && y >= 210 && y < 310;
    const { checkTrace, message } = compose({ base: COUNTER_BASE, inBar: shortBar,
      source: (buf, at, x, y) => {
        if (shortBar(x, y)) putRgb(buf, at, 40, 40, 40);
        else if (stripe(x, y)) putRgb(buf, at, 255, 255, 255);
      },
      reply: (buf, at) => copyPx(COUNTER_BASE, buf, at) });
    expect(message).toBe('');
    expect(checkTrace.rejectedCheck).toBeUndefined();
  });

  it('neon 1b: accepts a deep cast shadow (light 0.08) on wood grain crossing the zone edge, lifted', () => {
    const shortBar = (x: number, y: number) => x >= 150 && x < 300 && y >= 240 && y < 260;
    const shadow = (x: number, y: number) => x >= 340 && x < 450 && y >= 220 && y < 300;
    const { checkTrace, message } = compose({ base: WOOD_BASE, inBar: shortBar,
      source: (buf, at, x, y, i) => {
        if (shortBar(x, y)) putRgb(buf, at, 232, 230, 226);
        else if (shadow(x, y)) putWood(buf, at, i, 0.08);
      },
      reply: (buf, at) => copyPx(WOOD_BASE, buf, at) });
    expect(message).toBe('');
    expect(checkTrace.rejectedCheck).toBeUndefined();
  });

  it('neon 2: refuses erasing a large bowl that fills most of the zone', () => {
    const inZone = (x: number, y: number) => x >= 130 && x < 420 && y >= 190 && y < 330;
    const shortBar = (x: number, y: number) => x >= 150 && x < 260 && y >= 245 && y < 265;
    const bowl = cupAt(390, 120);
    const { checkTrace } = compose({ base: WOOD_BASE, inZone, inBar: shortBar,
      source: (buf, at, x, y) => {
        if (shortBar(x, y)) putRgb(buf, at, 232, 230, 226);
        else if (bowl(x, y)) putCup(390, buf, at, x, y);
      },
      reply: (buf, at) => copyPx(WOOD_BASE, buf, at) });
    expect(checkTrace.rejectedCheck).toBe('collateral-object-erased');
  });

  it('neon 3: refuses erasing a cup the zone cuts at the frame edge', () => {
    const inZone = (x: number, y: number) => x >= 200 && y >= 180 && y < 340;
    const midBar = (x: number, y: number) => x >= 240 && x < 410 && y >= 240 && y < 260;
    const cup = cupAt(530, 70);
    const { checkTrace } = compose({ base: WOOD_BASE, inZone, inBar: midBar,
      source: (buf, at, x, y) => {
        if (midBar(x, y)) putRgb(buf, at, 232, 230, 226);
        else if (cup(x, y)) putCup(530, buf, at, x, y);
      },
      reply: (buf, at) => copyPx(WOOD_BASE, buf, at) });
    expect(checkTrace.rejectedCheck).toBe('collateral-object-erased');
  });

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

  it('neon F2: accepts a clean sun-stripe removal on a plain counter beside a textured wood border', () => {
    const shortBar = (x: number, y: number) => x >= 150 && x < 300 && y >= 240 && y < 260;
    const stripe = (x: number, y: number) => x >= 280 && x < 460 && y >= 190 && y < 335;
    const border = (x: number, y: number) => y < 188 || y >= 336;
    const { checkTrace, message } = compose({ base: COUNTER_BASE, inBar: shortBar,
      source: (buf, at, x, y) => {
        if (border(x, y)) copyPx(WOOD_BASE, buf, at);
        else if (shortBar(x, y)) putRgb(buf, at, 40, 40, 40);
        else if (stripe(x, y)) putRgb(buf, at, 255, 255, 255);
      },
      reply: (buf, at, x, y) => copyPx(border(x, y) ? WOOD_BASE : COUNTER_BASE, buf, at) });
    expect(message).toBe('');
    expect(checkTrace.rejectedCheck).toBeUndefined();
  });

  it('neon F3: refuses a bowl painted flat wood where it fills the zone away from the target', () => {
    const inZone = (x: number, y: number) => x >= 120 && x < 390 && y >= 228 && y < 292;
    const wideBar = (x: number, y: number) => x >= 130 && x < 290 && y >= 242 && y < 278;
    const bowl = (x: number, y: number) => x >= 302 && x < 430 && y >= 210 && y < 310;
    const { checkTrace } = compose({ base: WOOD_BASE, inZone, inBar: wideBar,
      source: (buf, at, x, y) => {
        if (wideBar(x, y)) putRgb(buf, at, 48, 46, 44);
        else if (bowl(x, y)) putCup(390, buf, at, x, y);
      },
      reply: (buf, at, x, y) => {
        if (bowl(x, y)) putRgb(buf, at, 120, 72, 40);
        else copyPx(WOOD_BASE, buf, at);
      } });
    expect(checkTrace.rejectedCheck).toBe('collateral-object-erased');
  });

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

