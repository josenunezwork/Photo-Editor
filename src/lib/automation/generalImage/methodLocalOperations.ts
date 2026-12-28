import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { stretchedToneEnds, stretchToneEnds, withoutOwnBlack } from '@/lib/color/toneCurveEnds';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, i) => srgbToLinearChannel(i / 255));
function clamp01(value: number): number { return value <= 0 ? 0 : value >= 1 ? 1 : value; }

type Op = CreativeAssignmentOperationValueV1;
type ChannelFn = (lin: number) => number;

const CURVE_XS = [0, 0.22, 0.5, 0.78, 1];

function curveYs(op: Extract<Op, { kind: 'curves' }>): number[] {
  return [
    clamp01(op.blackPermille / 1000),
    clamp01((220 + op.toePermille) / 1000),
    clamp01((500 + op.midPermille) / 1000),
    clamp01((780 + op.shoulderPermille) / 1000),
    clamp01((1000 + op.whitePermille) / 1000),
  ];
}

function evaluateFivePointCurve(ys: readonly number[], v: number): number {
  const xs = CURVE_XS;
  const x = clamp01(v);
  for (let i = 0; i < 4; i += 1) {
    if (x <= xs[i + 1]!) {
      const t = (x - xs[i]!) / (xs[i + 1]! - xs[i]!);
      return ys[i]! + t * (ys[i + 1]! - ys[i]!);
    }
  }
  return ys[4]!;
}

/** Ops that act on each channel alone (no position, no other channel): bakeable into a 256-entry LUT. */
function isChannelOp(op: Op): boolean {
  return op.kind === 'exposure' || op.kind === 'temperature' || op.kind === 'brightness-contrast' || op.kind === 'curves';
}

/** Per-channel [r, g, b] functions: the exact math of the original per-pixel loop, parameters hoisted. */
function channelFns(op: Op): readonly [ChannelFn, ChannelFn, ChannelFn] {
  switch (op.kind) {
    case 'exposure': {
      const gain = 2 ** (op.exposureMilliEv / 1000);
      const f: ChannelFn = (l) => l * gain;
      return [f, f, f];
    }
    case 'temperature': {
      const t = op.temperaturePermille / 1000;
      const ti = op.tintPermille / 1000;
      const gR = 1 + 0.3 * t + 0.06 * ti;
      const gG = 1 - 0.12 * ti;
      const gB = 1 - 0.3 * t + 0.06 * ti;
      const mk = (g: number): ChannelFn => (l) => srgbToLinearChannel(clamp01(linearToSrgbChannel(clamp01(l)) * g));
      return [mk(gR), mk(gG), mk(gB)];
    }
    case 'brightness-contrast': {
      const b = (op.brightnessPermille / 1000) * 0.5;
      const slant = Math.tan(((op.contrastPermille / 1000) + 1) * (Math.PI / 4));
      const f: ChannelFn = (lin) => {
        let s = linearToSrgbChannel(clamp01(lin));
        s = b < 0 ? s * (1 + b) : s + (1 - s) * b;
        s = (s - 0.5) * slant + 0.5;
        return srgbToLinearChannel(clamp01(s));
      };
      return [f, f, f];
    }
    case 'curves': {
      const ys = curveYs(op);
      const ends = stretchedToneEnds(op);
      const own = (permille?: number): ChannelFn => (l) => {
        const lit = linearToSrgbChannel(clamp01(l)), v = permille ? withoutOwnBlack(permille, lit) : lit;
        return srgbToLinearChannel(evaluateFivePointCurve(ys, ends ? stretchToneEnds(ends, v) : v));
      };
      return [own(op.redBlackPermille), own(), own(op.blueBlackPermille)];
    }
    default:
      return [(l) => l, (l) => l, (l) => l];
  }
}

/** Three 256-entry LUTs: input byte to linear value after the channel ops (empty list: byte to linear). */
function bakeLinearLuts(ops: readonly Op[]): [Float64Array, Float64Array, Float64Array] {
  const fns = ops.map(channelFns);
  const luts: [Float64Array, Float64Array, Float64Array] = [new Float64Array(256), new Float64Array(256), new Float64Array(256)];
  for (let c = 0; c < 3; c += 1) {
    const lut = luts[c]!;
    for (let b = 0; b < 256; b += 1) {
      let l: number = SRGB_TO_LIN[b]!;
      for (const f of fns) l = f[c]!(l);
      lut[b] = l;
    }
  }
  return luts;
}

/** The mixed-stack ops that need other channels or the pixel position, parameters compiled once. */
type Compiled =
  | { k: 'vibrance'; vib: number; sat: number }
  | { k: 'shadows-highlights'; sh: number; hi: number }
  | { k: 'sepia'; amt: number }
  | { k: 'split-tone'; amt: number; sc: readonly number[]; hc: readonly number[] }
  | { k: 'vignette'; amt: number; cx: number; cy: number; rxh: number; ryh: number }
  | { k: 'film-grain'; intensity: number }
  | { k: 'channel'; fns: readonly [ChannelFn, ChannelFn, ChannelFn] };

const WARM = [0.94, 0.63, 0.31];
const COOL = [0.13, 0.55, 0.6];

function compile(op: Op): Compiled | null {
  switch (op.kind) {
    case 'exposure': case 'temperature': case 'brightness-contrast': case 'curves':
      return { k: 'channel', fns: channelFns(op) };
    case 'vibrance': return { k: 'vibrance', vib: op.vibrancePermille / 1000, sat: op.saturationPermille / 1000 };
    case 'shadows-highlights': return { k: 'shadows-highlights', sh: op.shadowsPermille / 1000, hi: op.highlightsPermille / 1000 };
    case 'sepia': return { k: 'sepia', amt: clamp01(op.sepiaPermille / 1000) };
    case 'split-tone': {
      const warmShadows = op.splitTonePermille < 0;
      return {
        k: 'split-tone', amt: Math.abs(op.splitTonePermille) / 1000,
        sc: warmShadows ? WARM : COOL, hc: warmShadows ? COOL : WARM,
      };
    }
    case 'vignette': return {
      k: 'vignette', amt: op.vignettePermille / 1000,
      cx: (op.centerXPermille ?? 500) / 1000, cy: (op.centerYPermille ?? 500) / 1000,
      rxh: Math.max(0.1, (op.radiusXPermille ?? 1000) / 1000) * 0.5,
      ryh: Math.max(0.1, (op.radiusYPermille ?? 1000) / 1000) * 0.5,
    };
    case 'film-grain': return { k: 'film-grain', intensity: (op.grainPermille / 1000) * 0.08 };
    default: return null;
  }
}

/**
 * Applies whole-photo `CreativeAssignmentOperationValueV1` nodes in linear-light / perceptual
 * space matching the GPU shaders in `src/engine/shaders/ops/` for accurate worker thumbnails.
 *
 * Leading channel-independent ops are baked into 256-entry LUTs once; a stack made only of them
 * runs as one byte lookup per channel. Output is byte-identical to the per-pixel reference.
 */
export function applyOperationsPreviewRgba(
  rgba: Uint8Array,
  width: number,
  height: number,
  operations: readonly CreativeAssignmentOperationValueV1[],
): Uint8Array {
  if (operations.length === 0) return rgba;
  const out = rgba.slice();
  const n = width * height;
  // Unknown kinds are no-ops in the reference loop.
  const known = operations.filter((op) => compile(op) !== null);

  let lead = 0;
  while (lead < known.length && isChannelOp(known[lead]!)) lead += 1;
  const [lutR, lutG, lutB] = bakeLinearLuts(known.slice(0, lead));

  if (lead === known.length) {
    const byteR = new Uint8Array(256);
    const byteG = new Uint8Array(256);
    const byteB = new Uint8Array(256);
    for (let b = 0; b < 256; b += 1) {
      byteR[b] = Math.round(linearToSrgbChannel(clamp01(lutR[b]!)) * 255);
      byteG[b] = Math.round(linearToSrgbChannel(clamp01(lutG[b]!)) * 255);
      byteB[b] = Math.round(linearToSrgbChannel(clamp01(lutB[b]!)) * 255);
    }
    for (let p = 0; p < n * 4; p += 4) {
      if (out[p + 3] === 0) continue;
      out[p] = byteR[out[p]!]!;
      out[p + 1] = byteG[out[p + 1]!]!;
      out[p + 2] = byteB[out[p + 2]!]!;
    }
    return out;
  }

  const rest = known.slice(lead).map((op) => compile(op)!);
  const needsUv = rest.some((c) => c.k === 'vignette');
  const needsXy = needsUv || rest.some((c) => c.k === 'film-grain');

  for (let i = 0; i < n; i += 1) {
    const p = i * 4;
    if (out[p + 3] === 0) continue;
    let rL = lutR[out[p]!]!;
    let gL = lutG[out[p + 1]!]!;
    let bL = lutB[out[p + 2]!]!;

    let xCoord = 0;
    let yCoord = 0;
    let u = 0;
    let v = 0;
    if (needsXy) {
      yCoord = Math.floor(i / width);
      xCoord = i - yCoord * width;
      if (needsUv) {
        u = (xCoord + 0.5) / width;
        v = (yCoord + 0.5) / height;
      }
    }

    for (let k = 0; k < rest.length; k += 1) {
      const op = rest[k]!;
      switch (op.k) {
        case 'channel':
          rL = op.fns[0](rL);
          gL = op.fns[1](gL);
          bL = op.fns[2](bL);
          break;
        case 'vibrance': {
          let rS = linearToSrgbChannel(clamp01(rL));
          let gS = linearToSrgbChannel(clamp01(gL));
          let bS = linearToSrgbChannel(clamp01(bL));
          const maxC = Math.max(rS, gS, bS);
          const minC = Math.min(rS, gS, bS);
          const luma = 0.2126 * rS + 0.7152 * gS + 0.0722 * bS;
          const curSat = maxC - minC;
          const vibBoost = op.vib * (1 - curSat);
          const factor = Math.max(0, 1 + op.sat + vibBoost);
          rS = clamp01(luma + (rS - luma) * factor);
          gS = clamp01(luma + (gS - luma) * factor);
          bS = clamp01(luma + (bS - luma) * factor);
          rL = srgbToLinearChannel(rS);
          gL = srgbToLinearChannel(gS);
          bL = srgbToLinearChannel(bS);
          break;
        }
        case 'shadows-highlights': {
          const yS = linearToSrgbChannel(clamp01(0.2126 * rL + 0.7152 * gL + 0.0722 * bL));
          const shadowW = (1 - yS) * (1 - yS);
          const hiW = yS * yS;
          const lift = op.sh * 0.45 * shadowW + op.hi * 0.45 * hiW;
          const scale = 2 ** lift;
          rL *= scale;
          gL *= scale;
          bL *= scale;
          break;
        }
        case 'sepia': {
          const amt = op.amt;
          const rS = linearToSrgbChannel(clamp01(rL));
          const gS = linearToSrgbChannel(clamp01(gL));
          const bS = linearToSrgbChannel(clamp01(bL));
          const sr = clamp01(rS * 0.393 + gS * 0.769 + bS * 0.189);
          const sg = clamp01(rS * 0.349 + gS * 0.686 + bS * 0.168);
          const sb = clamp01(rS * 0.272 + gS * 0.534 + bS * 0.131);
          rL = srgbToLinearChannel(rS + (sr - rS) * amt);
          gL = srgbToLinearChannel(gS + (sg - gS) * amt);
          bL = srgbToLinearChannel(bS + (sb - bS) * amt);
          break;
        }
        case 'split-tone': {
          const amt = op.amt;
          const shCol = op.sc;
          const hiCol = op.hc;
          const yS = linearToSrgbChannel(clamp01(0.2126 * rL + 0.7152 * gL + 0.0722 * bL));
          const tintR = shCol[0]! * (1 - yS) + hiCol[0]! * yS;
          const tintG = shCol[1]! * (1 - yS) + hiCol[1]! * yS;
          const tintB = shCol[2]! * (1 - yS) + hiCol[2]! * yS;
          const rS = clamp01(linearToSrgbChannel(clamp01(rL)) * (1 - amt * 0.35) + tintR * amt * 0.35);
          const gS = clamp01(linearToSrgbChannel(clamp01(gL)) * (1 - amt * 0.35) + tintG * amt * 0.35);
          const bS = clamp01(linearToSrgbChannel(clamp01(bL)) * (1 - amt * 0.35) + tintB * amt * 0.35);
          rL = srgbToLinearChannel(rS);
          gL = srgbToLinearChannel(gS);
          bL = srgbToLinearChannel(bS);
          break;
        }
        case 'vignette': {
          const dx = (u - op.cx) / op.rxh;
          const dy = (v - op.cy) / op.ryh;
          const dist = Math.hypot(dx, dy);
          const t = clamp01((dist - 0.55) / 0.85);
          const falloff = t * t * (3 - 2 * t);
          const factor = Math.max(0, 1 + op.amt * falloff);
          rL *= factor;
          gL *= factor;
          bL *= factor;
          break;
        }
        case 'film-grain': {
          const hash = Math.sin(xCoord * 12.9898 + yCoord * 78.233) * 43758.5453;
          const noise = (hash - Math.floor(hash) - 0.5) * 2 * op.intensity;
          const rS = clamp01(linearToSrgbChannel(clamp01(rL)) + noise);
          const gS = clamp01(linearToSrgbChannel(clamp01(gL)) + noise);
          const bS = clamp01(linearToSrgbChannel(clamp01(bL)) + noise);
          rL = srgbToLinearChannel(rS);
          gL = srgbToLinearChannel(gS);
          bL = srgbToLinearChannel(bS);
          break;
        }
      }
    }

    out[p] = Math.round(linearToSrgbChannel(clamp01(rL)) * 255);
    out[p + 1] = Math.round(linearToSrgbChannel(clamp01(gL)) * 255);
    out[p + 2] = Math.round(linearToSrgbChannel(clamp01(bL)) * 255);
  }

  return out;
}
