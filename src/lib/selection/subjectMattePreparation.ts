import { srgbToLinearChannel } from '@/lib/color/color';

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
  if (
    options?.hasFace === true
    || width < 16
    || height < 16
    || rgba.length !== width * height * 4
    || subjectAlpha.length !== width * height
  ) {
    return null;
  }

  let minX = width, maxX = -1, minY = height, maxY = -1, subjectPixels = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (subjectAlpha[row + x]! >= 128) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        subjectPixels += 1;
      }
    }
  }
  if (subjectPixels < 16 || maxX < minX || maxY < minY) return null;
  // Waist-up portraits and edge-cropped objects touch the bottom edge; grounded tabletop products sit inside the frame.
  if (minY < Math.floor(height * 0.015) || maxY >= height - Math.max(2, Math.floor(height * 0.025))) return null;

  const objW = maxX - minX + 1;
  const objH = maxY - minY + 1;
  if (objW < 6 || objH < 6) return null;

  // Measure the surrounding studio/tabletop surface flanking the lower third of the object.
  const refY0 = Math.max(0, minY + Math.floor(objH * 0.62));
  const refY1 = Math.min(height - 1, maxY + Math.max(4, Math.round(objH * 0.14)));
  const marginInner = Math.max(3, Math.round(objW * 0.10));
  const marginOuter = Math.max(marginInner + 4, Math.round(objW * 0.35));

  let sumR = 0, sumG = 0, sumB = 0, sumY = 0, sumY2 = 0, bgSamples = 0;
  for (let y = refY0; y <= refY1; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const distLeft = minX - x;
      const distRight = x - maxX;
      const inFlank = (distLeft >= marginInner && distLeft <= marginOuter)
        || (distRight >= marginInner && distRight <= marginOuter);
      if (!inFlank) continue;
      const idx = row + x;
      if (subjectAlpha[idx]! > 8) continue;
      const o = idx * 4;
      const r = SRGB8_TO_LINEAR[rgba[o]!]!;
      const g = SRGB8_TO_LINEAR[rgba[o + 1]!]!;
      const b = SRGB8_TO_LINEAR[rgba[o + 2]!]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumR += r; sumG += g; sumB += b;
      sumY += luma; sumY2 += luma * luma;
      bgSamples += 1;
    }
  }
  if (bgSamples < 20) return null;
  const meanR = sumR / bgSamples;
  const meanG = sumG / bgSamples;
  const meanB = sumB / bgSamples;
  const meanY = sumY / bgSamples;
  const stdY = Math.sqrt(Math.max(0, sumY2 / bgSamples - meanY * meanY));
  // Dark backdrops (`meanY < 0.14`, ~sRGB 105) or textured scenes (`stdY > 0.09`) do not have a clean studio shadow to lift.
  if (meanY < 0.14 || stdY > 0.09) return null;

  const baseChromaR = meanR / meanY;
  const baseChromaG = meanG / meanY;
  const baseChromaB = meanB / meanY;

  const zoneX0 = Math.max(2, minX - Math.max(3, Math.round(objW * 0.12)));
  const zoneX1 = Math.min(width - 3, maxX + Math.max(3, Math.round(objW * 0.12)));
  const zoneY0 = Math.max(2, minY + Math.floor(objH * 0.72));
  const zoneY1 = Math.min(height - 3, maxY + Math.max(4, Math.round(objH * 0.12)));

  const candidate = new Float32Array(width * height);
  const mask = new Uint8Array(width * height);
  for (let y = zoneY0; y <= zoneY1; y += 1) {
    const row = y * width;
    for (let x = zoneX0; x <= zoneX1; x += 1) {
      const idx = row + x;
      if (subjectAlpha[idx]! >= 220) continue;
      const o = idx * 4;
      const r = SRGB8_TO_LINEAR[rgba[o]!]!;
      const g = SRGB8_TO_LINEAR[rgba[o + 1]!]!;
      const b = SRGB8_TO_LINEAR[rgba[o + 2]!]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const darkening = 1 - luma / meanY;
      if (darkening < 0.05 || darkening > 0.68) continue;
      if (luma > 0.015) {
        const chromaDiff = Math.max(
          Math.abs(r / luma - baseChromaR),
          Math.abs(g / luma - baseChromaG),
          Math.abs(b / luma - baseChromaB),
        );
        if (chromaDiff > 0.28) continue;
      }
      mask[idx] = 1;
      candidate[idx] = Math.min(0.68, (darkening - 0.03) * 0.95);
    }
  }

  // Retain only shadow components directly connected to the lower base of the subject silhouette.
  const connected = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0, tail = 0;
  for (let y = zoneY0; y <= zoneY1; y += 1) {
    const row = y * width;
    for (let x = zoneX0; x <= zoneX1; x += 1) {
      const idx = row + x;
      if (!mask[idx] || connected[idx]) continue;
      let touchesBase = false;
      for (let dy = -2; dy <= 2 && !touchesBase; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -2; dx <= 2; dx += 1) {
          const nx = x + dx;
          if (nx >= 0 && nx < width && subjectAlpha[ny * width + nx]! >= 180) {
            touchesBase = true;
            break;
          }
        }
      }
      if (touchesBase) {
        connected[idx] = 1;
        queue[tail++] = idx;
      }
    }
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % width;
    const cy = (cur - cx) / width;
    if (cx > zoneX0 && mask[cur - 1] && !connected[cur - 1]) { connected[cur - 1] = 1; queue[tail++] = cur - 1; }
    if (cx < zoneX1 && mask[cur + 1] && !connected[cur + 1]) { connected[cur + 1] = 1; queue[tail++] = cur + 1; }
    if (cy > zoneY0 && mask[cur - width] && !connected[cur - width]) { connected[cur - width] = 1; queue[tail++] = cur - width; }
    if (cy < zoneY1 && mask[cur + width] && !connected[cur + width]) { connected[cur + width] = 1; queue[tail++] = cur + width; }
  }
  if (tail < Math.max(6, Math.round(objW * 0.08))) return null;

  const field = new Float32Array(width * height);
  for (let i = 0; i < tail; i += 1) {
    const idx = queue[i]!;
    field[idx] = candidate[idx]!;
  }

  // Soften the extracted contact shadow so its outer falloff never reads as a cut-out contour.
  const blurR = Math.max(1, Math.min(8, Math.round(Math.min(width, height) * 0.006)));
  const temp = new Float32Array(width * height);
  const weightSum1D = (blurR + 1) * (blurR + 1);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = Math.max(0, zoneY0 - blurR * 2); y <= Math.min(height - 1, zoneY1 + blurR * 2); y += 1) {
      const row = y * width;
      for (let x = Math.max(0, zoneX0 - blurR * 2); x <= Math.min(width - 1, zoneX1 + blurR * 2); x += 1) {
        let sum = 0;
        for (let dx = -blurR; dx <= blurR; dx += 1) {
          const sx = x + dx < 0 ? 0 : x + dx >= width ? width - 1 : x + dx;
          sum += field[row + sx]! * (blurR + 1 - Math.abs(dx));
        }
        temp[row + x] = sum / weightSum1D;
      }
    }
    for (let y = Math.max(0, zoneY0 - blurR * 2); y <= Math.min(height - 1, zoneY1 + blurR * 2); y += 1) {
      for (let x = Math.max(0, zoneX0 - blurR * 2); x <= Math.min(width - 1, zoneX1 + blurR * 2); x += 1) {
        let sum = 0;
        for (let dy = -blurR; dy <= blurR; dy += 1) {
          const sy = y + dy < 0 ? 0 : y + dy >= height ? height - 1 : y + dy;
          sum += temp[sy * width + x]! * (blurR + 1 - Math.abs(dy));
        }
        field[y * width + x] = sum / weightSum1D;
      }
    }
  }

  const out = new Uint8Array(width * height);
  let anyShadow = false;
  for (let i = 0; i < out.length; i += 1) {
    const v = Math.round(Math.min(185, field[i]! * 255));
    if (v >= 4) {
      out[i] = v;
      anyShadow = true;
    }
  }
  return anyShadow ? out : null;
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
