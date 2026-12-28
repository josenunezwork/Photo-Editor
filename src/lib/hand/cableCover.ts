import { coverAlong, type HandCover, type PressedPoint } from './shape';
import { bandOf, calmAlong, eyeColor, type HandPhoto, type HandPoint } from './snapPath';
import { continuesPastEnd } from './softRest';

/** So many rows to both sides of one say what runs along beside the line there, and it is asked every so many rows. */
const STRETCH = 60, LOCAL_STRETCH = 22, EVERY = 8;
/** What is off the ground further out by more than the first, for the eye, belongs to the line; by more than the second, it is a thing of its own. */
const TRACE = 0.015, THING = 0.3;
/** What belongs to the line is about as strong all along: in its weakest quarter of rows at least so much as in its strongest. A wave or a leaf is not. */
const EVEN = 0.4;
/** Light that differs by less than this on the two sides changes across the line as a whole, as around a lamp, and is no trace of it. By more, another thing lies there. */
const SLOPE = 0.06;
/** Color off the ground that still counts as the cable's own, and rows to each side asked for it. */
const HUE = 0.02, HUE_NEAR = 14;
/** A thin shadow apart from the cable dips by at least this in lightness over so many rows on each side, without a bright ridge before it; deeper dips are crevices or other objects. */
const SHADE_DIP = 0.012, SHADE_MAX_DIP = 0.16, SHADE_STRETCH = 16, SHADE_BUMP = 0.01;
/** Both ends of a detached-shadow scan must sit on the same surface, and the shadow and its padding stay close in chroma. */
const SHADE_END_L = 0.12, SHADE_END_C = 0.055, SHADE_DIP_C = 0.035;

/** Light that changes by more than this over two pixels of the seen picture is an edge of another thing, and so far along the line it is felt. */
const EDGE = 0.055, NEAR = 12;

/** Endpoints where center-to-side contrast collapses below this share of the line's middle have entered wider hardware. */
const END_DROP = 0.35, END_MIN_CONTRAST = 0.05;

export interface CableCoverOptions {
  /** Skip `continuesPastEnd` at artificial interior splits of a multi-chunk cable. */
  readonly isInteriorStart?: boolean;
  readonly isInteriorEnd?: boolean;
}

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
export const coverOfCable = (photo: HandPhoto, line: readonly HandPoint[], wide: number, scale: number, options?: CableCoverOptions): HandCover | null => coversOfCable(photo, line, wide, scale, options)?.() ?? null;

/**
 * The same cover, and wider ones: by `more` pixels on both sides wherever only open ground lies there, a shadow's soft
 * light and no edge of another thing. Null where that is less than half of the line.
 */
export function coversOfCable(photo: HandPhoto, line: readonly HandPoint[], wide: number, scale: number, options?: CableCoverOptions): CableCovers | null {
  const fine = Math.min(3, Math.max(1, scale)), rim = wide / 2 + 1.25 * fine, start = Math.ceil(rim), room = Math.ceil(Math.max(5 * fine, 1.2 * wide)), gap = Math.ceil(3 * fine), most = start + room;
  const every = Math.max(2, wide / 6), { stations, normals, colors, n, k, middle } = bandOf(photo, line, false, most + gap, every);
  const light = (i: number, o: number) => colors[(i * k + middle + o) * 3]!;
  // 5-station along-path smoothed lightness so single-pixel wall grain does not drown out faint attached shadows.
  const smoothL = new Float32Array(n * k);
  for (let i = 0; i < n; i += 1) {
    const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2), inv = 1 / (b - a + 1);
    for (let c = 0; c < k; c += 1) {
      let s = 0;
      for (let j = a; j <= b; j += 1) s += colors[(j * k + c) * 3]!;
      smoothL[i * k + c] = s * inv;
    }
  }
  const sLight = (i: number, o: number) => smoothL[i * k + middle + o]!;
  const avgBand = (side: number, c: number) => Float32Array.from({ length: n }, (_, i) => { let s = 0; for (let o = most + 1; o <= most + gap; o += 1) s += colors[(i * k + middle + side * o) * 3 + c]! / gap; return s; });
  const grounds = [-1, 1].map((s) => avgBand(s, 0)), hues = [-1, 1].map((s) => [avgBand(s, 1), avgBand(s, 2)]);
  // The color of the cable itself, off the ground: the middle of all rows, for most of them lie on it.
  const mid = (v: number[]) => v.sort((p, q) => p - q)[v.length >> 1] ?? 0;
  const cableDiff = mid(Array.from({ length: n }, (_, i) => 0.5 * (grounds[0]![i]! + grounds[1]![i]!) - light(i, 0)));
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
  let extraReach = 0;
  const [left, right] = [-1, 1].map((side, index) => {
    const own = grounds[index]!, slope = own.map((v, i) => { const more = grounds[1 - index]![i]! - v; return Math.abs(more) < SLOPE ? more / 2 / most : 0; });
    const beside = new Float32Array(blocks), found = Float32Array.from({ length: blocks }, (_, j) => {
      const from = Math.max(0, j * EVERY - STRETCH), to = Math.min(n, j * EVERY + STRETCH), len = to - from, view = scratch.subarray(0, len);
      const sortAt = (sign: number, o: number, smoothed = false) => {
        const readL = smoothed ? sLight : light;
        for (let i = from; i < to; i += 1) view[i - from] = sign * (own[i]! - readL(i, side * o)) + Math.min(0, sign * slope[i]! * (most - o));
        view.sort();
      };
      let lightReach = rim;
      for (const sign of [1, -1]) {
        const ci = Math.min(n - 1, j * EVERY), oppSide = grounds[1 - index]!;
        const sameGround = Math.abs(own[ci]! - oppSide[ci]!) < SHADE_END_L;
        const useSmooth = sign === 1 && sameGround;
        sortAt(sign, start, useSmooth);
        const q50 = view[(len * 0.5) | 0]!;
        if (view[(len * 0.25) | 0]! < Math.max(TRACE, EVEN * view[(len * 0.75) | 0]!) || q50 > THING) continue;
        // Require `start` to differ from the OPPOSITE side's ground too (when both sides share one surface):
        // otherwise `own` is merely sitting on a detached shadow (sign=-1) or across a wall-to-table step (sign=+1).
        if (sameGround) {
          let oppDiff = 0;
          for (let i = from; i < to; i += 1) oppDiff += sign * (oppSide[i]! - light(i, side * start));
          if (oppDiff / len < TRACE * 0.5) continue;
        }
        let o = start + 1;
        const darkTail = sign === 1 && q50 <= SHADE_MAX_DIP && sameGround;
        const stopAt = darkTail ? Math.max(0.006, q50 * 0.22) : TRACE;
        while (o < most) { sortAt(sign, o, useSmooth); if (!(view[(len * 0.25) | 0]! > stopAt)) break; o += 1; }
        let wavy = false;
        if (darkTail) for (let u = o + 1; u < most; u += 1) {
          sortAt(1, u, useSmooth);
          if (view[(len * 0.5) | 0]! < -SHADE_BUMP || view[(len * 0.25) | 0]! > Math.max(TRACE, q50 * 0.55)) { wavy = true; break; }
        }
        // What never ends is the light of the ground itself.
        if (!wavy && o < (darkTail ? most - 1 : start + room * 0.7)) { lightReach = o + (darkTail ? 1.5 * fine : 0.5); break; }
      }
      // Drifting shadows (and locally wider bright rims of tapered pale cords) often touch the cable only along a shorter local stretch.
      if (j * EVERY >= s0 && j * EVERY < s1) {
        const ci = Math.min(s1 - 1, Math.max(s0, j * EVERY)), oppSide = grounds[1 - index]!, oppL = oppSide[ci]!;
        const [ga, gb] = hues[index]!, [oa, ob] = hues[1 - index]!;
        if (Math.abs(own[ci]! - oppL) < SHADE_END_L && Math.hypot(ga![ci]! - oa![ci]!, gb![ci]! - ob![ci]!) < SHADE_END_C) {
          for (const sign of [1, -1] as const) {
            if (sign === 1 && lightReach !== rim) continue;
            if (sign === -1 && cableDiff > -0.04) continue;
            const halfLocal = sign === -1 ? 10 : LOCAL_STRETCH;
            const lFrom = Math.max(s0, j * EVERY - halfLocal), lTo = Math.min(s1, j * EVERY + halfLocal), lLen = lTo - lFrom;
            if (lLen < 6) continue;
            const lView = scratch.subarray(0, lLen);
            const scanStart = sign === -1 ? Math.max(1, start - Math.ceil(fine)) : start;
            let oppDiff = 0;
            for (let i = lFrom; i < lTo; i += 1) oppDiff += sign * (oppSide[i]! - sLight(i, side * scanStart));
            const sortLocal = (o: number) => {
              for (let i = lFrom; i < lTo; i += 1) lView[i - lFrom] = sign * (own[i]! - sLight(i, side * o)) + Math.min(0, sign * slope[i]! * (most - o));
              lView.sort();
            };
            sortLocal(scanStart);
            const q25 = lView[(lLen * 0.25) | 0]!, q50 = lView[(lLen * 0.5) | 0]!, q75 = lView[(lLen * 0.75) | 0]!;
            const maxQ50 = sign === 1 ? SHADE_MAX_DIP : Math.max(THING, Math.abs(cableDiff) * 1.5);
            const minQ25 = sign === 1 ? Math.max(TRACE, EVEN * q75) : Math.max(0.06, EVEN * q75);
            if (oppDiff / lLen < TRACE * 0.5 || q25 < minQ25 || q50 > maxQ50) continue;
            let o = scanStart + 1, achromatic = true;
            const maxO = sign === 1 ? most : Math.min(most, start + Math.ceil(Math.max(4 * fine, wide * 0.85)));
            const tailCut = sign === 1 ? Math.max(TRACE * 0.4, q50 * 0.15) : Math.max(TRACE, q50 * 0.25);
            while (o < maxO) {
              const at = (ci * k + middle + side * o) * 3;
              if (sign === 1 && Math.hypot(colors[at + 1]! - ga![ci]!, colors[at + 2]! - gb![ci]!) > SHADE_DIP_C) { achromatic = false; break; }
              sortLocal(o);
              if (!(lView[(lLen * 0.25) | 0]! > tailCut)) break;
              o += 1;
            }
            // Reject periodic wood grain: if brightness bounces above ground or dips again right past the shadow.
            let wavy = false;
            if (sign === 1) for (let u = o + 1; u < most; u += 1) {
              sortLocal(u);
              if (lView[(lLen * 0.5) | 0]! < -SHADE_BUMP || lView[(lLen * 0.25) | 0]! > Math.max(TRACE, q50 * 0.5)) { wavy = true; break; }
            }
            const reachedPast = sign === 1 ? o > start + 1 : o >= start - 1;
            if (achromatic && !wavy && reachedPast && o < maxO - 1) {
              if (sign === 1) lightReach = o + 1.5 * fine;
              else beside[j] = Math.max(beside[j]!, o + 1.5 * fine);
              break;
            }
          }
        }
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
      const r = Math.max(view.sort()[len >> 1]!, beside[j]!, beside[j - 1] ?? 0, beside[j + 1] ?? 0);
      if (r > rim + 56 && r > extraReach) extraReach = r;
      return r;
    });
    blockReach.push(reach);
    return Float32Array.from({ length: n }, (_, i) => { const at = Math.min(blocks - 1, i / EVERY), a = at | 0; return reach[a]! + ((reach[a + 1] ?? reach[a]!) - reach[a]!) * (at - a); });
  }) as [Float32Array, Float32Array];
  const keptL = left.subarray(s0, s1), keptR = right.subarray(s0, s1);
  // A cable lifted off the floor throws a thin shadow apart from it; scan lazily past `middle` to ~3.3 widths.
  const span = Math.ceil(3.3 * wide), oStep = wide > 24 ? 2 : 1, dip = new Float32Array(span + 1), prof = new Float32Array((span + 1) * 3), px = new Float32Array(3);
  const maxDrift = Math.max(2, EVERY * every / 5), pad = Math.ceil(3 * fine), jStart = Math.floor(s0 / EVERY), jEnd = Math.ceil(s1 / EVERY);
  type Shade = { readonly c: number; readonly w: number; readonly r: number; readonly p: number };
  const strips: { readonly side: number; readonly lo: number; readonly hi: number; readonly cand: readonly (Shade | null)[] }[] = [];
  const sample = (i: number, side: number, o: number): number => {
    if (o <= middle) { const p = (i * k + middle + side * o) * 3; px[0] = colors[p]!; px[1] = colors[p + 1]!; px[2] = colors[p + 2]!; }
    else eyeColor(photo, stations[i]!.x + normals[i]!.x * side * o, stations[i]!.y + normals[i]!.y * side * o, px, 0);
    return px[0]!;
  };
  const lim = (c: number, d: number, top: number) => (d > 1e-4 ? (top - 1 - c) / d : d < -1e-4 ? -c / d : most + span);
  [-1, 1].forEach((side, index) => {
    const reach = blockReach[index]!, oppGround = grounds[1 - index]!, oppHue = hues[1 - index]!;
    const scanBlock = (j: number, refIn = 0, fading = false, maxOut = 0): Shade | null => {
      const ci = Math.min(s1 - 1, Math.max(s0, j * EVERY)), p = stations[ci]!, nm = normals[ci]!, o0 = Math.ceil(reach[j]!);
      const outerLim = maxOut > o0 ? Math.min(o0 + span, maxOut) : o0 + span;
      const m = Math.floor((Math.min(outerLim, lim(p.x, nm.x * side, photo.width), lim(p.y, nm.y * side, photo.height)) - o0) / oStep) * oStep;
      const half = fading ? Math.max(2, EVERY >> 2) : refIn ? EVERY : SHADE_STRETCH, from = Math.max(s0, j * EVERY - half), to = Math.min(s1, j * EVERY + half), len = to - from;
      if (m < Math.max(4, 3 * oStep) || len < 4) return null;
      const iStep = Math.max(1, len >> 3), ref0 = refIn ? Math.min(m - oStep, Math.max(oStep, Math.round((refIn - o0) / oStep) * oStep)) : 0, baseSpan = m - ref0;
      for (let u = 0; u <= m; u += oStep) {
        let l = 0, a = 0, b = 0, cnt = 0;
        for (let i = from; i < to; i += iStep) { l += sample(i, side, o0 + u); a += px[1]!; b += px[2]!; cnt += 1; }
        prof[u * 3] = l / cnt; prof[u * 3 + 1] = a / cnt; prof[u * 3 + 2] = b / cnt;
      }
      const minPeak = fading ? SHADE_DIP * 0.25 : SHADE_DIP;
      let l0 = prof[ref0 * 3]!, a0 = prof[ref0 * 3 + 1]!, b0 = prof[ref0 * 3 + 2]!, dl = prof[m * 3]! - l0, da = prof[m * 3 + 1]! - a0, db = prof[m * 3 + 2]! - b0;
      let attached = false;
      // When the shadow touches `o0` and darkens it, anchor on the outer ground ONLY if the opposite side matches
      // the outer ground much more closely than `o0` does (never on a wall-to-table step edge).
      if (!ref0 && dl > SHADE_DIP && Math.abs(oppGround[ci]! - prof[m * 3]!) < Math.min(0.085, dl * 0.85)
        && oppGround[ci]! - l0 > dl * 1.15
        && Math.hypot(oppHue[0]![ci]! - prof[m * 3 + 1]!, oppHue[1]![ci]! - prof[m * 3 + 2]!) < SHADE_END_C
        && Math.hypot(a0 - prof[m * 3 + 1]!, b0 - prof[m * 3 + 2]!) < SHADE_DIP_C) {
        l0 = prof[m * 3]!; a0 = prof[m * 3 + 1]!; b0 = prof[m * 3 + 2]!; dl = 0; da = 0; db = 0; attached = true;
      }
      if (Math.abs(dl) > SHADE_END_L || Math.hypot(da, db) > SHADE_END_C) return null;
      let peak = 0, peakU = -1;
      for (let u = 0; u <= m; u += oStep) {
        const d = l0 + dl * ((u - ref0) / baseSpan) - prof[u * 3]!;
        dip[u] = d;
        const okU = attached ? u >= 0 && u < m : u > 0 && u < (ref0 || m);
        if (okU && d > peak) { peak = d; peakU = u; }
      }
      if (peak < minPeak || peak > SHADE_MAX_DIP || (!attached && peakU < oStep)) return null;
      // A detached shadow dip must stand out over any cross-ground step (rejects gentle wall-to-table horizon corners).
      if (!attached && !ref0 && peak < Math.abs(dl) * 0.45) return null;
      let l = peakU, r = peakU;
      while (l >= oStep && dip[l - oStep]! >= peak * 0.5) l -= oStep;
      while (r + oStep <= m && dip[r + oStep]! >= peak * 0.5) r += oStep;
      if (r >= m - oStep || r - l + 1 > wide * 1.75) return null;
      // Walk out to the 15% Gaussian tail so fill boundaries anchor on clean ground rather than the 50%-dark half-max rim.
      let l2 = l, r2 = r;
      const tailCut = Math.max(SHADE_DIP * 0.25, peak * 0.15);
      while (l2 >= oStep && dip[l2 - oStep]! >= tailCut && r2 - (l2 - oStep) + 1 <= wide * 2.6) l2 -= oStep;
      while (r2 + oStep <= m && dip[r2 + oStep]! >= tailCut && (r2 + oStep) - l2 + 1 <= wide * 2.6) r2 += oStep;
      const loU = Math.max(0, Math.round((l2 - pad) / oStep) * oStep), hiU = Math.min(m, Math.round((r2 + pad) / oStep) * oStep);
      // A detached shadow must dip below BOTH its own local flanks (invariant to wall gradients, rejects monotonic step edges).
      if (!attached && !ref0 && Math.min(prof[loU * 3]! - prof[peakU * 3]!, prof[hiU * 3]! - prof[peakU * 3]!) < minPeak * 0.4) return null;
      // Reject bright ridges (e.g. wood grain) before or right beside the dip, secondary dark streaks past it, or foreign objects.
      const outerBump = Math.max(0.022, peak * 0.55);
      for (let u = oStep; u < m; u += oStep) {
        if (!ref0 && !attached && u < l && dip[u]! < -SHADE_BUMP) return null;
        if (!ref0 && u > r2 && u <= r2 + 2 * pad && dip[u]! < -SHADE_BUMP * 1.35) return null;
        if (!ref0 && u > r2 && dip[u]! < -outerBump) return null;
        if (!ref0 && u > r2 + pad && dip[u]! >= Math.max(SHADE_DIP * 1.4, peak * 0.55)) return null;
        if (u < loU || u > hiU) continue;
        const sh = (u - ref0) / baseSpan, q = u * 3, ul = prof[q]!, ua = prof[q + 1]!, ub = prof[q + 2]!;
        if (Math.abs(dip[u]!) > SHADE_MAX_DIP + 0.04 || Math.hypot(ua - a0 - da * sh, ub - b0 - db * sh) > SHADE_DIP_C
          || Math.hypot(ul - l0, ua - a0, ub - b0) > THING || Math.hypot(ul - l0 - dl, ua - a0 - da, ub - b0 - db) > THING) return null;
      }
      // Reject striped/wood-grain textures: if the opposite side has comparable cross-normal lightness ripples
      // (excluding a single dark foreign object > THING), a dip on this side is texture rather than an isolated shadow.
      if (!ref0 && !attached) {
        let oppMaxDev = 0, oppSpan = 0;
        const oLo = start, oHi = Math.min(middle, most);
        if (oHi - oLo >= 4) {
          let sA = 0, sB = 0, cntE = 0;
          for (let i = from; i < to; i += iStep) { sA += sample(i, -side, oLo); sB += sample(i, -side, oHi); cntE += 1; }
          const lA = sA / cntE, lB = sB / cntE;
          oppSpan = Math.abs(lB - lA);
          if (oppSpan < SHADE_END_L) {
            for (let o = oLo + oStep; o < oHi; o += oStep) {
              let sO = 0;
              for (let i = from; i < to; i += iStep) sO += sample(i, -side, o);
              const dev = Math.abs(sO / cntE - (lA + (lB - lA) * ((o - oLo) / (oHi - oLo))));
              if (dev > oppMaxDev) oppMaxDev = dev;
            }
            if (oppMaxDev < THING && oppMaxDev >= Math.max(SHADE_DIP * 1.1, peak * 0.55)) return null;
          }
        }
      }
      if (!ref0 && !fading) {
        const view = scratch.subarray(0, len), share = peakU / m;
        // 3-station along-path mean keeps speckled grounds (concrete, stucco) from drowning a consistent shadow dip.
        const rawD = new Float32Array(len);
        for (let i = from; i < to; i += 1) rawD[i - from] = (attached ? sample(i, side, o0 + m) : sample(i, side, o0) * (1 - share) + sample(i, side, o0 + m) * share) - sample(i, side, o0 + peakU);
        for (let k0 = 0; k0 < len; k0 += 1) {
          const a = Math.max(0, k0 - 1), b = Math.min(len - 1, k0 + 1);
          let s = 0; for (let u = a; u <= b; u += 1) s += rawD[u]!;
          view[k0] = s / (b - a + 1);
        }
        view.sort();
        if (view[(len * 0.25) | 0]! < Math.max(SHADE_DIP, EVEN * view[(len * 0.75) | 0]!) || view[(len * 0.75) | 0]! > SHADE_MAX_DIP) return null;
      }
      return { c: o0 + (l2 + r2) / 2, w: r2 - l2 + 1 + 5 * fine, r: o0 + r2, p: peak };
    };
    const cand: (Shade | null)[] = Array.from({ length: blocks }, (_, j) => (j >= jStart && j < jEnd ? scanBlock(j) : null));
    // Bridge isolated single-block misses between two agreeing shadow blocks (e.g. where width grazed the limit).
    for (let j = jStart + 1; j < jEnd - 1; j += 1) {
      if (!cand[j] && cand[j - 1] && cand[j + 1] && Math.abs(cand[j + 1]!.c - cand[j - 1]!.c) <= 2 * maxDrift) {
        const a = cand[j - 1]!, b = cand[j + 1]!;
        cand[j] = { c: (a.c + b.c) / 2, w: (a.w + b.w) / 2, r: (a.r + b.r) / 2, p: (a.p + b.p) / 2 };
      }
    }
    for (let j = jStart; j < jEnd;) {
      if (!cand[j]) { j += 1; continue; }
      let end = j;
      while (end + 1 < jEnd && cand[end + 1] && Math.abs(cand[end + 1]!.c - cand[end]!.c) <= maxDrift) end += 1;
      if (end - j + 1 >= 3) {
        // Bridge up to 8 blocks at each end where the shadow either merges into the cover or fades out smoothly.
        let lo = j, hi = end;
        for (const dir of [-1, 1] as const) for (let step = 0; step < 8; step += 1) {
          const refJ = dir < 0 ? lo : hi, nb = refJ + dir, ref = cand[refJ]!;
          if (nb < jStart || nb >= jEnd || cand[nb]) break;
          // Anchor the outer probe near the previous block's outer rim so nearby object shadows never distort `dl`.
          const localOut = Math.max(Math.ceil(reach[nb]!) + Math.ceil(wide * 1.6), Math.ceil(ref.r + 3 * pad));
          const tryMerge = ref.c - ref.w / 2 <= Math.ceil(reach[refJ]!) + wide
            ? scanBlock(nb, Math.max(ref.r + pad, Math.ceil(reach[nb]!) + (span >> 1)), true, localOut)
            : null;
          const merged = tryMerge && Math.abs(tryMerge.c - ref.c) <= maxDrift * 1.6 && tryMerge.c <= ref.c + 2 ? tryMerge : null;
          const ext = merged ?? scanBlock(nb, 0, true, localOut) ?? scanBlock(nb, 0, true);
          const driftLim = merged ? maxDrift * 1.6 : maxDrift * 1.25;
          if (!ext || Math.abs(ext.c - ref.c) > driftLim) break;
          cand[nb] = ext;
          if (dir < 0) lo = nb; else hi = nb;
        }
        // Reject strips that continue past an in-bounds cable endpoint without the cable itself continuing (seams, horizons).
        // Always probe past the untrimmed `stations` endpoints so hardware trimming (`s0..s1`) neither probes inside the
        // cable nor bypasses seam rejection when a cable enters a lamp base or socket.
        const cableContinues = (atEnd: 0 | 1, far: number): boolean => (Math.abs(cableDiff) >= 0.025
          ? continuesPastEnd(photo, stations, normals, atEnd, 0, far, wide, Math.sign(cableDiff) * 0.08)
          : continuesPastEnd(photo, stations, normals, atEnd, 0, far, wide, 0.08)
            || continuesPastEnd(photo, stations, normals, atEnd, 0, far, wide, -0.08));
        const farStart = Math.max(8, wide, cand[lo]!.w * 0.85), farEnd = Math.max(8, wide, cand[hi]!.w * 0.85);
        const contStart = !options?.isInteriorStart && lo <= jStart + 2
          && continuesPastEnd(photo, stations, normals, 0, side * cand[lo]!.c, farStart, wide, Math.max(0.05, cand[lo]!.p * 5))
          && !cableContinues(0, farStart);
        const contEnd = !options?.isInteriorEnd && hi >= jEnd - 3
          && continuesPastEnd(photo, stations, normals, 1, side * cand[hi]!.c, farEnd, wide, Math.max(0.05, cand[hi]!.p * 5))
          && !cableContinues(1, farEnd);
        if (!contStart && !contEnd && Math.min(s1 - 1, hi * EVERY + EVERY - 1) - Math.max(s0, lo * EVERY) >= EVERY) {
          // If a drifting shadow tapers smoothly into the cable near an end, carry its fading tail to the end.
          for (const dir of [-1, 1] as const) {
            for (let step = 1; step <= 6; step += 1) {
              const prevJ = dir < 0 ? lo : hi, nb = prevJ + dir, ref = cand[prevJ]!;
              if (nb < jStart || nb >= jEnd || cand[nb]) break;
              const ci = Math.min(s1 - 1, Math.max(s0, nb * EVERY)), ownL = grounds[index]![ci]!, oppL = oppGround[ci]!;
              if (Math.abs(ownL - oppL) >= SHADE_END_L) break;
              const o0 = Math.ceil(reach[nb]!);
              // Follow a faint fading shadow dip at the previous offset or as it merges into `start`.
              const targetO = Math.max(start, Math.min(most + span - 2, Math.round(ref.c)));
              const dipAtTarget = ownL - sample(ci, side, targetO);
              const dipAtRim = ownL - sample(ci, side, start);
              const useRim = dipAtRim >= dipAtTarget && ref.c - ref.w * 0.5 <= o0 + wide;
              const dipNow = useRim ? dipAtRim : dipAtTarget;
              const useO = useRim ? start : targetO;
              if (dipNow < SHADE_DIP * 0.22 || dipNow > SHADE_MAX_DIP) break;
              cand[nb] = { c: useO, w: Math.max(wide * 0.9, ref.w * 0.94), r: useO + ref.w * 0.5, p: dipNow };
              if (dir < 0) lo = nb; else hi = nb;
            }
          }
          for (let b = lo; b <= hi; b += 1) extraReach = Math.max(extraReach, cand[b]!.c + cand[b]!.w / 2 + 2 * fine);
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
    const own = extra.map((by, i) => keptL[i]! + keptR[i]! + 2 * by);
    let size = own.reduce((widest, v) => Math.max(widest, v), 0);
    const pts: PressedPoint[] = kept.map((p, i) => { const off = (keptR[i]! - keptL[i]!) / 2; return { x: p.x + keptN[i]!.x * off, y: p.y + keptN[i]!.y * off, press: own[i]! }; });
    for (const { side, lo, hi, cand } of strips) {
      const i0 = Math.max(s0, lo * EVERY), i1 = Math.min(s1 - 1, hi * EVERY + EVERY - 1);
      for (let i = i0; i <= i1; i += 1) {
        const at = Math.min(hi, Math.max(lo, i / EVERY)), a = at | 0, b = Math.min(hi, a + 1), t = at - a;
        const c = cand[a]!.c + (cand[b]!.c - cand[a]!.c) * t, w = cand[a]!.w + (cand[b]!.w - cand[a]!.w) * t + 2 * extra[i - s0]!;
        if (w > size) size = w;
        pts.push({ x: stations[i]!.x + normals[i]!.x * side * c, y: stations[i]!.y + normals[i]!.y * side * c, press: w, lifted: i === i0 });
      }
    }
    return coverAlong(pts.map((p) => ({ ...p, press: p.press! / size })), size, 1.5 * fine, photo);
  }, { reach: extraReach });
}
