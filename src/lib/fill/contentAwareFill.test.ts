import { describe, expect, it } from 'vitest';

import { mulberry32 } from '@/lib/patchMatch';

import { setBarsAside } from './bareBars';
import { carriedThrough } from './carriedEdges';
import { fillContentAware, holesOf } from './contentAwareFill';
import { Reader, outlinesOf, raysAt, smallCopy } from './edgeRays';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, fillTexture, type TextureFillImage } from './textureFill';

type Color = readonly [number, number, number];

function picture(width: number, height: number, grain: number, at: (x: number, y: number) => Color): TextureFillImage {
  const random = mulberry32(3), data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const n = (random() - 0.5) * grain, [r, g, b] = at(x, y);
    data.set([r + n, g + n, b + n, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

function hole(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const state = new Uint8Array(width * height);
  for (let y = y0; y < y1; y += 1) state.fill(FILL_HOLE, y * width + x0, y * width + x1);
  return state;
}

describe('Content-Aware Fill', () => {
  it('carries a skirting board straight on behind a basket, and leaves the cable beside it whole', () => {
    const W = 460, H = 380, [x0, y0, x1, y1] = [140, 70, 320, 290] as const;
    const board = (x: number): number => 130 + 0.1 * x, floor = (x: number): number => 172 + 0.12 * x;
    const room = (x: number, y: number): Color => {
      if (y < board(x)) return [150 + 0.08 * x, 165 + 0.08 * x, 185 + 0.08 * x];
      if (y < floor(x)) return [205, 206, 210];
      // A white cable cuts the lower left corner of the selection.
      if (Math.abs(y - 262 - 0.35 * (x - 120)) < 3) return [245, 245, 245];
      const grain = 10 * Math.sin(y * 0.9 + 2 * Math.sin(x * 0.02));
      return [150 + grain, 112 + grain, 78 + grain];
    };
    const basket = (x: number, y: number): boolean => ((x - 235) / 80) ** 2 + ((y - 175) / 95) ** 2 < 1;
    const image = picture(W, H, 6, (x, y) => (basket(x, y) ? [70, 48, 30] : room(x, y)));
    const out = fillContentAware(image, hole(W, H, x0, y0, x1, y1))!;
    const red = (x: number, y: number): number => [-2, -1, 0, 1, 2].reduce((sum, i) => sum + out[(y * W + x + i) * 4]!, 0) / 5;
    let bent = 0;
    for (let x = x0 + 4; x < x1 - 4; x += 4) for (const [line, above] of [[board(x), 150 + 0.08 * x], [floor(x), 205]] as const) {
      const below = line === board(x) ? 205 : 150;
      let y = Math.round(line) - 12;
      while (y < line + 12 && Math.abs(red(x, y) - above) < Math.abs(red(x, y) - below)) y += 1;
      bent = Math.max(bent, Math.abs(y - line));
    }
    expect(bent).toBeLessThan(2.5);
    let worst = 0;
    for (let y = y0; y + 6 <= y1; y += 6) for (let x = x0; x + 6 <= x1; x += 6) {
      let off = 0;
      for (let j = y; j < y + 6; j += 1) for (let i = x; i < x + 6; i += 1) off += out[(j * W + i) * 4 + 2]! - room(i, j)[2];
      worst = Math.max(worst, Math.abs(off) / 36);
    }
    expect(worst).toBeLessThan(25);
  });

  it('carries a floor line out of the photo where the photo ends at the hole, but not the side of a picture on the wall', () => {
    const W = 420, H = 340, floor = (x: number): number => 190 + 0.1 * x;
    const wall = (x: number): Color => [196 - 0.06 * x, 186 - 0.06 * x, 170 - 0.06 * x];
    const image = picture(W, H, 6, (x, y) => {
      if (x > 40 && x < 230 && y > 30 && y < 180) return x < 120 ? [150, 96, 60] : [70, 110, 128];
      if (y < floor(x)) return wall(x);
      const grain = 12 * Math.sin(y * 0.8 + 2 * Math.sin(x * 0.03));
      return [128 + grain, 84 + grain, 52 + grain];
    });
    /** How far the blue of a filled patch lies from what belongs there. */
    const off = (out: Uint8ClampedArray, x: number, y: number, blue: number): number => {
      let sum = 0;
      for (let j = y - 3; j <= y + 3; j += 1) for (let i = x - 3; i <= x + 3; i += 1) sum += out[(j * W + i) * 4 + 2]!;
      return Math.abs(sum / 49 - blue);
    };
    const right = fillContentAware(image, hole(W, H, 260, 130, W, 300))!;
    for (let x = 268; x < W - 4; x += 12) {
      expect(off(right, x, Math.round(floor(x)) - 9, wall(x)[2])).toBeLessThan(40);
      expect(off(right, x, Math.round(floor(x)) + 9, 52)).toBeLessThan(40);
    }
    const top = fillContentAware(image, hole(W, H, 20, 0, 150, 100))!;
    for (let x = 28; x < 146; x += 6) expect(off(top, x, 12, wall(x)[2])).toBeLessThan(40);
  });

  it('leaves a brick wall to its pattern', () => {
    const image = picture(260, 260, 8, (x, y) => {
      const row = Math.floor(y / 20), u = x + (row % 2) * 23;
      return y % 20 < 3 || u % 46 < 3 ? [190, 184, 172] : [150 + 9 * ((row * 7 + Math.floor(u / 46) * 5) % 5), 82, 62];
    });
    const state = hole(260, 260, 80, 85, 180, 185);
    const plain = fillTexture(image, state)!;
    expect(fillContentAware(image, state)!.every((value, n) => value === plain[n])).toBe(true);
  });

  it('takes a bare pole away under a healing ring, but not one with a crumb on it, nor a board between wall and floor', () => {
    const W = 220, H = 220, state = new Uint8Array(W * H);
    for (let i = 0; i < state.length; i += 1) if (Math.hypot(i % W - 110, Math.floor(i / W) - 110) < 40) state[i] = FILL_HOLE;
    /** How bright the middle of the ring is afterwards: the wall is 180, the pole 20. */
    const middle = (crumb: number, floor: number): number => {
      const image = picture(W, H, 5, (x, y) => (Math.hypot(x - 110, y - 110) < crumb ? [170, 40, 36] : Math.abs(x - 110) <= 5 ? [20, 20, 22] : x > 110 ? [floor, floor, floor] : [182, 180, 174]));
      const out = fillContentAware(image, setBarsAside(image, state))!;
      return [-3, 0, 3].reduce((sum, x) => sum + out[(110 * W + 110 + x) * 4 + 1]!, 0) / 3;
    };
    expect(middle(0, 180)).toBeGreaterThan(150);
    expect(middle(22, 180)).toBeLessThan(60);
    expect(middle(0, 100)).toBeLessThan(60);
  });

  it('carries the curved rim of an oval tray across a hole', () => {
    const W = 460, H = 330, cx = 200, cy = 195, rx = 220, ry = 120, rim = 14;
    const [x0, y0, x1, y1] = [318, 205, 398, 305] as const;
    const edge = (x: number, y: number, a: number, b: number): number => {
      const q = Math.hypot((x - cx) / a, (y - cy) / b);
      return Math.max(0, Math.min(1, 0.5 - (q - 1) * b));
    };
    const image = picture(W, H, 6, (x, y) => {
      if (x >= x0 && x < x1 && y >= y0 && y < y1) return [136, 40, 56];
      const o = edge(x, y, rx, ry), i = edge(x, y, rx - rim, ry - rim * (ry / rx));
      const t = (x / W + y / H) / 2;
      const wall = [217 - 30 * t, 210 - 34 * t, 198 - 38 * t] as const;
      return [0, 1, 2].map((c) => (wall[c]! * (1 - o) + [92, 58, 37][c]! * o) * (1 - i) + [138, 91, 60][c]! * i) as [number, number, number];
    });
    const out = fillContentAware(image, hole(W, H, x0, y0, x1, y1))!;
    // Along the curved lower-right rim inside the hole, the outer edge stays within 3 pixels of the ellipse.
    let worst = 0;
    for (let deg = 30; deg <= 54; deg += 4) {
      const a = (deg * Math.PI) / 180, tx = cx + rx * Math.cos(a), ty = cy + ry * Math.sin(a);
      const nx0 = Math.cos(a) / rx, ny0 = Math.sin(a) / ry, nl = Math.hypot(nx0, ny0);
      const nx = nx0 / nl, ny = ny0 / nl;
      let best = 24, bestStep = -Infinity;
      for (let d = -20; d <= 20; d += 0.5) {
        const at = (u: number): number => { const q = (Math.round(ty + u * ny) * W + Math.round(tx + u * nx)) * 4; return (out[q]! + out[q + 1]! + out[q + 2]!) / 3; };
        const lo = at(d - 2), hi = at(d + 2);
        if (hi > 150 && lo < 120 && hi - lo > bestStep) { bestStep = hi - lo; best = d; }
      }
      worst = Math.max(worst, Math.abs(best));
    }
    expect(worst).toBeLessThan(3);
  });

  it('carries a curved edge with grain across a hole', () => {
    const W = 400, H = 310, cx = 140, cy = 285, R = 210;
    const [x0, y0, x1, y1] = [180, 65, 320, 195] as const;
    const image = picture(W, H, 16, (x, y) => {
      if (x >= x0 && x < x1 && y >= y0 && y < y1) return [52, 96, 118];
      const m = Math.max(0, Math.min(1, 0.5 - (Math.hypot(x - cx, y - cy) - R) / 2));
      return [210 * (1 - m) + 92 * m, 204 * (1 - m) + 60 * m, 194 * (1 - m) + 40 * m];
    });
    const out = fillContentAware(image, hole(W, H, x0, y0, x1, y1))!;
    let worst = 0;
    for (let deg = -72; deg <= -34; deg += 5) {
      const a = (deg * Math.PI) / 180, nx = Math.cos(a), ny = Math.sin(a), tx = cx + R * nx, ty = cy + R * ny;
      let best = 24, bestStep = -Infinity;
      for (let d = -20; d <= 20; d += 0.5) {
        const at = (u: number): number => { const q = (Math.round(ty + u * ny) * W + Math.round(tx + u * nx)) * 4; return (out[q]! + out[q + 1]! + out[q + 2]!) / 3; };
        const lo = at(d - 2), hi = at(d + 2);
        if (hi > 155 && lo < 125 && hi - lo > bestStep) { bestStep = hi - lo; best = d; }
      }
      worst = Math.max(worst, Math.abs(best));
    }
    expect(worst).toBeLessThan(3);
  });

  it('guards curved rims against loose slashes, opposite bends, tight selections, border drift, and healing bar masks', () => {
    const carried = (image: TextureFillImage, state: Uint8Array) => {
      const small = smallCopy(image, state, holesOf(state, null, image.width).get(0)!), reader = new Reader(small);
      return { small, lines: outlinesOf(small).flatMap((walk) => carriedThrough(reader, walk, raysAt(reader, walk))) };
    };
    // Double-rimmed bowl with one inner side occluded: outer rim carries, unpaired inner rim does not slash into it.
    const bowl = picture(440, 360, 6, (x, y) => {
      const r = Math.hypot(x - 220, y - 310);
      const o = Math.max(0, Math.min(1, 0.5 - (r - 210)));
      const i = x > 200 ? Math.max(0, Math.min(1, 0.5 - (r - 182))) : 0;
      const mix = (w: number, m: number, c: number): number => (w * (1 - o) + m * o) * (1 - i) + c * i;
      return [mix(215, 92, 150), mix(208, 58, 102), mix(198, 38, 72)];
    });
    const bowlLines = carried(bowl, hole(440, 360, 150, 70, 290, 210)).lines;
    expect(bowlLines.filter((line) => line.to !== null).length).toBe(1);
    expect(bowlLines.filter((line) => line.to === null).length).toBe(0);

    // Curved ray whose curvature opposes the chord bend must not pair with a straight end.
    const opposed = picture(320, 260, 0, (x, y) => {
      const m = Math.max(0, Math.min(1, 0.5 - (y - (x < 120 ? 130 + ((x - 120) ** 2) / 240 : 128))));
      return [215 * (1 - m) + 80 * m, 210 * (1 - m) + 60 * m, 200 * (1 - m) + 45 * m];
    });
    expect(carried(opposed, hole(320, 260, 110, 80, 210, 180)).lines.length).toBe(0);

    // Tight 60-degree curved selection where the chord leaves the hole still carries the rim along its arc.
    const arc = picture(500, 400, 6, (x, y) => {
      const m = Math.max(0, Math.min(1, 0.5 - (Math.hypot(x - 250, y - 320) - 180)));
      return [215 * (1 - m) + 90 * m, 208 * (1 - m) + 60 * m, 198 * (1 - m) + 42 * m];
    });
    const tight = new Uint8Array(500 * 400).fill(FILL_KNOWN);
    for (let y = 0; y < 400; y += 1) for (let x = 0; x < 500; x += 1) {
      const r = Math.hypot(x - 250, y - 320), deg = (Math.atan2(y - 320, x - 250) * 180) / Math.PI;
      if (Math.abs(r - 180) <= 18 && deg >= -120 && deg <= -60) tight[y * 500 + x] = FILL_HOLE;
    }
    expect(carried(arc, tight).lines.length).toBe(1);

    // Curved rim leaving the photo border does not project straight off-rim, and finds a narrow known strip along the arc.
    const border = picture(380, 320, 6, (x, y) => {
      const m = Math.max(0, Math.min(1, 0.5 - (Math.hypot(x - 180, y - 360) - 220)));
      return [215 * (1 - m) + 90 * m, 208 * (1 - m) + 60 * m, 198 * (1 - m) + 42 * m];
    });
    expect(carried(border, hole(380, 320, 260, 100, 380, 300)).lines.length).toBe(0);
    const strip = carried(border, hole(380, 320, 260, 100, 375, 300));
    expect(strip.lines.length).toBe(1);
    expect(Math.abs(strip.small.y0 + strip.lines[0]!.to!.p.y - (360 - Math.sqrt(220 ** 2 - 195 ** 2)))).toBeLessThan(3);

    // Foreshortened 3:1 rim (mug/bowl top) whose outer sides curve much faster than its flatter top still carries across.
    const mugTop = picture(560, 320, 6, (x, y) => {
      const q = Math.hypot((x - 280) / 240, (y - 190) / 80);
      const gx = (x - 280) / (240 * 240 * (q || 1)), gy = (y - 190) / (80 * 80 * (q || 1));
      const m = Math.max(0, Math.min(1, 0.5 - (q - 1) / (Math.hypot(gx, gy) || 1)));
      return [215 * (1 - m) + 90 * m, 208 * (1 - m) + 58 * m, 198 * (1 - m) + 40 * m];
    });
    expect(carried(mugTop, hole(560, 320, 114, 82, 446, 174)).lines.length).toBe(1);

    // Healing bar removal leaves curved rings alone rather than masking along straight tangents.
    const ring = picture(320, 320, 0, (x, y) => (Math.abs(Math.hypot(x - 160, y - 260) - 180) <= 7 ? [30, 30, 32] : [200, 200, 196]));
    const ringHole = new Uint8Array(320 * 320).fill(FILL_KNOWN);
    for (let i = 0; i < ringHole.length; i += 1) if (Math.hypot((i % 320) - 160, Math.floor(i / 320) - 80) < 42) ringHole[i] = FILL_HOLE;
    expect(setBarsAside(ring, ringHole).includes(FILL_IGNORED)).toBe(false);

    // An internal sheet edge inside a pile of papers beside the hole does not slash across the table to the horizon.
    const desk = picture(440, 320, 4, (x, y) => {
      if (y < 140) return [196, 160, 124];
      const top = 192 + 0.2 * (x - 306), mid = 204 + 0.2 * (x - 306), bot = 216 + 0.2 * (x - 306);
      if (x >= 306 && y >= top && y <= bot) return y < mid ? [220, 195, 168] : [178, 146, 120];
      return [138, 84, 48];
    });
    const deskLines = carried(desk, hole(440, 320, 90, 70, 310, 260)).lines;
    expect(deskLines.length).toBe(1);
    expect(deskLines[0]!.to).not.toBeNull();

    // A vertical T-junction seam inside a cabinet below a horizontal counter is still carried to the counter.
    const cabinet = picture(440, 360, 4, (x, y) => {
      if (y < 130) return [210, 204, 194];
      if (x >= 175 && x < 265) return x < 220 ? [110, 75, 45] : [155, 120, 85];
      return [180, 174, 164];
    });
    const cabLines = carried(cabinet, hole(440, 360, 120, 80, 320, 220)).lines;
    expect(cabLines.length).toBe(2);
    expect(cabLines.some((line) => line.to === null && line.by !== null)).toBe(true);

    // A straight edge whose tentative arc clamped out a stronger parallel sheet re-measures cleanly as straight.
    const clamped = picture(320, 220, 0, (x, y) => {
      const u = Math.max(0, x - 152), s1 = u <= 32 ? 110 + 0.0032 * u * (32 - u) : 110;
      const m1 = Math.max(0, Math.min(1, 0.5 + (y - s1))), m2 = u >= 34 ? Math.max(0, Math.min(1, 0.5 + (y - 112.8))) : 0;
      const mix = (a: number, b: number, c: number): number => (a * (1 - m1) + b * m1) * (1 - m2) + c * m2;
      return [mix(140, 182, 245), mix(100, 152, 240), mix(70, 128, 232)];
    });
    const clampedHole = hole(320, 220, 60, 60, 150, 160);
    const clampedSmall = smallCopy(clamped, clampedHole, holesOf(clampedHole, null, 320).get(0)!);
    const clampedRays = outlinesOf(clampedSmall).flatMap((walk) => raysAt(new Reader(clampedSmall), walk)).filter((r) => r.p.x > 100);
    expect(clampedRays.length).toBe(1);
    expect(clampedRays[0]!.share).toBeLessThan(0.6);
  });

  it('matches a naive pixel-by-pixel scan for holesOf across odd sizes, part maps, mixed roles and unaligned views', () => {
    const plainHolesOf = (state: Uint8Array, own: Uint8Array | null, width: number): Map<number, { x0: number; y0: number; x1: number; y1: number; pixels: number }> => {
      const holes = new Map<number, { x0: number; y0: number; x1: number; y1: number; pixels: number }>();
      for (let q = 0; q < state.length; q += 1) {
        if (state[q] !== FILL_HOLE) continue;
        const x = q % width, y = Math.floor(q / width), n = own ? own[q]! : 0;
        const known = holes.get(n);
        if (!known) holes.set(n, { x0: x, y0: y, x1: x + 1, y1: y + 1, pixels: 1 });
        else {
          known.pixels += 1;
          if (x < known.x0) known.x0 = x;
          if (x + 1 > known.x1) known.x1 = x + 1;
          if (y + 1 > known.y1) known.y1 = y + 1;
        }
      }
      return holes;
    };
    const parts = [0, 1, 2, 7, 255] as const;
    for (const [width, height] of [[1, 1], [1, 17], [17, 1], [3, 5], [13, 9], [37, 53]] as const) {
      const len = width * height;
      const states = [
        new Uint8Array(len).fill(FILL_KNOWN),
        new Uint8Array(len).fill(FILL_HOLE),
        Uint8Array.from({ length: len }, (_, q) => (q === 0 ? FILL_HOLE : FILL_KNOWN)),
        Uint8Array.from({ length: len }, (_, q) => (q === len - 1 ? FILL_HOLE : FILL_KNOWN)),
        Uint8Array.from({ length: len }, (_, q) => {
          const x = q % width, y = Math.floor(q / width);
          if ((x + y * 3) % 5 === 0) return FILL_HOLE;
          return (x * 7 + y) % 4 === 0 ? FILL_IGNORED : FILL_KNOWN;
        }),
      ];
      const ownMap = Uint8Array.from({ length: len }, (_, q) => {
        const x = q % width, y = Math.floor(q / width);
        return parts[(x * 3 + y * 5) % parts.length]!;
      });
      for (const state of states) {
        for (const own of [null, ownMap]) {
          expect([...holesOf(state, own, width).entries()]).toEqual([...plainHolesOf(state, own, width).entries()]);
        }
        for (const offset of [1, 3]) {
          const paddedState = new Uint8Array(len + offset + 2);
          paddedState.set(state, offset);
          const viewState = paddedState.subarray(offset, offset + len);
          const paddedOwn = new Uint8Array(len + offset + 2);
          paddedOwn.set(ownMap, offset);
          const viewOwn = paddedOwn.subarray(offset, offset + len);
          expect([...holesOf(viewState, null, width).entries()]).toEqual([...plainHolesOf(viewState, null, width).entries()]);
          expect([...holesOf(viewState, viewOwn, width).entries()]).toEqual([...plainHolesOf(viewState, viewOwn, width).entries()]);
        }
      }
    }
  });

  it('handles 1x1, empty, full and narrow odd-size alpha masks deterministically without mutating inputs or non-hole pixels', () => {
    const alphas = [0, 64, 128, 255] as const;
    const makeAlphaImage = (width: number, height: number): TextureFillImage => {
      const random = mulberry32(11), data = new Uint8ClampedArray(width * height * 4);
      for (let p = 0; p < width * height; p += 1) {
        const x = p % width, y = Math.floor(p / width), n = Math.floor((random() - 0.5) * 8);
        data.set([120 + (x % 30) + n, 140 + (y % 25) + n, 160 + n, alphas[(x * 3 + y * 5) % alphas.length]!], p * 4);
      }
      return { width, height, data };
    };

    const one = makeAlphaImage(1, 1);
    expect(fillContentAware(one, new Uint8Array([FILL_KNOWN]), { seed: 19 })).toBeNull();
    expect(fillContentAware(one, new Uint8Array([FILL_HOLE]), { seed: 19 })).toBeNull();

    const full = makeAlphaImage(41, 37);
    expect(fillContentAware(full, new Uint8Array(41 * 37).fill(FILL_HOLE), { seed: 19 })).toBeNull();

    const empty = makeAlphaImage(41, 37), emptyRoles = new Uint8Array(41 * 37).fill(FILL_KNOWN);
    const emptyRun1 = fillContentAware(empty, emptyRoles, { seed: 19 })!;
    const emptyRun2 = fillContentAware(empty, emptyRoles, { seed: 19 })!;
    expect(emptyRun1).toEqual(empty.data);
    expect(emptyRun2).toEqual(emptyRun1);

    const narrow = makeAlphaImage(41, 37), narrowRoles = hole(41, 37, 13, 12, 27, 25);
    const beforeData = narrow.data.slice(), beforeRoles = narrowRoles.slice();
    const run1 = fillContentAware(narrow, narrowRoles, { seed: 19 })!;
    const run2 = fillContentAware(narrow, narrowRoles, { seed: 19 })!;
    expect(narrow.data).toEqual(beforeData);
    expect(narrowRoles).toEqual(beforeRoles);
    expect(run1).toEqual(run2);
    for (let p = 0; p < narrowRoles.length; p += 1) {
      expect(run1[p * 4 + 3]).toBe(beforeData[p * 4 + 3]);
      if (narrowRoles[p] !== FILL_HOLE) {
        for (let c = 0; c < 3; c += 1) expect(run1[p * 4 + c]).toBe(beforeData[p * 4 + c]);
      }
    }
  });
});
