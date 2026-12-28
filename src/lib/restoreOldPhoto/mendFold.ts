import type { Point } from '@/model/types';

import { bridgeLine, nearestOf, type LineHole } from './bridgeLine';
import { clampNum as clamp, medianOf as med, trackPath, type FoundFold } from './findFolds';
import type { FoundLine } from './findLines';
import { evenly } from './lineHole';
import { cutOut, layPatches, patchesWhereChanged, type Patch } from './patches';
import type { RestoreImage } from './restoreTypes';

/** Mends a rim-to-rim fold in disjoint along-fold tiles: lifts pale/shade bands, bridges the core, protects eyes/mouths. */
export interface MendedFold { readonly image: RestoreImage; readonly patches: Patch[]; readonly hasUnfilledFaceFeature: boolean }

/** Tones from here on may be cut off: how light they were is not known. Ground this much darker than such a tone shows a white thing, not paper light. */
const WHITE = 249;
const NEARLY = 20;
/** How much lighter than their share the darkest tones beside a fold are under a gray veil, in levels, and how far tones must reach to tell. */
const VEILED = 5;
const TELLING = 24;

const smooth = (v: number) => { const t = clamp(v, 0, 1); return t * t * (3 - 2 * t); };

function smoothSlowly(vals: Float64Array, wts: Float64Array, stiff: number): Float64Array {
  const n = vals.length, up = new Float64Array(n), out = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const b = i ? stiff : 0, a = i < n - 1 ? stiff : 0, own = wts[i]! + b + a - b * (i ? up[i - 1]! : 0);
    up[i] = a / own; out[i] = (wts[i]! * vals[i]! + b * (i ? out[i - 1]! : 0)) / own;
  }
  for (let i = n - 2; i >= 0; i -= 1) out[i]! += up[i]! * out[i + 1]!;
  return out;
}

function trackCore(strip: Float32Array, valid: Uint8Array, rows: number, out: number, stray: number, beside: number, halfEst: number): Float32Array {
  const across = 2 * out + 1, cS = clamp(Math.round(halfEst * 0.6), 1, 3), fD = Math.min(out - 1, beside + Math.max(8, Math.round(beside * 1.8)));
  const wAt = (r: number, t: number) => { const a = r * across + out + clamp(t, -out, out); return valid[a] ? Math.min(strip[a * 3]!, strip[a * 3 + 1]!, strip[a * 3 + 2]!) : 128; };
  const lAt = (r: number, t: number) => { const a = r * across + out + clamp(t, -out, out); return valid[a] ? 0.2126 * strip[a * 3]! + 0.7152 * strip[a * 3 + 1]! + 0.0722 * strip[a * 3 + 2]! : 128; };
  const raw = trackPath(rows, stray, 10, (i, t) => {
    let own = 0; for (let u = -cS; u <= cS; u += 1) own += wAt(i, t + u);
    own /= 2 * cS + 1;
    const lW = wAt(i, t - beside), rW = wAt(i, t + beside), rg = own - Math.max(lW, rW);
    let sig = rg > 8 && own > 150 ? Math.min(55, rg) : 0;
    if (sig < 12 && Math.max(lW, rW) > 175 && own > 165) {
      const fL = lAt(i, t - fD), fR = lAt(i, t + fD);
      if (Math.abs(fL - fR) < 38) {
        const sh = Math.abs((lAt(i, t - beside) - fL) - (lAt(i, t + beside) - fR)), cl = Math.abs(lAt(i, t - cS - 2) - lAt(i, t + cS + 2));
        if (sh > 12 && cl > 12) sig = Math.max(sig, Math.min(40, (sh + cl) * 0.45));
      }
    }
    return sig - 0.5 * Math.abs(t);
  });
  const rad = Math.max(2, Math.round(beside * 0.35));
  return Float32Array.from({ length: rows }, (_, i) => { let s = 0, n = 0; for (let j = Math.max(0, i - rad); j <= Math.min(rows - 1, i + rad); j += 1) { s += raw[j]!; n += 1; } return s / n; });
}

function measureCore(strip: Float32Array, valid: Uint8Array, mid: Float32Array, rows: number, out: number, maxCore: number, fb: number, unit: number, padU: number, isLifted: boolean) {
  const across = 2 * out + 1, bOff = Math.min(out - 3, maxCore + Math.max(2, Math.round(2 * unit)));
  const pxAt = (r: number, t: number) => {
    const a = r * across + out + clamp(Math.round(mid[r]! + t), -out, out);
    if (!valid[a]) return [128, 128, 128, 128, 0] as const;
    const x = strip[a * 3]!, y = strip[a * 3 + 1]!, z = strip[a * 3 + 2]!, lo = Math.min(x, y, z);
    return [x, y, z, lo, Math.max(x, y, z) - lo] as const;
  };
  const isPaper = (p: readonly [number, number, number, number, number], b: readonly [number, number, number, number, number], pk: number, strict: boolean) => {
    const toP = Math.abs(p[0] - 238) + Math.abs(p[1] - 233) + Math.abs(p[2] - 222), toB = Math.abs(p[0] - b[0]) + Math.abs(p[1] - b[1]) + Math.abs(p[2] - b[2]);
    if (toP < 56 && toB > (isLifted ? 34 : 40)) return true;
    const thr = b[3] + Math.max(6, (strict ? 0.24 : 0.14) * (pk - b[3]));
    return p[3] > thr && (!strict || (p[4] < 54 && p[3] > b[3] + 9));
  };
  const rawL = new Float32Array(rows), rawR = new Float32Array(rows), sL: number[] = [], sR: number[] = [], seen = new Uint8Array(rows);
  for (let i = 0; i < rows; i += 1) {
    const pk = Math.max(pxAt(i, -1)[3], pxAt(i, 0)[3], pxAt(i, 1)[3]), bL = pxAt(i, -bOff), bR = pxAt(i, bOff);
    if (pk < 152 || Math.min(bL[3], bR[3]) > 232 || (Math.min(pk - bL[3], pk - bR[3]) < 6 && !isPaper(pxAt(i, 0), bL, pk, false) && !isPaper(pxAt(i, 0), bR, pk, false))) continue;
    seen[i] = 1;
    const capL = bL[3] > 210 ? Math.min(maxCore, fb * 1.9) : maxCore, capR = bR[3] > 210 ? Math.min(maxCore, fb * 1.9) : maxCore;
    let l = 0.5, r = 0.5;
    while (l < capL && isPaper(pxAt(i, -l), bL, pk, l > fb * 1.45)) l += 0.5;
    while (r < capR && isPaper(pxAt(i, r), bR, pk, r > fb * 1.45)) r += 0.5;
    rawL[i] = l; rawR[i] = r; sL.push(l); sR.push(r);
  }
  const medL = sL.length > 10 ? med(sL) : fb, medR = sR.length > 10 ? med(sR) : fb;
  const pad = padU * unit, win = Math.max(1, Math.round(1.6 * unit)), coreL = new Float32Array(rows), coreR = new Float32Array(rows);
  for (let i = 0; i < rows; i += 1) {
    if (!seen[i]) { rawL[i] = medL; rawR[i] = medR; }
    rawL[i] = clamp(rawL[i]!, 0.8 * unit, maxCore); rawR[i] = clamp(rawR[i]!, 0.8 * unit, maxCore);
  }
  for (let i = 0; i < rows; i += 1) {
    let mL = 0, mR = 0;
    for (let j = Math.max(0, i - win); j <= Math.min(rows - 1, i + win); j += 1) { if (rawL[j]! > mL) mL = rawL[j]!; if (rawR[j]! > mR) mR = rawR[j]!; }
    coreL[i] = mL + pad; coreR[i] = mR + pad;
  }
  return { coreL, coreR };
}

interface BandModel { readonly bins: number; readonly binStep: number; readonly alpha: readonly [Float32Array, Float32Array]; readonly beta: readonly [Float32Array, Float32Array]; readonly str: readonly [Float64Array, Float64Array]; readonly hasBand: boolean; readonly ground: readonly [Float32Array, Float32Array]; readonly rowStep: number }

/** Band fitter: pure multiplicative on shade-only folds, affine (`a * g + bv`) on pale/mixed folds (or when dark tones are veiled). */
function fitBand(strip: Float32Array, valid: Uint8Array, mid: Float32Array, coreL: Float32Array, coreR: Float32Array, rows: number, out: number, maxB: number, unit: number, bandKind: 'pale' | 'shade' | 'mixed'): BandModel {
  const across = 2 * out + 1, rStep = Math.max(1, Math.round(unit)), sRows = Math.ceil(rows / rStep);
  const gL = new Float32Array(sRows * 3), gR = new Float32Array(sRows * 3), calm = new Uint8Array(sRows);
  for (let sr = 0; sr < sRows; sr += 1) {
    const row = Math.min(rows - 1, sr * rStep), m = Math.round(mid[row]!);
    let nL = 0, nR = 0; const sL = [0, 0, 0], sR = [0, 0, 0];
    for (let d = maxB; d <= out; d += 1) {
      const aL = row * across + out + clamp(m - d, -out, out), aR = row * across + out + clamp(m + d, -out, out);
      if (valid[aL]) { for (let c = 0; c < 3; c += 1) sL[c]! += strip[aL * 3 + c]!; nL += 1; }
      if (valid[aR]) { for (let c = 0; c < 3; c += 1) sR[c]! += strip[aR * 3 + c]!; nR += 1; }
    }
    if (nL < 3 || nR < 3) continue;
    let step = 0;
    for (let c = 0; c < 3; c += 1) { gL[sr * 3 + c] = sL[c]! / nL; gR[sr * 3 + c] = sR[c]! / nR; step = Math.max(step, Math.abs(gL[sr * 3 + c]! - gR[sr * 3 + c]!)); }
    if (step < 44) calm[sr] = 1;
  }

  /**
   * Whether a gray veil lies on both sides, and not only light and shade: a veil lifts the darkest tones more than their share. Told by how many tones there are of
   * each kind, near the fold and behind the band: to pick the dark places by the ground behind them makes every lively ground look veiled. Null where the ground is too calm to tell.
   */
  const lifted = [-1, 1].flatMap((sgn) => {
    const near: number[] = [], far: number[] = [];
    for (let row = 0; row < rows; row += rStep) {
      const m = Math.round(mid[row]!), from = Math.ceil((sgn < 0 ? coreL[row]! : coreR[row]!) + unit);
      for (let d = from; d <= out; d += 1) {
        if (d > maxB * 0.5 && d < maxB) continue;
        const a = row * across + out + clamp(m + sgn * d, -out, out);
        if (valid[a]) (d < maxB ? near : far).push(0.2126 * strip[a * 3]! + 0.7152 * strip[a * 3 + 1]! + 0.0722 * strip[a * 3 + 2]!);
      }
    }
    if (near.length < 60 || far.length < 60) return [];
    const [n, f] = [near, far].map((tones) => { const all = Float32Array.from(tones).sort(); return { dark: all[Math.floor(all.length * 0.05)]!, middle: all[all.length >> 1]! }; }) as [{ dark: number; middle: number }, { dark: number; middle: number }];
    return f.middle - f.dark < TELLING ? [] : [n.dark - f.dark * Math.max(1, n.middle / Math.max(1, f.middle))];
  }), isVeiled = lifted.length ? lifted.reduce((sum, value) => sum + value, 0) / lifted.length > VEILED : null;

  const binStep = Math.max(1, Math.round(unit * 0.5)), bins = Math.ceil(maxB / binStep) + 1, gSpan = 2 * maxB + (out - maxB);
  const alpha: [Float32Array, Float32Array] = [new Float32Array(bins * 3).fill(1), new Float32Array(bins * 3).fill(1)];
  const beta: [Float32Array, Float32Array] = [new Float32Array(bins * 3), new Float32Array(bins * 3)];
  const gAt = (sr: number, sd: number, c: number) => { const u = clamp(sd / gSpan + 0.5, 0, 1); return gL[sr * 3 + c]! * (1 - u) + gR[sr * 3 + c]! * u; };

  const gs = new Float32Array(sRows), is = new Float32Array(sRows), aHi = bandKind === 'pale' ? 1.0 : 1.5;
  for (let s = 0; s < 2; s += 1) {
    const sgn = s ? 1 : -1;
    for (let b = 0; b < bins; b += 1) {
      const dist = b * binStep, taper = dist >= maxB ? 0 : Math.min(1, (maxB - dist) / Math.max(2, maxB * 0.22));
      if (taper <= 0) continue;
      for (let c = 0; c < 3; c += 1) {
        let cnt = 0, sD = 0, sG = 0, dkD = 0, dkN = 0;
        for (let sr = 0; sr < sRows; sr += 1) if (calm[sr]) {
          const row = Math.min(rows - 1, sr * rStep), a = row * across + out + clamp(Math.round(mid[row]! + sgn * dist), -out, out);
          if (dist < (s ? coreR[row]! : coreL[row]!) || !valid[a]) continue;
          const gv = gAt(sr, sgn * dist, c), iv = strip[a * 3 + c]!;
          if (gv >= 6 && gv <= 246 && iv >= 4 && iv <= 250) { gs[cnt] = gv; is[cnt] = iv; sD += iv - gv; sG += gv; cnt += 1; if (gv < 110) { dkD += iv - gv; dkN += 1; } }
        }
        if (cnt < 20) continue;
        const mD = sD / cnt, mG = sG / cnt, pureShade = bandKind === 'shade' && !(isVeiled ?? (dkN >= 8 && dkD / dkN > 3));
        let a = pureShade || mD < 0 ? clamp((mG + 6 + mD) / Math.max(20, mG + 6), 0.38, aHi) : clamp(1 - mD / Math.max(38, 215 - mG), 0.36, aHi);
        let bv = pureShade || mD < 0 ? 0 : clamp((1 - Math.min(1, a)) * 215, 0, 145);
        const aPrior = a;
        for (let it = 0; it < 2; it += 1) {
          let wS = 0, wg = 0, wi = 0, sxx = 0, sxy = 0, num = 0, den = 0;
          for (let k = 0; k < cnt; k += 1) {
            const g = gs[k]!, iv = is[k]!, pred = pureShade ? (g + 6) * a - 6 : a * g + bv;
            const w = Math.min(1, 7 / Math.max(1, Math.abs(pred - iv)));
            wS += w; wg += w * g; wi += w * iv; num += w * (g + 6) * (iv + 6); den += w * (g + 6) * (g + 6);
          }
          if (pureShade) { if (den > 10) a = clamp(num / den, 0.38, aHi); bv = 0; }
          else if (wS >= 8) {
            const gB = wg / wS, iB = wi / wS;
            for (let k = 0; k < cnt; k += 1) { const w = Math.min(1, 7 / Math.max(1, Math.abs(a * gs[k]! + bv - is[k]!))), dg = gs[k]! - gB; sxx += w * dg * dg; sxy += w * dg * (is[k]! - iB); }
            a = clamp((sxy + wS * 28 * aPrior) / (sxx + wS * 28), 0.36, aHi); bv = clamp(iB - a * gB, 0, 145);
            // Less than no veil there is not: then it is light or shade alone, which leaves black as it is.
            if (iB < a * gB) a = clamp(iB / Math.max(1, gB), 0.36, aHi);
          }
        }
        alpha[s]![b * 3 + c] = 1 + (a - 1) * taper; beta[s]![b * 3 + c] = bv * taper;
      }
    }
    let first = -1;
    for (let b = 0; b < bins; b += 1) if (Math.abs(alpha[s]![b * 3]! - 1) * 128 + Math.abs(beta[s]![b * 3]!) > 0.35) { first = b; break; }
    for (let c = 0; c < 3; c += 1) {
      const ac = Float32Array.from({ length: bins }, (_, b) => alpha[s]![(b < first ? first : b) * 3 + c]!);
      const bc = Float32Array.from({ length: bins }, (_, b) => beta[s]![(b < first ? first : b) * 3 + c]!);
      for (let b = 0; b < bins; b += 1) {
        const taper = b * binStep >= maxB ? 0 : Math.min(1, (maxB - b * binStep) / Math.max(2, maxB * 0.22)), rad = b < 4 ? 1 : 2;
        let sa = 0, sb = 0, n = 0;
        for (let u = Math.max(0, b - rad); u <= Math.min(bins - 1, b + rad); u += 1) { sa += ac[u]!; sb += bc[u]!; n += 1; }
        alpha[s]![b * 3 + c] = 1 + (sa / n - 1) * taper; beta[s]![b * 3 + c] = (sb / n) * taper;
      }
    }
  }
  let maxMag = 0;
  for (let s = 0; s < 2; s += 1) for (let i = 0; i < bins * 3; i += 1) maxMag = Math.max(maxMag, Math.abs((alpha[s]![i]! - 1) * 128 + beta[s]![i]!));
  if (maxMag < 1.0) return { bins, binStep, alpha, beta, str: [new Float64Array(rows), new Float64Array(rows)], hasBand: false, ground: [gL, gR], rowStep: rStep };

  const fitStr = (s: 0 | 1) => {
    const sgn = s ? 1 : -1, found = new Float64Array(sRows).fill(1), sure = new Float64Array(sRows);
    for (let sr = 0; sr < sRows; sr += 1) if (calm[sr]) {
      const row = Math.min(rows - 1, sr * rStep), cE = s ? coreR[row]! : coreL[row]!;
      let dot = 0, pp = 0, yy = 0, n = 0;
      for (let b = 0; b < bins; b += 1) {
        const d = b * binStep, a = row * across + out + clamp(Math.round(mid[row]! + sgn * d), -out, out);
        if (d < cE + 0.5 * unit || d >= maxB * 0.9 || !valid[a]) continue;
        for (let c = 0; c < 3; c += 1) {
          const gv = gAt(sr, sgn * d, c), iv = strip[a * 3 + c]!;
          if (iv >= 250 || gv >= 246) continue;
          const pr = (alpha[s]![b * 3 + c]! - 1) * gv + beta[s]![b * 3 + c]!, obs = iv - gv;
          dot += obs * pr; pp += pr * pr; yy += obs * obs; n += 1;
        }
      }
      if (n < 6 || pp < 14) continue;
      const se = clamp(dot / pp, 0.35, 1.5);
      found[sr] = se; sure[sr] = pp / (14 + Math.max(0, yy - 2 * se * dot + se * se * pp) / n) / n;
    }
    const stiff = Math.max(30, (18 * unit) / 0.025);
    let sm = smoothSlowly(found, sure, stiff);
    sm = smoothSlowly(found, sure.map((w, sr) => w / (1 + ((found[sr]! - sm[sr]!) / 0.25) ** 2)), stiff);
    return Float64Array.from({ length: rows }, (_, r) => { const f = r / rStep, i0 = Math.min(sRows - 1, Math.floor(f)), i1 = Math.min(sRows - 1, i0 + 1), v = sm[i0]! * (1 - f + i0) + sm[i1]! * (f - i0); return Number.isFinite(v) ? clamp(v, 0.35, 1.5) : 1; });
  };
  return { bins, binStep, alpha, beta, str: [fitStr(0), fitStr(1)], hasBand: true, ground: [gL, gR], rowStep: rStep };
}

function liftCh(band: BandModel, row: number, s: 0 | 1, far: number, c: number, orig: number): number {
  const f = far / band.binStep, b0 = Math.min(band.bins - 1, Math.floor(f)), b1 = Math.min(band.bins - 1, b0 + 1), fr = f - b0, str = band.str[s][row]!;
  const a = clamp(1 + str * (band.alpha[s][b0 * 3 + c]! * (1 - fr) + band.alpha[s][b1 * 3 + c]! * fr - 1), 0.36, 1.65);
  const bv = str * (band.beta[s][b0 * 3 + c]! * (1 - fr) + band.beta[s][b1 * 3 + c]! * fr);
  const now = clamp(bv < 0.5 ? (orig + 6) / a - 6 : (orig - bv) / a, 0, 255);
  if (orig < WHITE || now >= orig) return now;
  // Paper light on white ground is cut off: it is as white as the ground behind it. On darker ground it is a white thing in the photo.
  const behind = band.ground[s][Math.min(band.ground[s].length / 3 - 1, Math.round(row / band.rowStep)) * 3 + c]!;
  return behind < now - NEARLY ? orig : Math.max(now, Math.min(orig, behind));
}

/** Detects eye/mouth crossings via smooth skin halo + paired eye geometry. */
function detectFace({ width, height, data }: RestoreImage, way: readonly Point[], side: readonly Point[], mid: Float32Array, coreL: Float32Array, coreR: Float32Array, unit: number) {
  const rows = way.length, protect = new Float32Array(rows);
  if (rows < 40 * unit) return { protect, hasFaceFeature: false };
  const at = (x: number, y: number) => (clamp(Math.round(y), 0, height - 1) * width + clamp(Math.round(x), 0, width - 1)) * 4;
  const lum = (a: number) => 0.2126 * data[a]! + 0.7152 * data[a + 1]! + 0.0722 * data[a + 2]!;
  const isSkin = (a: number) => {
    const r = data[a]!, g = data[a + 1]!, b = data[a + 2]!;
    if (r < 28 || r <= g || g < b - 3) return false;
    const cb = 128 - 0.1687 * r - 0.3313 * g + 0.5 * b, cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * b;
    return cb >= 77 && cb <= 130 && cr >= 131 && cr <= 176 && r - b >= 10 && (r > 60 ? g > b : (r - b) / r >= 0.16);
  };
  const isEyeAt = (ex: number, ey: number, sL: number, sSat: number) => {
    if (ex < 26 * unit || ey < 44 * unit || ex >= width - 26 * unit || ey >= height - 30 * unit) return false;
    const rx = Math.round(18 * unit), ry = Math.round(10 * unit), st = Math.max(2, Math.round(3 * unit));
    let dk = 0, br = 0, tot = 0, skB = 0, skF = 0, ck = 0;
    for (let oy = -ry; oy <= ry; oy += st) for (let ox = -rx; ox <= rx; ox += st) {
      const a = at(ex + ox, ey + oy), l = lum(a), sat = Math.max(data[a]!, data[a + 1]!, data[a + 2]!) - Math.min(data[a]!, data[a + 1]!, data[a + 2]!);
      tot += 1;
      if (l < Math.min(68, Math.max(18, sL * 0.58))) dk += 1;
      if (sat < Math.min(24, sSat * 0.65) && l > Math.max(56, Math.min(sL * 1.12, sL + 18))) br += 1;
    }
    if (tot < 12 || dk < 2 || br < 1 || dk > tot * 0.54) return false;
    for (let ox = -rx; ox <= rx; ox += st * 2) {
      ck += 1;
      if (isSkin(at(ex + ox, ey + 24 * unit))) skB += 1;
      if (isSkin(at(ex + ox, ey - 44 * unit))) skF += 1;
    }
    return skB >= ck * 0.5 && skF >= ck * 0.35;
  };
  const hasPartner = (px: number, py: number, sL: number, sSat: number, mouth: boolean) => {
    const dy0 = mouth ? -Math.round(300 * unit) : -Math.round(24 * unit), dy1 = mouth ? -Math.round(52 * unit) : Math.round(24 * unit);
    const dxMax = Math.round(300 * unit), dxMin = mouth ? 0 : Math.round(48 * unit), st = Math.max(8, Math.round(14 * unit));
    let lHit = false, rHit = false;
    for (let dy = dy0; dy <= dy1; dy += st) for (let dx = -dxMax; dx <= dxMax; dx += st) {
      if (Math.abs(dx) < dxMin || !isEyeAt(px + dx, py + dy, sL, sSat)) continue;
      if (!mouth) { if (isSkin(at(px + dx * 0.5, py + dy * 0.5))) return true; }
      else { if (dx < -15 * unit) lHit = true; else if (dx > 15 * unit) rHit = true; if (lHit && rHit) return true; }
    }
    return false;
  };

  const bStep = Math.max(4, Math.round(6 * unit)), blocks = Math.ceil(rows / bStep), raw = new Uint8Array(blocks);
  const rad = Math.round(48 * unit), hSt = Math.max(5, Math.round(7 * unit)), pr = Math.max(3, Math.round(5 * unit)), pSt = Math.max(1, Math.round(1.5 * unit));
  for (let b = 0; b < blocks; b += 1) {
    const row = Math.min(rows - 1, b * bStep);
    if (coreL[row]! + coreR[row]! < 2.4 * unit) continue;
    const px = way[row]!.x + side[row]!.x * mid[row]!, py = way[row]!.y + side[row]!.y * mid[row]!;
    let n = 0, dS = 0, sL = 0, sCb = 0, sCr = 0, sCb2 = 0, sCr2 = 0, sSat = 0, lS = 0, lT = 0, rS = 0, rT = 0, tS = 0, tT = 0, bS = 0, bT = 0;
    for (let dy = -rad; dy <= rad; dy += hSt) for (let dx = -rad; dx <= rad; dx += hSt) {
      if (Math.hypot(dx, dy) < 12 * unit || px + dx < 2 || py + dy < 2 || px + dx >= width - 2 || py + dy >= height - 2) continue;
      const a = at(px + dx, py + dy), ok = isSkin(a);
      if (dx < 0) { lT += 1; if (ok) lS += 1; } else { rT += 1; if (ok) rS += 1; }
      if (dy < 0) { tT += 1; if (ok) tS += 1; } else { bT += 1; if (ok) bS += 1; }
      if (!ok) continue;
      const r = data[a]!, g = data[a + 1]!, bl = data[a + 2]!, l0 = lum(a), cb = 128 - 0.1687 * r - 0.3313 * g + 0.5 * bl, cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * bl;
      n += 1; dS += Math.abs(l0 - lum(at(px + dx + 2, py + dy))) + Math.abs(l0 - lum(at(px + dx, py + dy + 2))); sL += l0; sCb += cb; sCr += cr; sCb2 += cb * cb; sCr2 += cr * cr; sSat += Math.max(r, g, bl) - Math.min(r, g, bl);
    }
    if (n < 12 || !lT || !rT || !tT || !bT || dS / (2 * n) >= 10) continue;
    const tSh = tS / tT, bSh = bS / bT, mL = sL / n, mCr = sCr / n, mSat = sSat / n;
    if (!((tSh >= 0.28 && bSh >= 0.28) || (Math.max(lS / lT, rS / rT) >= 0.36 && Math.min(tSh, bSh) >= 0.14))) continue;
    if (Math.sqrt(Math.max(0, sCb2 / n - (sCb / n) ** 2)) >= 6.0 || Math.sqrt(Math.max(0, sCr2 / n - mCr * mCr)) >= 6.5) continue;

    let dk = 0, sc = 0, lR = 0, lD = 0, sk = 0, tot = 0;
    for (let ds = -pr; ds <= pr; ds += pSt) {
      const rI = clamp(row + ds, 0, rows - 1);
      for (const sgn of [-1, 1] as const) for (let d = 1; d <= Math.round(4.5 * unit); d += pSt) {
        const t = mid[rI]! + sgn * ((sgn < 0 ? coreL[row]! : coreR[row]!) + d), a = at(way[rI]!.x + side[rI]!.x * t, way[rI]!.y + side[rI]!.y * t);
        const r = data[a]!, g = data[a + 1]!, bl = data[a + 2]!, l = lum(a), sat = Math.max(r, g, bl) - Math.min(r, g, bl), cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * bl;
        tot += 1;
        if (isSkin(a)) sk += 1;
        if (l < Math.min(68, Math.max(18, mL * 0.58))) dk += 1;
        if (sat < Math.min(24, mSat * 0.65) && l > Math.max(56, Math.min(mL * 1.12, mL + 18))) sc += 1;
        if (cr > mCr + 4.5 && l < mL + 15 && l > 35) lR += 1;
        if (l < mL - 16 && l > mL * 0.25 && cr >= mCr - 2) lD += 1;
      }
    }
    if (tot < 16 || sk < tot * 0.12) continue;
    if ((dk >= Math.max(3, tot * 0.06) && sc >= Math.max(1, tot * 0.02) && hasPartner(px, py, mL, mSat, false))
      || (lR >= Math.max(5, tot * 0.10) && (lD >= 3 || sc >= 2) && hasPartner(px, py, mL, mSat, true))) raw[b] = 1;
  }
  let any = false;
  const hit = new Uint8Array(blocks);
  for (let b = 0; b < blocks; b += 1) if (raw[b] && ((b > 0 && raw[b - 1]) || (b + 1 < blocks && raw[b + 1]))) { hit[b] = 1; any = true; }
  if (!any) return { protect, hasFaceFeature: false };
  for (let b = 0; b < blocks; b += 1) {
    const near = hit[b] ? 1 : ((b > 0 && hit[b - 1]) || (b + 1 < blocks && hit[b + 1])) ? 0.35 : 0;
    for (let r = b * bStep; r < Math.min(rows, (b + 1) * bStep); r += 1) protect[r] = smooth(near);
  }
  return { protect, hasFaceFeature: true };
}

export function mendFold(photo: RestoreImage, fold: FoundFold | FoundLine, longEdge: number, onProgress?: (share: number) => void, inPlace = false): MendedFold {
  const { width, height, data } = photo, unit = Math.max(0.5, longEdge / 1500);
  const way = evenly(fold.points, Math.max(2, Math.round(3 * unit))), rows = way.length;
  if (rows < 12) return { image: photo, patches: [], hasUnfilledFaceFeature: false };
  const span = Math.max(6, Math.round(14 * unit));
  const side = way.map((_, i) => { const a = way[Math.max(0, i - span)]!, b = way[Math.min(rows - 1, i + span)]!, f = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (a.y - b.y) / f, y: (b.x - a.x) / f }; });

  const foldKind: 'pale' | 'shade' | 'mixed' = 'bandKind' in fold ? fold.bandKind : 'shade';
  const foldB = 'bandLeft' in fold ? Math.max(fold.bandLeft, fold.bandRight) : 18 * unit;
  const maxB = foldKind === 'pale' ? Math.round(clamp(foldB + 2 * unit, 13 * unit, 22 * unit)) : Math.round(clamp(foldB + 3 * unit, 16 * unit, 25 * unit));
  const out = maxB + Math.max(6, Math.round(7 * unit)), across = 2 * out + 1;
  const strip = new Float32Array(rows * across * 3), valid = new Uint8Array(rows * across);
  for (let i = 0; i < rows; i += 1) for (let t = -out; t <= out; t += 1) {
    const fx = way[i]!.x + side[i]!.x * t, fy = way[i]!.y + side[i]!.y * t, a = i * across + t + out;
    if (fx < -6 || fy < -6 || fx > width + 5 || fy > height + 5) continue;
    const cx = clamp(fx, 0, width - 1.001), cy = clamp(fy, 0, height - 1.001), x0 = Math.min(width - 2, Math.max(0, Math.floor(cx))), y0 = Math.min(height - 2, Math.max(0, Math.floor(cy)));
    const dx = clamp(cx - x0, 0, 1), dy = clamp(cy - y0, 0, 1), i00 = (y0 * width + x0) * 4, i01 = i00 + width * 4;
    if (data[i00 + 3] !== 255 || data[i01 + 7] !== 255) continue;
    valid[a] = 1;
    for (let c = 0; c < 3; c += 1) strip[a * 3 + c] = (data[i00 + c]! * (1 - dx) + data[i00 + 4 + c]! * dx) * (1 - dy) + (data[i01 + c]! * (1 - dx) + data[i01 + 4 + c]! * dx) * dy;
  }
  onProgress?.(0.1);

  const stray = Math.max(4, Math.round(7 * unit)), beside = Math.max(Math.round(fold.halfWidth * 1.6 + 3 * unit), Math.round(6 * unit));
  const mid = trackCore(strip, valid, rows, out, stray, beside, fold.halfWidth);
  const maxCore = Math.min(maxB - 3, Math.max(7, Math.round(Math.max(fold.halfWidth * 2.8, 10.5 * unit))));
  const pre = measureCore(strip, valid, mid, rows, out, maxCore, Math.max(1.5 * unit, fold.halfWidth), unit, 0.85, false);
  const band = fitBand(strip, valid, mid, pre.coreL, pre.coreR, rows, out, maxB, unit, foldKind);
  if (band.hasBand) for (let i = 0; i < rows; i += 1) for (let t = -out; t <= out; t += 1) {
    const a = i * across + t + out, d = t - mid[i]!, far = Math.abs(d);
    if (valid[a] && far < maxB) for (let c = 0; c < 3; c += 1) strip[a * 3 + c] = liftCh(band, i, d < 0 ? 0 : 1, far, c, strip[a * 3 + c]!);
  }
  onProgress?.(0.2);

  const post = measureCore(strip, valid, mid, rows, out, maxCore, Math.max(1.5 * unit, fold.halfWidth), unit, 1.0, true);
  const coreL = Float32Array.from({ length: rows }, (_, i) => Math.max(pre.coreL[i]!, post.coreL[i]!));
  const coreR = Float32Array.from({ length: rows }, (_, i) => Math.max(pre.coreR[i]!, post.coreR[i]!));
  const { protect: faceProtect, hasFaceFeature } = detectFace(photo, way, side, mid, coreL, coreR, unit);
  onProgress?.(0.28);

  const reachMap = maxB + stray + 2, feather = Math.max(1, 0.85 * unit), bridgePad = feather;
  const chunk = Math.max(128, Math.round(220 * unit)), rowPad = Math.ceil(reachMap) + 12, unit2500 = Math.max(0.5, longEdge / 2500);
  const allPatches: Patch[] = [];

  for (let r0 = 0; r0 < rows; r0 += chunk) {
    const r1 = Math.min(rows, r0 + chunk), s0 = Math.max(0, r0 - rowPad), s1 = Math.min(rows - 1, r1 - 1 + rowPad);
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    for (let i = s0; i <= s1; i += 1) { const p = way[i]!; if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
    const tx0 = Math.max(0, Math.floor(x0 - reachMap)), ty0 = Math.max(0, Math.floor(y0 - reachMap));
    const tw = Math.min(width, Math.ceil(x1 + reachMap) + 1) - tx0, th = Math.min(height, Math.ceil(y1 + reachMap) + 1) - ty0;
    if (tw <= 0 || th <= 0) continue;

    const tN = s1 - s0 + 1;
    const tWay = Array.from({ length: tN }, (_, k) => ({ x: way[s0 + k]!.x + side[s0 + k]!.x * mid[s0 + k]! - tx0, y: way[s0 + k]!.y + side[s0 + k]!.y * mid[s0 + k]! - ty0 }));
    const tSide = side.slice(s0, s1 + 1);
    const tL = Array.from({ length: tN }, (_, k) => coreL[s0 + k]! + bridgePad), tR = Array.from({ length: tN }, (_, k) => coreR[s0 + k]! + bridgePad);
    const tileBefore = cutOut(photo, { x: tx0, y: ty0, width: tw, height: th }), tileLifted = new Uint8Array(tileBefore.data), cover = new Float32Array(tw * th);
    const placed = nearestOf({ width: tw, height: th, way: tWay }, reachMap);
    let anyCore = false;

    for (let a = 0; a < placed.length; a += 1) {
      const k = placed[a]!; if (k < 0 || tileBefore.data[a * 4 + 3] !== 255) continue;
      const gi = s0 + k, t = ((a % tw) + 0.5 - tWay[k]!.x) * tSide[k]!.x + (Math.floor(a / tw) + 0.5 - tWay[k]!.y) * tSide[k]!.y, far = Math.abs(t);
      if (band.hasBand && far < maxB) for (let c = 0; c < 3; c += 1) tileLifted[a * 4 + c] = Math.round(liftCh(band, gi, t < 0 ? 0 : 1, far, c, tileBefore.data[a * 4 + c]!));
      const cL = coreL[gi]!, cR = coreR[gi]!;
      if (gi < r0 || gi >= r1 || t < -cL - feather || t > cR + feather) continue;
      const outD = t < -cL ? -cL - t : t > cR ? t - cR : 0;
      let cov = outD > 0 ? smooth(1 - outD / feather) : 1;
      const fp = faceProtect[gi]!;
      if (fp > 0.01) { const u = clamp((t + cL) / Math.max(1, cL + cR), 0, 1); cov *= 1 - fp + fp * (Math.min(u, 1 - u) < 0.28 ? 1 : 0.56); }
      if (cov > 0.005) { cover[a] = cov; anyCore = true; }
    }

    const hole: LineHole = { width: tw, height: th, cover, way: tWay, side: tSide, left: tL, right: tR, white: null, unit: unit2500 };
    const bridged = anyCore ? bridgeLine({ width: tw, height: th, data: tileLifted }, hole, () => false) : { width: tw, height: th, data: tileLifted };
    const tileOut = new Uint8Array(tileBefore.data);
    for (let a = 0; a < placed.length; a += 1) { const k = placed[a]!; if (k >= 0 && s0 + k >= r0 && s0 + k < r1) for (let c = 0; c < 3; c += 1) tileOut[a * 4 + c] = bridged.data[a * 4 + c]!; }
    allPatches.push(...patchesWhereChanged(tileBefore, { width: tw, height: th, data: tileOut }, tx0, ty0));
    onProgress?.(0.28 + 0.72 * (r1 / rows));
  }

  const target: RestoreImage = inPlace ? photo : { width, height, data: new Uint8Array(data) };
  layPatches(target, allPatches);
  return { image: target, patches: allPatches, hasUnfilledFaceFeature: hasFaceFeature };
}
