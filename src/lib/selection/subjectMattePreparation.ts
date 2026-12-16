import { srgbToLinearChannel } from '@/lib/color/color';
import { extractGroundedContactShadowAlpha8Roi } from './contactShadowRoi';

// Matte preparation shared by Ask's background replacement and the batch fill.
// Ask drafts a background replacement as a live, non-destructive `color-fill` node whose GPU pass
// (`src/engine/shaders/ops/maskedColorFill.ts`) performs the same linear-light unmix as
// `decontaminateSubjectForeground` in `subjectBackgroundFill.ts`; Keep never bakes pixels. What runs
// on the CPU for that draft (the matte spill tightening, the grounded contact shadow and the matte
// upsample) lives here. This module imports only eager colour maths, so Ask's local-segmentation
// preparation can reach it without loading the batch layout and resample code; the colour words live
// in the dependency-free `subjectBackgroundColours.ts`.

/** The same table as `@/lib/marketplace/color`'s `SRGB8_TO_LINEAR`: one IEC 61966-2-1 decode per byte. */
const SRGB8_TO_LINEAR: Float64Array = Float64Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));

interface RimProfiles {
  readonly rows: Int32Array;
  readonly columns: Int32Array;
}

/** Records the known exterior and core on either side of each contour profile. */
export function measureRefractiveRimProfiles(width: number, height: number, alpha: Uint8Array): RimProfiles {
  const profile = (lines: number, length: number, lineStride: number, step: number) => {
    const spans = new Int32Array(lines * 4).fill(-1);
    for (let line = 0; line < lines; line++) {
      const start = line * lineStride;
      let first = 0, last = length - 1;
      while (first < length && alpha[start + first * step] === 0) first++;
      if (first === length) continue;
      while (last > first && alpha[start + last * step] === 0) last--;
      let coreL = first, coreR = last;
      while (coreL < last && coreL < first + 10 && alpha[start + coreL * step]! < 238) coreL++;
      while (coreR > first && coreR > last - 10 && alpha[start + coreR * step]! < 238) coreR--;
      spans[line * 4] = first; spans[line * 4 + 1] = Math.min(10, Math.max(4, coreL - first + 2));
      spans[line * 4 + 2] = last; spans[line * 4 + 3] = Math.min(10, Math.max(4, last - coreR + 2));
    }
    return spans;
  };
  return { rows: profile(height, width, width, 1), columns: profile(width, height, 1, width) };
}

/** The measured soft run sets the trimap depth while leaving the enclosed core alone. */
export function withinRefractiveRim(profiles: RimProfiles, x: number, y: number): boolean {
  const r = y * 4, c = x * 4;
  const { rows, columns } = profiles;
  return x - rows[r]! < rows[r + 1]! || rows[r + 2]! - x < rows[r + 3]!
    || y - columns[c]! < columns[c + 1]! || columns[c + 2]! - y < columns[c + 3]!;
}

/**
 * Tightens outer boundary spill (`alpha <= 220`) where pixel colour matches the local exterior
 * background much closer than the eroded interior subject, removing coloured wall pockets and ghost
 * rims on solid or transparent backdrops while leaving genuine hair strands untouched.
 */
export function tightenSubjectEdgeSpill(
  width: number,
  height: number,
  rgba: Uint8Array,
  subjectAlpha: Uint8Array,
): Uint8Array {
  if (width < 4 || height < 4 || rgba.length !== width * height * 4 || subjectAlpha.length !== width * height) {
    return subjectAlpha.slice();
  }
  const out = subjectAlpha.slice();
  const radius = Math.max(3, Math.min(10, Math.round(Math.min(width, height) * 0.007)));
  const step = Math.max(1, Math.floor(radius / 2));
  const coreOffset = Math.max(1, Math.min(5, Math.round(radius * 0.5)));

  const core = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      if (subjectAlpha[idx]! < 238) continue;
      if (
        subjectAlpha[Math.max(0, y - coreOffset) * width + x]! >= 210
        && subjectAlpha[Math.min(height - 1, y + coreOffset) * width + x]! >= 210
        && subjectAlpha[row + Math.max(0, x - coreOffset)]! >= 210
        && subjectAlpha[row + Math.min(width - 1, x + coreOffset)]! >= 210
      ) {
        core[idx] = 1;
      }
    }
  }

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const a = subjectAlpha[idx]!;
      if (a === 0 || a > 220) continue;

      let fgR = 0, fgG = 0, fgB = 0, fgN = 0;
      let fbR = 0, fbG = 0, fbB = 0, fbN = 0;
      let bgR = 0, bgG = 0, bgB = 0, bgN = 0;
      const y0 = Math.max(0, y - radius), y1 = Math.min(height - 1, y + radius);
      const x0 = Math.max(0, x - radius), x1 = Math.min(width - 1, x + radius);
      for (let ny = y0; ny <= y1; ny += step) {
        const nrow = ny * width;
        for (let nx = x0; nx <= x1; nx += step) {
          const ni = nrow + nx;
          const na = subjectAlpha[ni]!;
          if (core[ni]) {
            const o = ni * 4;
            fgR += rgba[o]!; fgG += rgba[o + 1]!; fgB += rgba[o + 2]!; fgN += 1;
          } else if (na >= 235) {
            const o = ni * 4;
            fbR += rgba[o]!; fbG += rgba[o + 1]!; fbB += rgba[o + 2]!; fbN += 1;
          } else if (na <= 8) {
            const o = ni * 4;
            bgR += rgba[o]!; bgG += rgba[o + 1]!; bgB += rgba[o + 2]!; bgN += 1;
          }
        }
      }
      if (fgN === 0 && fbN > 0) {
        fgR = fbR; fgG = fbG; fgB = fbB; fgN = fbN;
      }
      if (fgN === 0 || bgN === 0) continue;
      fgR /= fgN; fgG /= fgN; fgB /= fgN;
      bgR /= bgN; bgG /= bgN; bgB /= bgN;

      const sep = Math.hypot(fgR - bgR, fgG - bgG, fgB - bgB);
      if (sep < 24) continue;
      const po = idx * 4;
      const pr = rgba[po]!, pg = rgba[po + 1]!, pb = rgba[po + 2]!;
      const distBg = Math.hypot(pr - bgR, pg - bgG, pb - bgB);
      const distFg = Math.hypot(pr - fgR, pg - fgG, pb - fgB);
      if (a <= 96) {
        const maxBgDist = Math.max(16, sep * 0.22);
        if (distBg <= maxBgDist && distBg * 2.3 < distFg) {
          const floor = Math.max(5, sep * 0.07);
          const keepRatio = Math.max(0, Math.min(1, (distBg - floor) / Math.max(9, maxBgDist - floor)));
          out[idx] = Math.round(a * keepRatio);
        }
      } else if (bgN >= 3 && distBg <= Math.max(15, sep * 0.18) && distBg * 2.8 < distFg) {
        const keepRatio = Math.max(0, Math.min(1, (distBg - 6) / 11));
        out[idx] = Math.round(a * keepRatio);
      }
    }
  }
  return out;
}

/**
 * Detects a grounded neutral contact shadow immediately beneath a non-portrait product on a smooth
 * surface and returns its soft alpha (`0..185`) so background replacement preserves natural grounding
 * instead of making tabletop products look pasted-on. Returns `null` for portraits, busy scenes, dark
 * backdrops, or subjects cropped by the bottom edge.
 */
export function extractGroundedContactShadowAlpha8(
  width: number,
  height: number,
  rgba: Uint8Array,
  subjectAlpha: Uint8Array,
  options?: Readonly<{ hasFace?: boolean }>,
): Uint8Array | null {
  return extractGroundedContactShadowAlpha8Roi(width, height, rgba, subjectAlpha, options, SRGB8_TO_LINEAR);
}

/** Bilinearly upsamples a working-size matte (`0..255`) to full document dimensions without stair-stepping. */
export function upsampleAlpha8Bilinear(
  src: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): Uint8Array {
  if (srcWidth === dstWidth && srcHeight === dstHeight) return src.slice();
  const out = new Uint8Array(dstWidth * dstHeight);
  const left = new Uint32Array(dstWidth), right = new Uint32Array(dstWidth), weights = new Float64Array(dstWidth);
  for (let x = 0; x < dstWidth; x += 1) {
    const sx = Math.max(0, Math.min(srcWidth - 1, ((x + 0.5) * srcWidth) / dstWidth - 0.5));
    const x0 = Math.floor(sx);
    left[x] = x0;
    right[x] = Math.min(srcWidth - 1, x0 + 1);
    weights[x] = sx - x0;
  }
  for (let y = 0; y < dstHeight; y += 1) {
    const sy = Math.max(0, Math.min(srcHeight - 1, ((y + 0.5) * srcHeight) / dstHeight - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcHeight - 1, y0 + 1);
    const fy = sy - y0;
    const row0 = y0 * srcWidth;
    const row1 = y1 * srcWidth;
    const dstRow = y * dstWidth;
    for (let x = 0; x < dstWidth; x += 1) {
      const x0 = left[x]!, x1 = right[x]!, fx = weights[x]!;
      const top = src[row0 + x0]! * (1 - fx) + src[row0 + x1]! * fx;
      const bot = src[row1 + x0]! * (1 - fx) + src[row1 + x1]! * fx;
      out[dstRow + x] = Math.round(top * (1 - fy) + bot * fy);
    }
  }
  return out;
}
