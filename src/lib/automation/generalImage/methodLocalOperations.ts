import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, i) => srgbToLinearChannel(i / 255));
function clamp01(value: number): number { return value <= 0 ? 0 : value >= 1 ? 1 : value; }

function evaluateFivePointCurve(
  op: Extract<CreativeAssignmentOperationValueV1, { kind: 'curves' }>,
  v: number,
): number {
  const xs = [0, 0.22, 0.5, 0.78, 1];
  const ys = [
    clamp01(op.blackPermille / 1000),
    clamp01((220 + op.toePermille) / 1000),
    clamp01((500 + op.midPermille) / 1000),
    clamp01((780 + op.shoulderPermille) / 1000),
    clamp01((1000 + op.whitePermille) / 1000),
  ];
  const x = clamp01(v);
  for (let i = 0; i < 4; i += 1) {
    if (x <= xs[i + 1]!) {
      const t = (x - xs[i]!) / (xs[i + 1]! - xs[i]!);
      return ys[i]! + t * (ys[i + 1]! - ys[i]!);
    }
  }
  return ys[4]!;
}

/**
 * Applies whole-photo `CreativeAssignmentOperationValueV1` nodes in linear-light / perceptual
 * space matching the GPU shaders in `src/engine/shaders/ops/` for accurate worker thumbnails.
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

  for (let i = 0; i < n; i += 1) {
    const p = i * 4;
    if (out[p + 3] === 0) continue;
    let rL = SRGB_TO_LIN[out[p]!]!;
    let gL = SRGB_TO_LIN[out[p + 1]!]!;
    let bL = SRGB_TO_LIN[out[p + 2]!]!;

    const yCoord = Math.floor(i / width);
    const xCoord = i - yCoord * width;
    const u = (xCoord + 0.5) / width;
    const v = (yCoord + 0.5) / height;

    for (const op of operations) {
      switch (op.kind) {
        case 'exposure': {
          const gain = 2 ** (op.exposureMilliEv / 1000);
          rL *= gain;
          gL *= gain;
          bL *= gain;
          break;
        }
        case 'temperature': {
          const t = op.temperaturePermille / 1000;
          const ti = op.tintPermille / 1000;
          const gR = 1 + 0.3 * t + 0.06 * ti;
          const gG = 1 - 0.12 * ti;
          const gB = 1 - 0.3 * t + 0.06 * ti;
          const rS = clamp01(linearToSrgbChannel(clamp01(rL)) * gR);
          const gS = clamp01(linearToSrgbChannel(clamp01(gL)) * gG);
          const bS = clamp01(linearToSrgbChannel(clamp01(bL)) * gB);
          rL = srgbToLinearChannel(rS);
          gL = srgbToLinearChannel(gS);
          bL = srgbToLinearChannel(bS);
          break;
        }
        case 'brightness-contrast': {
          const b = (op.brightnessPermille / 1000) * 0.5;
          const slant = Math.tan(((op.contrastPermille / 1000) + 1) * (Math.PI / 4));
          const mapCh = (lin: number): number => {
            let s = linearToSrgbChannel(clamp01(lin));
            s = b < 0 ? s * (1 + b) : s + (1 - s) * b;
            s = (s - 0.5) * slant + 0.5;
            return srgbToLinearChannel(clamp01(s));
          };
          rL = mapCh(rL);
          gL = mapCh(gL);
          bL = mapCh(bL);
          break;
        }
        case 'curves': {
          const rS = evaluateFivePointCurve(op, linearToSrgbChannel(clamp01(rL)));
          const gS = evaluateFivePointCurve(op, linearToSrgbChannel(clamp01(gL)));
          const bS = evaluateFivePointCurve(op, linearToSrgbChannel(clamp01(bL)));
          rL = srgbToLinearChannel(rS);
          gL = srgbToLinearChannel(gS);
          bL = srgbToLinearChannel(bS);
          break;
        }
        case 'vibrance': {
          let rS = linearToSrgbChannel(clamp01(rL));
          let gS = linearToSrgbChannel(clamp01(gL));
          let bS = linearToSrgbChannel(clamp01(bL));
          const vib = op.vibrancePermille / 1000;
          const sat = op.saturationPermille / 1000;
          const maxC = Math.max(rS, gS, bS);
          const minC = Math.min(rS, gS, bS);
          const luma = 0.2126 * rS + 0.7152 * gS + 0.0722 * bS;
          const curSat = maxC - minC;
          const vibBoost = vib * (1 - curSat);
          const factor = Math.max(0, 1 + sat + vibBoost);
          rS = clamp01(luma + (rS - luma) * factor);
          gS = clamp01(luma + (gS - luma) * factor);
          bS = clamp01(luma + (bS - luma) * factor);
          rL = srgbToLinearChannel(rS);
          gL = srgbToLinearChannel(gS);
          bL = srgbToLinearChannel(bS);
          break;
        }
        case 'shadows-highlights': {
          const sh = op.shadowsPermille / 1000;
          const hi = op.highlightsPermille / 1000;
          const yS = linearToSrgbChannel(clamp01(0.2126 * rL + 0.7152 * gL + 0.0722 * bL));
          const shadowW = (1 - yS) * (1 - yS);
          const hiW = yS * yS;
          const lift = sh * 0.45 * shadowW + hi * 0.45 * hiW;
          const scale = 2 ** lift;
          rL *= scale;
          gL *= scale;
          bL *= scale;
          break;
        }
        case 'sepia': {
          const amt = clamp01(op.sepiaPermille / 1000);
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
          const amt = Math.abs(op.splitTonePermille) / 1000;
          const warmShadows = op.splitTonePermille < 0;
          const shCol = warmShadows ? [0.94, 0.63, 0.31] : [0.13, 0.55, 0.6];
          const hiCol = warmShadows ? [0.13, 0.55, 0.6] : [0.94, 0.63, 0.31];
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
          const amt = op.vignettePermille / 1000;
          const cx = (op.centerXPermille ?? 500) / 1000;
          const cy = (op.centerYPermille ?? 500) / 1000;
          const rx = Math.max(0.1, (op.radiusXPermille ?? 1000) / 1000);
          const ry = Math.max(0.1, (op.radiusYPermille ?? 1000) / 1000);
          const dx = (u - cx) / (rx * 0.5);
          const dy = (v - cy) / (ry * 0.5);
          const dist = Math.hypot(dx, dy);
          const t = clamp01((dist - 0.55) / 0.85);
          const falloff = t * t * (3 - 2 * t);
          const factor = Math.max(0, 1 + amt * falloff);
          rL *= factor;
          gL *= factor;
          bL *= factor;
          break;
        }
        case 'film-grain': {
          const intensity = (op.grainPermille / 1000) * 0.08;
          const hash = Math.sin(xCoord * 12.9898 + yCoord * 78.233) * 43758.5453;
          const noise = (hash - Math.floor(hash) - 0.5) * 2 * intensity;
          const rS = clamp01(linearToSrgbChannel(clamp01(rL)) + noise);
          const gS = clamp01(linearToSrgbChannel(clamp01(gL)) + noise);
          const bS = clamp01(linearToSrgbChannel(clamp01(bL)) + noise);
          rL = srgbToLinearChannel(rS);
          gL = srgbToLinearChannel(gS);
          bL = srgbToLinearChannel(bS);
          break;
        }
        default:
          break;
      }
    }

    out[p] = Math.round(linearToSrgbChannel(clamp01(rL)) * 255);
    out[p + 1] = Math.round(linearToSrgbChannel(clamp01(gL)) * 255);
    out[p + 2] = Math.round(linearToSrgbChannel(clamp01(bL)) * 255);
  }

  return out;
}

