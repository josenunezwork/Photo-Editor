import { rgbToOklab } from '@/lib/hand/naturalTint';
import { LINEAR } from '@/lib/hand/patch';

import type { ColorOldThingKind } from './colorOldCases';

export interface Plane { readonly width: number; readonly height: number; readonly data: Uint8Array }

export interface TruthMask {
  readonly width: number;
  readonly height: number;
  readonly truth: Uint8Array;
  readonly eyes: Uint8Array | null;
  readonly teeth: Uint8Array | null;
  readonly hair: Uint8Array | null;
}

export interface ColorOldJudged {
  readonly missing: number;
  readonly tooMuch: number;
  readonly iou: number;
  readonly eyeChroma: number;
  readonly teethChroma: number;
  readonly hairSpill: number;
  readonly hardRim: number;
  readonly lightDrift: number;
  readonly midChroma: number;
  readonly targetChroma: number;
  readonly hiRatio: number | null;
  readonly loRatio: number | null;
  readonly p90Chroma: number;
  readonly hueErr: number;
  readonly paperCast: number;
}

export const rgb8ToOklab = (r8: number, g8: number, b8: number): readonly [number, number, number] =>
  rgbToOklab(LINEAR[r8]!, LINEAR[g8]!, LINEAR[b8]!);

export function hexToOklab(hex: string): readonly [number, number, number] {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return [0.5, 0, 0];
  return rgb8ToOklab(parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16));
}

export function decodeRle(runs: readonly number[], length: number): Uint8Array {
  const out = new Uint8Array(length);
  let at = 0, v = 0;
  for (const r of runs) {
    if (v) out.fill(1, at, Math.min(length, at + r));
    at += r;
    v = 1 - v;
  }
  return out;
}

function farFrom(set: (at: number) => boolean, width: number, height: number): Float32Array {
  const far = new Float32Array(width * height);
  for (let i = 0; i < far.length; i += 1) far[i] = set(i) ? 0 : 1e6;
  const near = (at: number, other: number, step: number) => { if (far[other]! + step < far[at]!) far[at] = far[other]! + step; };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (x) near(i, i - 1, 0.96);
    if (y) {
      near(i, i - width, 0.96);
      if (x) near(i, i - width - 1, 1.36);
      if (x < width - 1) near(i, i - width + 1, 1.36);
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) for (let x = width - 1; x >= 0; x -= 1) {
    const i = y * width + x;
    if (x < width - 1) near(i, i + 1, 0.96);
    if (y < height - 1) {
      near(i, i + width, 0.96);
      if (x < width - 1) near(i, i + width + 1, 1.36);
      if (x) near(i, i + width - 1, 1.36);
    }
  }
  return far;
}

const percentile = (list: number[], share: number): number => {
  if (!list.length) return 0;
  list.sort((a, b) => a - b);
  return list[Math.min(list.length - 1, Math.floor((list.length - 1) * share))]!;
};

export function judgeColorOld(
  kind: ColorOldThingKind,
  neutralBefore: Plane,
  now: Plane,
  thingAlpha: Uint8Array,
  mask: TruthMask,
  chosenHex: string,
): ColorOldJudged {
  const { width: w, height: h, truth, eyes, teeth, hair } = mask;
  const n = w * h;
  const isEdge = (at: number): boolean => {
    const x = at % w;
    return (x < w - 1 && truth[at] !== truth[at + 1]) || (at + w < n && truth[at] !== truth[at + w]);
  };
  const farEdge = farFrom(isEdge, w, h);

  const COLORED_ALPHA = 90;
  const tolIn = kind === 'hair' || kind === 'plant' || kind === 'animal' ? 3.5 : 2;
  const tolOut = kind === 'hair' || kind === 'plant' || kind === 'animal' ? 5 : 3;

  let truthInterior = 0, missingInterior = 0, truthAll = 0, spill = 0, inter = 0, unionCnt = 0;
  let hairTotal = 0, hairHit = 0;

  const Lnow = new Float32Array(n), Anow = new Float32Array(n), Bnow = new Float32Array(n);
  const Lbef = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const p = i * 4;
    const [ln, an, bn] = rgb8ToOklab(now.data[p]!, now.data[p + 1]!, now.data[p + 2]!);
    Lnow[i] = ln; Anow[i] = an; Bnow[i] = bn;
    const [lb] = rgb8ToOklab(neutralBefore.data[p]!, neutralBefore.data[p + 1]!, neutralBefore.data[p + 2]!);
    Lbef[i] = lb;
  }

  const lightDrifts: number[] = [];
  const midChromas: number[] = [];
  const hiChromas: number[] = [];
  const loChromas: number[] = [];
  const allChromas: number[] = [];
  const outsideChromas: number[] = [];
  let sumMidA = 0, sumMidB = 0, cntMid = 0;

  const eyePairs: { readonly L: number; readonly C: number }[] = [];
  const teethChromas: number[] = [];

  for (let i = 0; i < n; i += 1) {
    const t = truth[i] === 1;
    const c = thingAlpha[i]! >= COLORED_ALPHA;
    const ch = Math.hypot(Anow[i]!, Bnow[i]!);

    if (t) truthAll += 1;
    if (t && c) inter += 1;
    if (t || c) unionCnt += 1;

    if (t && farEdge[i]! > tolIn) {
      truthInterior += 1;
      if (!c) missingInterior += 1;
    }
    if (!t && farEdge[i]! > tolOut) {
      if (c) spill += 1;
      else if ((i % 4) === 0) outsideChromas.push(ch);
    }

    if (kind === 'skin' && hair && hair[i] && farEdge[i]! > 2) {
      hairTotal += 1;
      if (c) hairHit += 1;
    }
    if (kind === 'skin' && eyes && eyes[i]) {
      eyePairs.push({ L: Lbef[i]!, C: ch });
    }
    if (kind === 'skin' && teeth && teeth[i]) {
      teethChromas.push(ch);
    }

    if (t && c) {
      const L = Lbef[i]!;
      lightDrifts.push(Math.abs(Lnow[i]! - L) * 100);
      allChromas.push(ch);
      if (L >= 0.40 && L <= 0.76) {
        midChromas.push(ch);
        sumMidA += Anow[i]!; sumMidB += Bnow[i]!; cntMid += 1;
      } else if (L > 0.85) {
        hiChromas.push(ch);
      } else if (L < 0.25) {
        loChromas.push(ch);
      }
    }
  }

  if (midChromas.length < Math.max(20, inter * 0.15) && inter >= 30) {
    const Ls: number[] = [];
    for (let i = 0; i < n; i += 1) if (truth[i] && thingAlpha[i]! >= COLORED_ALPHA) Ls.push(Lbef[i]!);
    const l25 = percentile([...Ls], 0.25), l75 = percentile([...Ls], 0.75);
    midChromas.length = 0; sumMidA = 0; sumMidB = 0; cntMid = 0;
    for (let i = 0; i < n; i += 1) if (truth[i] && thingAlpha[i]! >= COLORED_ALPHA && Lbef[i]! >= l25 && Lbef[i]! <= l75) {
      midChromas.push(Math.hypot(Anow[i]!, Bnow[i]!));
      sumMidA += Anow[i]!; sumMidB += Bnow[i]!; cntMid += 1;
    }
  }

  let rimTotal = 0, rimHard = 0;
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const i = y * w + x;
    const a0 = thingAlpha[i]! >= 128;
    const aR = thingAlpha[i + 1]! >= 128, aD = thingAlpha[i + w]! >= 128;
    if (a0 === aR && a0 === aD) continue;
    rimTotal += 1;
    const dx = a0 !== aR ? 2 : 0, dy = a0 !== aD ? 2 : 0;
    const j1 = (y - dy) * w + (x - dx), j2 = (y + dy) * w + (x + dx);
    const dAlpha1 = Math.max(Math.abs(thingAlpha[i]! - thingAlpha[i + 1]!), Math.abs(thingAlpha[i]! - thingAlpha[i + w]!)) / 255;
    const dC = Math.hypot(Anow[j2]! - Anow[j1]!, Bnow[j2]! - Bnow[j1]!);
    const dL = Math.abs(Lbef[j2]! - Lbef[j1]!);
    if ((dC > 0.025 && dL < 0.030) || (dAlpha1 > 0.90 && dC > 0.020 && dL < 0.08)) rimHard += 1;
  }

  let eyeChroma = 0;
  if (eyePairs.length >= 6) {
    const lMed = percentile(eyePairs.map((p) => p.L), 0.55);
    const sclera = eyePairs.filter((p) => p.L >= lMed).map((p) => p.C);
    eyeChroma = percentile(sclera, 0.75);
  }
  const teethChroma = teethChromas.length >= 4 ? percentile(teethChromas, 0.5) : 0;
  const hairSpill = hairTotal > 0 ? hairHit / hairTotal : 0;

  const [, ta, tb] = hexToOklab(chosenHex);
  const targetChroma = Math.hypot(ta, tb);
  const midChroma = percentile(midChromas, 0.5);
  const hiRatio = hiChromas.length >= Math.max(25, inter * 0.02) && midChroma > 0.015 ? percentile(hiChromas, 0.5) / midChroma : null;
  const loRatio = loChromas.length >= Math.max(25, inter * 0.02) && midChroma > 0.015 ? percentile(loChromas, 0.5) / midChroma : null;

  let hueErr = 0;
  if (targetChroma > 0.020 && cntMid > 10) {
    const ma = sumMidA / cntMid, mb = sumMidB / cntMid;
    if (Math.hypot(ma, mb) > 0.008) {
      let diff = Math.abs(Math.atan2(mb, ma) - Math.atan2(tb, ta)) * 180 / Math.PI;
      if (diff > 180) diff = 360 - diff;
      hueErr = diff;
    } else {
      hueErr = 90;
    }
  }

  return {
    missing: truthInterior > 0 ? missingInterior / truthInterior : 1,
    tooMuch: truthAll > 0 ? spill / truthAll : 0,
    iou: unionCnt > 0 ? inter / unionCnt : 0,
    eyeChroma,
    teethChroma,
    hairSpill,
    hardRim: rimTotal > 0 ? rimHard / rimTotal : 0,
    lightDrift: percentile(lightDrifts, 0.95),
    midChroma,
    targetChroma,
    hiRatio,
    loRatio,
    p90Chroma: percentile(allChromas, 0.90),
    hueErr,
    paperCast: percentile(outsideChromas, 0.5),
  };
}

/**
 * Where a person stops complaining and leaves the photo as it is — calibrated by eye across all 20 work-half results
 * (from bad to good) before running the baseline count on both halves.
 */
export const COLOR_OLD_BARS = {
  missing: 0.14,
  tooMuch: 0.12,
  eyeChroma: 0.025,
  teethChroma: 0.025,
  hairSpill: 0.08,
  hardRim: 0.20,
  lightDrift: 3.5,
  hiRatio: 0.95,
  loRatio: 0.92,
  p90Chroma: 0.165,
  hueErr: 35,
  paperCast: 0.024,
} as const;

export function colorOldComplaint(kind: ColorOldThingKind, j: ColorOldJudged): string | null {
  if (j.iou < 0.30) return 'colored the wrong thing';
  if (j.missing > COLOR_OLD_BARS.missing) return 'part of the thing is missing color';
  if (j.tooMuch > COLOR_OLD_BARS.tooMuch) return 'color spilled onto other things';
  if (kind === 'skin' && j.hairSpill > COLOR_OLD_BARS.hairSpill) return 'hair got the color of skin';
  if (kind === 'skin' && j.eyeChroma > COLOR_OLD_BARS.eyeChroma) return 'eyes got the color of skin';
  if (kind === 'skin' && j.teethChroma > COLOR_OLD_BARS.teethChroma) return 'teeth got the color of skin';
  if (j.hardRim > COLOR_OLD_BARS.hardRim) return 'hard rim';
  if (j.lightDrift > COLOR_OLD_BARS.lightDrift) return 'light and shade shifted';
  if (j.paperCast > COLOR_OLD_BARS.paperCast) return 'old paper tone stayed brown';
  if (j.targetChroma > 0.032 && j.midChroma < j.targetChroma * 0.25) return 'too washed out';
  if (j.p90Chroma > COLOR_OLD_BARS.p90Chroma) return 'looks like gaudy paint';
  if (j.hueErr > COLOR_OLD_BARS.hueErr) return 'wrong hue';
  if (j.hiRatio !== null && j.hiRatio > COLOR_OLD_BARS.hiRatio) return 'flat paint in highlights';
  if (j.loRatio !== null && j.loRatio > COLOR_OLD_BARS.loRatio) return 'flat paint in shadows';
  return null;
}
