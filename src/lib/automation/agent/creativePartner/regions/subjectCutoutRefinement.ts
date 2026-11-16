import { srgbToLinearChannel } from '@/lib/color/color';
import { subjectCutoutGrid, type SubjectCutoutGrid } from './subjectCutoutGrid';

export { subjectCutoutGrid, type SubjectCutoutGrid };

let cachedLinear: Float32Array | null = null;
let cachedRangeWeights: Float32Array | null = null;
let cachedSpatialWeights: Float32Array | null = null;

function ensureTables(): { linear: Float32Array; rangeWeights: Float32Array; spatialWeights: Float32Array } {
  if (!cachedLinear) {
    cachedLinear = new Float32Array(256);
    for (let i = 0; i < 256; i += 1) cachedLinear[i] = srgbToLinearChannel(i / 255);
  }
  if (!cachedRangeWeights) {
    cachedRangeWeights = new Float32Array(6100);
    for (let i = 0; i < 6100; i += 1) cachedRangeWeights[i] = Math.exp(-i * 32 / (2 * 40 * 40));
  }
  if (!cachedSpatialWeights) {
    cachedSpatialWeights = new Float32Array(33);
    for (let i = 0; i < 33; i += 1) cachedSpatialWeights[i] = Math.exp(-i / 3);
  }
  return { linear: cachedLinear, rangeWeights: cachedRangeWeights, spatialWeights: cachedSpatialWeights };
}

/** Photo-guided enlargement of the portrait grid; exact interiors keep blur sampling honest. */
export interface SubjectCutoutImage {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/** The model exposes a thresholded full-size mask; recover its cell centers before interpolation. */
export function refineSubjectCutout(source: SubjectCutoutImage, alpha: Uint8Array, grid = subjectCutoutGrid(source.width, source.height)): Uint8Array {
  const { width, height, rgba } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || rgba.length !== width * height * 4 || !Number.isSafeInteger(grid.width) || !Number.isSafeInteger(grid.height)
    || grid.width < 1 || grid.height < 1 || grid.width > width || grid.height > height
    || (alpha.length !== width * height && alpha.length !== grid.width * grid.height)) throw new Error('Invalid subject refinement input');
  if (grid.width === width && grid.height === height) return alpha.slice();

  const { linear, rangeWeights, spatialWeights } = ensureTables();
  const gw = grid.width, gh = grid.height;
  const coarse = new Uint8Array(gw * gh);
  const colors = new Uint8Array(coarse.length * 3);
  const coarseLinear = new Float32Array(coarse.length * 3);
  const fromCoarse = alpha.length === coarse.length;
  for (let y = 0; y < gh; y += 1) {
    const py = Math.min(height - 1, Math.floor((y + 0.5) * height / gh)) * width;
    for (let x = 0; x < gw; x += 1) {
      const index = y * gw + x;
      const pixel = py + Math.min(width - 1, Math.floor((x + 0.5) * width / gw));
      coarse[index] = alpha[fromCoarse ? index : pixel]!;
      const p4 = pixel * 4, c3 = index * 3;
      const r = rgba[p4]!, g = rgba[p4 + 1]!, b = rgba[p4 + 2]!;
      colors[c3] = r; colors[c3 + 1] = g; colors[c3 + 2] = b;
      coarseLinear[c3] = linear[r]!; coarseLinear[c3 + 1] = linear[g]!; coarseLinear[c3 + 2] = linear[b]!;
    }
  }

  // Precompute horizontal coordinate tables and group columns by coarse x0 so uniform interior runs skip per-pixel work.
  const scaleX = gw / width, scaleY = gh / height;
  const gxTable = new Float64Array(width);
  const fxTable = new Float64Array(width);
  const x0Table = new Int32Array(width);
  const x1Table = new Int32Array(width);
  const spanStarts: number[] = [];
  const spanEnds: number[] = [];
  const spanX0: number[] = [];
  const spanX1: number[] = [];
  for (let x = 0; x < width; x += 1) {
    const gx = Math.max(0, Math.min(gw - 1, (x + 0.5) * scaleX - 0.5));
    const x0 = Math.floor(gx), x1 = Math.min(gw - 1, x0 + 1);
    gxTable[x] = gx; fxTable[x] = gx - x0; x0Table[x] = x0; x1Table[x] = x1;
    if (spanStarts.length === 0 || spanX0[spanX0.length - 1] !== x0 || spanX1[spanX1.length - 1] !== x1) {
      if (spanStarts.length > 0) spanEnds.push(x);
      spanStarts.push(x); spanX0.push(x0); spanX1.push(x1);
    }
  }
  if (spanStarts.length > 0) spanEnds.push(width);
  const spanCount = spanStarts.length;

  const output = new Uint8Array(width * height);
  const minContrast = (20 / 255) ** 2;
  for (let y = 0; y < height; y += 1) {
    const gy = Math.max(0, Math.min(gh - 1, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(gy), y1 = Math.min(gh - 1, y0 + 1), fy = gy - y0;
    const row0 = y0 * gw, row1 = y1 * gw;
    const yyMin = Math.max(0, y0 - 1), yyMax = Math.min(gh - 1, y0 + 2);
    const dstRow = y * width;

    for (let s = 0; s < spanCount; s += 1) {
      const startX = spanStarts[s]!, endX = spanEnds[s]!;
      const x0 = spanX0[s]!, x1 = spanX1[s]!;
      const c00 = coarse[row0 + x0]!, c01 = coarse[row0 + x1]!;
      const c10 = coarse[row1 + x0]!, c11 = coarse[row1 + x1]!;
      if (c00 === 0 && c01 === 0 && c10 === 0 && c11 === 0) continue;

      const xxMin = Math.max(0, x0 - 1), xxMax = Math.min(gw - 1, x0 + 2);
      if (c00 === 255 && c01 === 255 && c10 === 255 && c11 === 255) {
        let stencilAllOpaque = true;
        for (let yy = yyMin; yy <= yyMax && stencilAllOpaque; yy += 1) {
          const sRow = yy * gw;
          for (let xx = xxMin; xx <= xxMax; xx += 1) {
            if (coarse[sRow + xx] !== 255) { stencilAllOpaque = false; break; }
          }
        }
        if (stencilAllOpaque) {
          output.fill(255, dstRow + startX, dstRow + endX);
          continue;
        }
      }

      for (let x = startX; x < endX; x += 1) {
        const fx = fxTable[x]!;
        const top = c00 * (1 - fx) + c01 * fx;
        const bottom = c10 * (1 - fx) + c11 * fx;
        const smooth = top * (1 - fy) + bottom * fy;
        const index = dstRow + x;
        if (smooth === 0 || smooth === 255) { output[index] = smooth; continue; }
        const gx = gxTable[x]!;
        const pixel = index * 4, red = rgba[pixel]!, green = rgba[pixel + 1]!, blue = rgba[pixel + 2]!;
        let weighted = 0, total = 0, fw = 0, bw = 0, fr = 0, fg = 0, fb = 0, br = 0, bg = 0, bb = 0;
        for (let yy = yyMin; yy <= yyMax; yy += 1) {
          const dy2 = (yy - gy) * (yy - gy);
          const sRow = yy * gw;
          for (let xx = xxMin; xx <= xxMax; xx += 1) {
            const sample = sRow + xx, color = sample * 3;
            const dr = red - colors[color]!, dg = green - colors[color + 1]!, db = blue - colors[color + 2]!;
            const spatial = (xx - gx) * (xx - gx) + dy2;
            const weight = rangeWeights[Math.min(6099, (dr * dr + dg * dg + db * db) >>> 5)]!
              * spatialWeights[Math.min(32, Math.round(spatial * 2))]!;
            const sampleAlpha = coarse[sample]!;
            total += weight; weighted += weight * sampleAlpha;
            const lr = coarseLinear[color]!, lg = coarseLinear[color + 1]!, lb = coarseLinear[color + 2]!;
            const fraction = sampleAlpha / 255;
            const foreground = weight * fraction, background = weight * (1 - fraction);
            fw += foreground; bw += background;
            fr += foreground * lr; fg += foreground * lg; fb += foreground * lb;
            br += background * lr; bg += background * lg; bb += background * lb;
          }
        }
        let value = total > 0.00001 ? weighted / total : smooth;
        if (fw > 0 && bw > 0) {
          br /= bw; bg /= bw; bb /= bw;
          const rr = fr / fw - br, gg = fg / fw - bg, bl = fb / fw - bb;
          const contrast = rr * rr + gg * gg + bl * bl;
          // A colour line estimates partial coverage; low contrast retains the spatial estimate.
          if (contrast > minContrast) value = 255 * Math.max(0, Math.min(1,
            ((linear[red]! - br) * rr + (linear[green]! - bg) * gg + (linear[blue]! - bb) * bl) / contrast));
        }
        output[index] = Math.round(value);
      }
    }
  }
  return featherSubjectCutout(output, width, height);
}

const FEATHER_BLOCK = 32;

/** A compact triangular kernel softens subpixel hair without a fixed-size halo. */
export function featherSubjectCutout(alpha: Uint8Array, width: number, height: number): Uint8Array {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || alpha.length !== width * height) {
    throw new Error('Invalid subject feather input');
  }
  const radius = Math.max(1, Math.round(Math.min(width, height) / 1400));
  const denominator = (radius + 1) ** 2;
  const weights = new Int32Array(2 * radius + 1);
  for (let d = -radius; d <= radius; d += 1) weights[d + radius] = radius + 1 - Math.abs(d);

  const horizontal = new Uint8Array(alpha.length);
  const numBlocks = Math.ceil(width / FEATHER_BLOCK);
  // 0 = block horizontal output is uniformly 0; 255 = uniformly 255; 1 = mixed.
  const blockTags = new Uint8Array(height * numBlocks);

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    const tagRow = y * numBlocks;
    for (let b = 0; b < numBlocks; b += 1) {
      const startX = b * FEATHER_BLOCK;
      const endX = Math.min(width, startX + FEATHER_BLOCK);
      const checkStart = Math.max(0, startX - radius);
      const checkEnd = Math.min(width, endX + radius);
      const first = alpha[rowOffset + checkStart]!;
      let uniform = first === 0 || first === 255;
      if (uniform) {
        for (let x = checkStart + 1; x < checkEnd; x += 1) {
          if (alpha[rowOffset + x] !== first) { uniform = false; break; }
        }
      }
      if (uniform) {
        blockTags[tagRow + b] = first;
        if (first === 255) horizontal.fill(255, rowOffset + startX, rowOffset + endX);
        continue;
      }
      blockTags[tagRow + b] = 1;
      for (let x = startX; x < endX; x += 1) {
        let sum = 0;
        for (let dx = -radius; dx <= radius; dx += 1) {
          const sx = x + dx < 0 ? 0 : x + dx >= width ? width - 1 : x + dx;
          sum += alpha[rowOffset + sx]! * weights[dx + radius]!;
        }
        horizontal[rowOffset + x] = Math.round(sum / denominator);
      }
    }
  }

  const output = new Uint8Array(alpha.length);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    const yMin = Math.max(0, y - radius);
    const yMax = Math.min(height - 1, y + radius);
    for (let b = 0; b < numBlocks; b += 1) {
      const startX = b * FEATHER_BLOCK;
      const endX = Math.min(width, startX + FEATHER_BLOCK);
      const firstTag = blockTags[yMin * numBlocks + b]!;
      let uniform = firstTag === 0 || firstTag === 255;
      if (uniform) {
        for (let ny = yMin + 1; ny <= yMax; ny += 1) {
          if (blockTags[ny * numBlocks + b] !== firstTag) { uniform = false; break; }
        }
      }
      if (uniform) {
        if (firstTag === 255) output.fill(255, rowOffset + startX, rowOffset + endX);
        continue;
      }
      for (let x = startX; x < endX; x += 1) {
        let sum = 0;
        for (let dy = -radius; dy <= radius; dy += 1) {
          const sy = y + dy < 0 ? 0 : y + dy >= height ? height - 1 : y + dy;
          sum += horizontal[sy * width + x]! * weights[dy + radius]!;
        }
        output[rowOffset + x] = Math.round(sum / denominator);
      }
    }
  }
  return output;
}

/**
 * Measures whether blurring the background region would leave the photograph visually unchanged.
 * Both seamless studio backdrops and smooth gradient sweeps produce near-zero local variation
 * across background pixels once eroded away from the subject silhouette.
 */
export function isBackgroundFeaturelessV1(width: number, height: number, rgba: Uint8Array, subjectAlpha: Uint8Array): boolean {
  if (width < 1 || height < 1 || rgba.length !== width * height * 4 || subjectAlpha.length !== width * height) return false;
  const scale = Math.min(1, 200 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const gridRgba = new Uint8Array(w * h * 4);
  const gridAlpha = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) * height / h));
    for (let x = 0; x < w; x += 1) {
      // Divide by scale along both axes so smoothness is measured across the full background width, not a left-margin strip.
      const sx = Math.min(width - 1, Math.floor((x + 0.5) * width / w));
      const si = sy * width + sx, di = y * w + x;
      gridAlpha[di] = subjectAlpha[si]!;
      gridRgba[di * 4] = rgba[si * 4]!;
      gridRgba[di * 4 + 1] = rgba[si * 4 + 1]!;
      gridRgba[di * 4 + 2] = rgba[si * 4 + 2]!;
      gridRgba[di * 4 + 3] = 255;
    }
  }
  const measureSmoothness = (bg: Uint8Array): boolean => {
    const erode = w >= 12 && h >= 12 ? Math.max(1, Math.round(Math.max(w, h) * 0.015)) : 0;
    const interior = new Uint8Array(w * h);
    let interiorCount = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (!bg[y * w + x]) continue;
        let clear = true;
        for (let dy = -erode; dy <= erode && clear; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -erode; dx <= erode; dx += 1) {
            const nx = x + dx;
            if (nx >= 0 && nx < w && !bg[ny * w + nx]) { clear = false; break; }
          }
        }
        if (clear) { interior[y * w + x] = 1; interiorCount += 1; }
      }
    }
    const domain = interiorCount >= Math.max(8, Math.floor(w * h * 0.04)) ? interior : bg;
    const radius = Math.max(1, Math.round(Math.max(w, h) * 0.025));
    const step = Math.max(1, Math.floor(radius / 2));
    const diffs: number[] = [];
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (!domain[y * w + x]) continue;
        let sr = 0, sg = 0, sb = 0, count = 0;
        const y0 = Math.max(0, y - radius), y1 = Math.min(h - 1, y + radius);
        const x0 = Math.max(0, x - radius), x1 = Math.min(w - 1, x + radius);
        for (let ny = y0; ny <= y1; ny += step) {
          for (let nx = x0; nx <= x1; nx += step) {
            const ni = ny * w + nx;
            if (!bg[ni]) continue;
            sr += gridRgba[ni * 4]!;
            sg += gridRgba[ni * 4 + 1]!;
            sb += gridRgba[ni * 4 + 2]!;
            count += 1;
          }
        }
        if (count < 2) continue;
        const o = (y * w + x) * 4;
        diffs.push((Math.abs(gridRgba[o]! - sr / count) + Math.abs(gridRgba[o + 1]! - sg / count) + Math.abs(gridRgba[o + 2]! - sb / count)) / 3);
      }
    }
    if (diffs.length < 4) return false;
    diffs.sort((a, b) => a - b);
    const median = diffs[Math.floor(diffs.length * 0.5)]!;
    const p85 = diffs[Math.floor(diffs.length * 0.85)]!;
    return median <= 1.2 && p85 <= 2.5;
  };
  if (w >= 8 && h >= 8) {
    const edge: number[] = [];
    for (let x = 0; x < w; x += 1) edge.push(x, (h - 1) * w + x);
    for (let y = 1; y < h - 1; y += 1) edge.push(y * w, y * w + w - 1);
    let mr = 0, mg = 0, mb = 0;
    for (const i of edge) {
      mr += gridRgba[i * 4]! / edge.length;
      mg += gridRgba[i * 4 + 1]! / edge.length;
      mb += gridRgba[i * 4 + 2]! / edge.length;
    }
    let vr = 0, vg = 0, vb = 0, maxDev = 0;
    for (const i of edge) {
      const dr = Math.abs(gridRgba[i * 4]! - mr), dg = Math.abs(gridRgba[i * 4 + 1]! - mg), db = Math.abs(gridRgba[i * 4 + 2]! - mb);
      vr += (dr * dr) / edge.length; vg += (dg * dg) / edge.length; vb += (db * db) / edge.length;
      maxDev = Math.max(maxDev, dr, dg, db);
    }
    const sigma = Math.sqrt(Math.max(vr, vg, vb));
    if (sigma <= 8 && maxDev <= 24) {
      const thr = Math.min(48, Math.max(12, 6 * sigma));
      const flooded = new Uint8Array(w * h);
      const queue = [...edge];
      for (const i of edge) flooded[i] = 1;
      for (let head = 0; head < queue.length; head += 1) {
        const cur = queue[head]!;
        const cx = cur % w, cy = Math.floor(cur / w);
        for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]] as const) {
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const ni = ny * w + nx;
          if (flooded[ni]) continue;
          if (Math.max(Math.abs(gridRgba[ni * 4]! - mr), Math.abs(gridRgba[ni * 4 + 1]! - mg), Math.abs(gridRgba[ni * 4 + 2]! - mb)) <= thr) {
            flooded[ni] = 1; queue.push(ni);
          }
        }
      }
      const share = queue.length / (w * h);
      if (share >= 0.2 && share <= 0.99 && measureSmoothness(flooded)) return true;
    }
  }
  const maskBg = new Uint8Array(gridAlpha.length);
  for (let i = 0; i < gridAlpha.length; i += 1) if (gridAlpha[i]! <= 15) maskBg[i] = 1;
  if (measureSmoothness(maskBg)) return true;
  // Shallow-depth-of-field portraits can have broad out-of-focus colour transitions whose macro drift
  // exceeds the eroded-window threshold even though another Gaussian blur pass changes pixels by < 1/255.
  const blurRadius = Math.max(1, Math.round(Math.max(w, h) * 0.008));
  let blurDeltaSum = 0;
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.max(0, y - blurRadius), y1 = Math.min(h - 1, y + blurRadius);
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const bgWeight = (255 - gridAlpha[i]!) / 255;
      if (bgWeight <= 0) continue;
      const x0 = Math.max(0, x - blurRadius), x1 = Math.min(w - 1, x + blurRadius);
      let sr = 0, sg = 0, sb = 0, count = 0;
      for (let ny = y0; ny <= y1; ny += 1) {
        for (let nx = x0; nx <= x1; nx += 1) {
          const no = (ny * w + nx) * 4;
          sr += gridRgba[no]!;
          sg += gridRgba[no + 1]!;
          sb += gridRgba[no + 2]!;
          count += 1;
        }
      }
      if (count < 2) continue;
      const o = i * 4;
      blurDeltaSum += bgWeight * (Math.abs(gridRgba[o]! - sr / count) + Math.abs(gridRgba[o + 1]! - sg / count) + Math.abs(gridRgba[o + 2]! - sb / count)) / 3;
    }
  }
  return blurDeltaSum / (w * h) <= 1.35;
}
