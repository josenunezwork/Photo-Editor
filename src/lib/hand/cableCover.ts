import { coverAlong, mergeCovers, type HandCover } from './shape';
import { bandOf, calmAlong, eyeColor, type HandPhoto, type HandPoint } from './snapPath';

/** So many rows to both sides of one say what runs along beside the line there, and it is asked every so many rows. */
const STRETCH = 60, EVERY = 8;
/** What is off the ground further out by more than the first, for the eye, belongs to the line; by more than the second, it is a thing of its own. */
const TRACE = 0.015, THING = 0.3;
/** What belongs to the line is about as strong all along: in its weakest quarter of rows at least so much as in its strongest. A wave or a leaf is not. */
const EVEN = 0.4;
/** Light that differs by less than this on the two sides changes across the line as a whole, as around a lamp, and is no trace of it. By more, another thing lies there. */
const SLOPE = 0.06;
/** Color off the ground that still counts as the cable's own, and rows to each side asked for it. */
const HUE = 0.02, HUE_NEAR = 14;
/** A thin shadow apart from the cable dips by at least this in lightness over so many rows on each side, without a bright ridge before it. */
const SHADE_DIP = 0.012, SHADE_STRETCH = 16, SHADE_BUMP = 0.01;
/** Both ends of a detached-shadow scan must sit on the same surface, and the shadow and its padding stay close in chroma. */
const SHADE_END_L = 0.12, SHADE_END_C = 0.055, SHADE_DIP_C = 0.035;

/** Light that changes by more than this over two pixels of the seen picture is an edge of another thing, and so far along the line it is felt. */
const EDGE = 0.055, NEAR = 12;

/** Endpoints where center-to-side contrast collapses below this share of the line's middle have entered wider hardware. */
const END_DROP = 0.35, END_MIN_CONTRAST = 0.05;

export interface CableCovers {
  (more?: number): HandCover | null;
  /** Farthest distance from the line reached by a detached shadow strip (0 when none was found), so callers keep enough fill surround. */
  readonly reach: number;
}

/**
 * What a cable or wire hides: as wide as it was felt, with its soft rim, and on either side what runs along with it
 * there, the thin shade it throws or a bit of its own edge. A pole it touches or a leaf it crosses is not part of it: a
 * fill that may not see them cannot carry them on.
 */
export const coverOfCable = (photo: HandPhoto, line: readonly HandPoint[], wide: number, scale: number): HandCover | null => coversOfCable(photo, line, wide, scale)?.() ?? null;

/**
 * The same cover, and wider ones: by `more` pixels on both sides wherever only open ground lies there, a shadow's soft
 * light and no edge of another thing. Null where that is less than half of the line.
 */
export function coversOfCable(photo: HandPhoto, line: readonly HandPoint[], wide: number, scale: number): CableCovers | null {
  const fine = Math.min(3, Math.max(1, scale)), rim = wide / 2 + 1.25 * fine, start = Math.ceil(rim), room = Math.ceil(Math.max(5 * fine, 1.2 * wide)), gap = Math.ceil(3 * fine), most = start + room;
  const every = Math.max(2, wide / 6), { stations, normals, colors, n, k, middle } = bandOf(photo, line, false, most + gap, every);
  const light = (i: number, o: number) => colors[(i * k + middle + o) * 3]!;
  const avgBand = (side: number, c: number) => Float32Array.from({ length: n }, (_, i) => { let s = 0; for (let o = most + 1; o <= most + gap; o += 1) s += colors[(i * k + middle + side * o) * 3 + c]! / gap; return s; });
  const grounds = [-1, 1].map((s) => avgBand(s, 0)), hues = [-1, 1].map((s) => [avgBand(s, 1), avgBand(s, 2)]);
  // The color of the cable itself, off the ground: the middle of all rows, for most of them lie on it.
  const mid = (v: number[]) => v.sort((p, q) => p - q)[v.length >> 1] ?? 0;
  const own2 = [1, 2].map((c) => mid(Array.from({ length: n }, (_, i) => colors[(i * k + middle) * 3 + c]! - (hues[0]![c - 1]![i]! + hues[1]![c - 1]![i]!) / 2)));
  const strong = Math.hypot(own2[0]!, own2[1]!);
  // Trim path endpoints that overshot into wider hardware (lamp base, socket cap) where line-vs-sides contrast disappears.
  let s0 = 0, s1 = n;
  if (n >= 12) {
    const gOff = Math.min(most, Math.ceil(wide * 0.65 + 2.5 * fine));
    const sideContrast = (i: number) => {
      const m = (i * k + middle) * 3, l = (i * k + middle - gOff) * 3, r = (i * k + middle + gOff) * 3;
      return Math.min(Math.hypot(colors[m]! - colors[l]!, colors[m + 1]! - colors[l + 1]!, colors[m + 2]! - colors[l + 2]!), Math.hypot(colors[m]! - colors[r]!, colors[m + 1]! - colors[r + 1]!, colors[m + 2]! - colors[r + 2]!));
    };
    const medContrast = mid(Array.from({ length: Math.max(1, Math.ceil(n * 0.6)) }, (_, j) => sideContrast(Math.floor(n * 0.2) + j)));
    if (medContrast >= END_MIN_CONTRAST) {
      const floor = Math.max(0.025, medContrast * END_DROP), maxTrim = Math.min(Math.floor(n * 0.18), Math.ceil(16 * fine / every)), back = Math.ceil((rim * 0.55) / every);
      while (s0 < maxTrim && sideContrast(s0) < floor) s0 += 1;
      if (s0 > 0) s0 = Math.min(Math.floor(n * 0.25), s0 + back);
      while (n - s1 < maxTrim && sideContrast(s1 - 1) < floor) s1 -= 1;
      if (s1 < n) s1 = Math.max(Math.ceil(n * 0.75), s1 - back);
    }
  }
  const kept = stations.slice(s0, s1), keptN = normals.slice(s0, s1);
  if (kept.length < 2) return null;
  const scratch = new Float32Array(2 * STRETCH), nearBuf = new Float32Array(9), blocks = Math.ceil(n / EVERY), blockReach: Float32Array[] = [];
  const [left, right] = [-1, 1].map((side, index) => {
    const own = grounds[index]!, slope = own.map((v, i) => { const more = grounds[1 - index]![i]! - v; return Math.abs(more) < SLOPE ? more / 2 / most : 0; });
    const beside = new Float32Array(blocks), found = Float32Array.from({ length: blocks }, (_, j) => {
      const from = Math.max(0, j * EVERY - STRETCH), to = Math.min(n, j * EVERY + STRETCH), len = to - from, view = scratch.subarray(0, len);
      const sortAt = (sign: number, o: number) => {
        for (let i = from; i < to; i += 1) view[i - from] = sign * (own[i]! - light(i, side * o)) + Math.min(0, sign * slope[i]! * (most - o));
        view.sort();
      };
      let lightReach = rim;
      for (const sign of [1, -1]) {
        sortAt(sign, start);
        if (view[(len * 0.25) | 0]! < Math.max(TRACE, EVEN * view[(len * 0.75) | 0]!) || view[(len * 0.5) | 0]! > THING) continue;
        let o = start + 1;
        while (o < most) { sortAt(sign, o); if (!(view[(len * 0.25) | 0]! > TRACE)) break; o += 1; }
        // What never ends is the light of the ground itself.
        if (o < start + room * 0.7) { lightReach = o + 0.5; break; }
      }
      // What is as light as the ground may still have a color of its own, as a gray cable on a tan floor.
      if (strong > HUE && j * EVERY >= s0 && j * EVERY < s1) {
        const [ga, gb] = hues[index]!, lo = Math.max(s0, j * EVERY - HUE_NEAR), hi = Math.min(s1, j * EVERY + HUE_NEAR), few = scratch.subarray(0, hi - lo);
        const hueAt = (o: number) => {
          for (let i = lo; i < hi; i += 1) {
            const at = (i * k + middle + side * o) * 3, da = colors[at + 1]! - ga![i]!, db = colors[at + 2]! - gb![i]!;
            const along = (da * own2[0]! + db * own2[1]!) / strong, across = Math.abs(da * own2[1]! - db * own2[0]!) / strong;
            few[i - lo] = across < 0.6 * along && along < 1.8 * strong ? along : 0;
          }
          few.sort();
          return few[(few.length * 0.25) | 0]!;
        };
        let last = 0;
        for (let o = start; o < most; o += 1) if (hueAt(o) > Math.max(HUE, strong * 0.5)) last = o; else if (last) break;
        if (last > start + 1 && last < most - 2 && last - start < wide * 1.1) beside[j] = last + 2 * fine;
      }
      return lightReach;
    });
    // Drop isolated single-block hue hits (e.g. touching same-colored hardware at an endpoint) before spreading.
    for (let j = 0; j < blocks; j += 1) if (beside[j] && !(beside[j - 1] || beside[j + 1])) beside[j] = 0;
    // It goes along with the line: one place where it does not show, or only one where it seems to, does not count.
    const reach = Float32Array.from({ length: blocks }, (_, j) => {
      const lo = Math.max(0, j - 4), len = Math.min(blocks, j + 5) - lo, view = nearBuf.subarray(0, len);
      view.set(found.subarray(lo, lo + len));
      return Math.max(view.sort()[len >> 1]!, beside[j]!, beside[j - 1] ?? 0, beside[j + 1] ?? 0);
    });
    blockReach.push(reach);
    return Float32Array.from({ length: n }, (_, i) => { const at = Math.min(blocks - 1, i / EVERY), a = at | 0; return reach[a]! + ((reach[a + 1] ?? reach[a]!) - reach[a]!) * (at - a); });
  }) as [Float32Array, Float32Array];
  const keptL = left.subarray(s0, s1), keptR = right.subarray(s0, s1);
  // A cable lifted off the floor throws a thin shadow apart from it; scan lazily past `middle` to three widths.
  const span = Math.ceil(3 * wide), oStep = wide > 24 ? 2 : 1, dip = new Float32Array(span + 1), px = new Float32Array(3);
  const maxDrift = Math.max(2, EVERY * every / 6), pad = Math.ceil(3 * fine), jStart = Math.floor(s0 / EVERY), jEnd = Math.ceil(s1 / EVERY);
  type Shade = { readonly c: number; readonly w: number; readonly r: number };
  const strips: { readonly side: number; readonly lo: number; readonly hi: number; readonly cand: readonly (Shade | null)[] }[] = [];
  let shadowReach = 0;
  const sample = (i: number, side: number, o: number): number => {
    if (o <= middle) { const p = (i * k + middle + side * o) * 3; px[0] = colors[p]!; px[1] = colors[p + 1]!; px[2] = colors[p + 2]!; }
    else eyeColor(photo, stations[i]!.x + normals[i]!.x * side * o, stations[i]!.y + normals[i]!.y * side * o, px, 0);
    return px[0]!;
  };
  const lim = (c: number, d: number, top: number) => (d > 1e-4 ? (top - 1 - c) / d : d < -1e-4 ? -c / d : most + span);
  [-1, 1].forEach((side, index) => {
    const reach = blockReach[index]!;
    const scanBlock = (j: number, refIn = 0): Shade | null => {
      const ci = Math.min(s1 - 1, Math.max(s0, j * EVERY)), p = stations[ci]!, nm = normals[ci]!, o0 = Math.ceil(reach[j]!);
      const m = Math.floor((Math.min(o0 + span, lim(p.x, nm.x * side, photo.width), lim(p.y, nm.y * side, photo.height)) - o0) / oStep) * oStep;
      const half = refIn ? EVERY : SHADE_STRETCH, from = Math.max(s0, j * EVERY - half), to = Math.min(s1, j * EVERY + half), len = to - from;
      if (m < Math.max(4, 3 * oStep) || len < 4) return null;
      const snap = (v: number) => Math.max(0, Math.min(m, Math.round(v / oStep) * oStep));
      const iStep = Math.max(1, len >> 3), ref0 = refIn ? Math.min(m - oStep, Math.max(oStep, snap(refIn - o0))) : 0, baseSpan = m - ref0;
      const mean3 = (u: number): readonly [number, number, number] => {
        let l = 0, a = 0, b = 0, cnt = 0;
        for (let i = from; i < to; i += iStep) { l += sample(i, side, o0 + u); a += px[1]!; b += px[2]!; cnt += 1; }
        return [l / cnt, a / cnt, b / cnt];
      };
      const d3 = (u: readonly number[], v: readonly number[]) => Math.hypot(u[0]! - v[0]!, u[1]! - v[1]!, u[2]! - v[2]!);
      const c0 = mean3(ref0), c1 = mean3(m);
      if (Math.abs(c1[0] - c0[0]) > SHADE_END_L || Math.hypot(c1[1] - c0[1], c1[2] - c0[2]) > SHADE_END_C) return null;
      let peak = 0, peakU = -1;
      for (let u = 0; u <= m; u += oStep) {
        const l = u === ref0 ? c0[0] : u === m ? c1[0] : mean3(u)[0];
        const d = c0[0] + (c1[0] - c0[0]) * ((u - ref0) / baseSpan) - l;
        dip[u] = d;
        if (u > 0 && u < (ref0 || m) && d > peak) { peak = d; peakU = u; }
      }
      if (peak < SHADE_DIP || peak > THING || peakU < oStep) return null;
      let l = peakU, r = peakU;
      while (l >= oStep && dip[l - oStep]! >= peak * 0.5) l -= oStep;
      while (r + oStep <= m && dip[r + oStep]! >= peak * 0.5) r += oStep;
      if (r >= m - oStep || r - l + 1 > wide * 1.3) return null;
      // Reject textured surfaces (e.g. wood grain) that rise into a bright ridge between the cable and a distant groove.
      if (!ref0) for (let u = oStep; u < l; u += oStep) if (dip[u]! < -SHADE_BUMP) return null;
      // Leave out any strip whose core or padding touches another thing (in lightness or chroma).
      for (let u = snap(l - pad); u <= snap(r + pad); u += oStep) {
        const sh = (u - ref0) / baseSpan, cu = mean3(u);
        if (Math.abs(dip[u]!) > THING || Math.hypot(cu[1] - c0[1] - (c1[1] - c0[1]) * sh, cu[2] - c0[2] - (c1[2] - c0[2]) * sh) > SHADE_DIP_C || d3(cu, c0) > THING || d3(cu, c1) > THING) return null;
      }
      if (!ref0) {
        const view = scratch.subarray(0, len), share = peakU / m;
        for (let i = from; i < to; i += 1) view[i - from] = sample(i, side, o0) * (1 - share) + sample(i, side, o0 + m) * share - sample(i, side, o0 + peakU);
        view.sort();
        if (view[(len * 0.25) | 0]! < Math.max(SHADE_DIP, EVEN * view[(len * 0.75) | 0]!) || view[(len * 0.75) | 0]! > THING) return null;
      }
      return { c: o0 + (l + r) / 2, w: r - l + 1 + 4 * fine, r: o0 + r };
    };
    const cand = Array.from({ length: blocks }, (_, j) => (j >= jStart && j < jEnd ? scanBlock(j) : null));
    for (let j = jStart; j < jEnd;) {
      if (!cand[j]) { j += 1; continue; }
      let end = j;
      while (end + 1 < jEnd && cand[end + 1] && Math.abs(cand[end + 1]!.c - cand[end]!.c) <= maxDrift) end += 1;
      if (end - j + 1 >= 3) {
        // Bridge up to two lift-off blocks where the shadow merges into the cover and darkens `o0`.
        let lo = j, hi = end;
        for (const dir of [-1, 1] as const) for (let step = 0; step < 2; step += 1) {
          const refJ = dir < 0 ? lo : hi, nb = refJ + dir, ref = cand[refJ]!;
          if (nb < jStart || nb >= jEnd || cand[nb] || ref.c - ref.w / 2 > Math.ceil(reach[refJ]!) + wide) break;
          const ext = scanBlock(nb, Math.max(ref.r + pad, Math.ceil(reach[nb]!) + (span >> 1)));
          if (!ext || Math.abs(ext.c - ref.c) > maxDrift || ext.c > ref.c + 2) break;
          cand[nb] = ext;
          if (dir < 0) lo = nb; else hi = nb;
        }
        if (Math.min(s1 - 1, hi * EVERY + EVERY - 1) - Math.max(s0, lo * EVERY) >= EVERY) {
          for (let b = lo; b <= hi; b += 1) shadowReach = Math.max(shadowReach, cand[b]!.c + cand[b]!.w / 2 + 2 * fine);
          strips.push({ side, lo, hi, cand });
        }
      }
      j = end + 1;
    }
  });
  return Object.assign((more = 0): HandCover | null => {
    const calm = more ? calmAlong(colors, n, k, false) : colors, near = Math.ceil(NEAR * fine / every);
    let places = 0;
    const edges = kept.map((_, i) => {
      let sum = 0;
      places = 0;
      for (const [side, reach] of [[-1, keptL], [1, keptR]] as const) for (let o = 2 * fine; o <= more + fine; o += fine) {
        const at = (j: number, off: number) => calm[(Math.min(n - 1, Math.max(0, s0 + i + j)) * k + middle + side * Math.min(middle, Math.round(reach[i]! + o + off))) * 3]!;
        places += 1;
        if (Math.hypot(at(0, fine) - at(0, -fine), (at(1, 0) - at(-1, 0)) * fine / every) > EDGE) sum += 1;
      }
      return sum;
    });
    // One edge blocks a stretch, single grains do not.
    const extra = edges.map((_, i) => { const around = edges.slice(Math.max(0, i - near), i + near + 1); return around.reduce((sum, v) => sum + v, 0) * 10 <= around.length * places ? more : 0; });
    if (more && extra.filter(Boolean).length * 2 < extra.length) return null;
    const own = extra.map((by, i) => keptL[i]! + keptR[i]! + 2 * by), size = own.reduce((widest, v) => Math.max(widest, v), 0);
    const main = coverAlong(kept.map((p, i) => { const off = (keptR[i]! - keptL[i]!) / 2; return { x: p.x + keptN[i]!.x * off, y: p.y + keptN[i]!.y * off, press: own[i]! / size }; }), size, 1.5 * fine, photo);
    if (!main || !strips.length) return main;
    const all: HandCover[] = [main];
    for (const { side, lo, hi, cand } of strips) {
      const i0 = Math.max(s0, lo * EVERY), i1 = Math.min(s1 - 1, hi * EVERY + EVERY - 1), raw: { x: number; y: number; w: number }[] = [];
      let maxW = 0;
      for (let i = i0; i <= i1; i += 1) {
        const at = Math.min(hi, Math.max(lo, i / EVERY)), a = at | 0, b = Math.min(hi, a + 1), t = at - a;
        const c = cand[a]!.c + (cand[b]!.c - cand[a]!.c) * t, w = cand[a]!.w + (cand[b]!.w - cand[a]!.w) * t + 2 * extra[i - s0]!;
        if (w > maxW) maxW = w;
        raw.push({ x: stations[i]!.x + normals[i]!.x * side * c, y: stations[i]!.y + normals[i]!.y * side * c, w });
      }
      const strip = coverAlong(raw.map(({ x, y, w }) => ({ x, y, press: w / maxW })), maxW, 1.5 * fine, photo);
      if (strip) all.push(strip);
    }
    return mergeCovers(all);
  }, { reach: shadowReach });
}
