import { srgbToLinearChannel } from '@/lib/color/color';

const linear = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));

/** Photo-guided enlargement of the portrait grid; exact interiors keep blur sampling honest. */
export interface SubjectCutoutImage {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}
export interface SubjectCutoutGrid { readonly width: number; readonly height: number }

export function subjectCutoutGrid(width: number, height: number): SubjectCutoutGrid {
  const scale = Math.min(1, 256 / width, 256 / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** The model exposes a thresholded full-size mask; recover its cell centers before interpolation. */
export function refineSubjectCutout(source: SubjectCutoutImage, alpha: Uint8Array, grid = subjectCutoutGrid(source.width, source.height)): Uint8Array {
  const { width, height, rgba } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || rgba.length !== width * height * 4 || !Number.isSafeInteger(grid.width) || !Number.isSafeInteger(grid.height)
    || grid.width < 1 || grid.height < 1 || grid.width > width || grid.height > height
    || (alpha.length !== width * height && alpha.length !== grid.width * grid.height)) throw new Error('Invalid subject refinement input');
  if (grid.width === width && grid.height === height) return alpha.slice();
  const coarse = new Uint8Array(grid.width * grid.height);
  const colors = new Uint8Array(coarse.length * 3);
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
    const index = y * grid.width + x;
    const pixel = Math.min(height - 1, Math.floor((y + 0.5) * height / grid.height)) * width
      + Math.min(width - 1, Math.floor((x + 0.5) * width / grid.width));
    coarse[index] = alpha[alpha.length === coarse.length ? index : pixel]!;
    colors.set(rgba.subarray(pixel * 4, pixel * 4 + 3), index * 3);
  }
  const rangeWeights = Float32Array.from({ length: 6100 }, (_, i) => Math.exp(-i * 32 / (2 * 40 * 40)));
  const spatialWeights = Float32Array.from({ length: 33 }, (_, i) => Math.exp(-i / 3));
  const output = new Uint8Array(width * height);
  const scaleX = grid.width / width, scaleY = grid.height / height;
  for (let y = 0; y < height; y++) {
    const gy = Math.max(0, Math.min(grid.height - 1, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(gy), y1 = Math.min(grid.height - 1, y0 + 1), fy = gy - y0;
    for (let x = 0; x < width; x++) {
      const gx = Math.max(0, Math.min(grid.width - 1, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(gx), x1 = Math.min(grid.width - 1, x0 + 1), fx = gx - x0;
      const top = coarse[y0 * grid.width + x0]! * (1 - fx) + coarse[y0 * grid.width + x1]! * fx;
      const bottom = coarse[y1 * grid.width + x0]! * (1 - fx) + coarse[y1 * grid.width + x1]! * fx;
      const smooth = top * (1 - fy) + bottom * fy;
      const index = y * width + x;
      if (smooth === 0 || smooth === 255) { output[index] = smooth; continue; }
      const pixel = index * 4, red = rgba[pixel]!, green = rgba[pixel + 1]!, blue = rgba[pixel + 2]!;
      let weighted = 0, total = 0, fw = 0, bw = 0, fr = 0, fg = 0, fb = 0, br = 0, bg = 0, bb = 0;
      for (let yy = Math.max(0, y0 - 1); yy <= Math.min(grid.height - 1, y0 + 2); yy++) {
        for (let xx = Math.max(0, x0 - 1); xx <= Math.min(grid.width - 1, x0 + 2); xx++) {
          const sample = yy * grid.width + xx, color = sample * 3;
          const dr = red - colors[color]!, dg = green - colors[color + 1]!, db = blue - colors[color + 2]!;
          const spatial = (xx - gx) ** 2 + (yy - gy) ** 2;
          const weight = rangeWeights[Math.min(6099, (dr * dr + dg * dg + db * db) >>> 5)]!
            * spatialWeights[Math.min(32, Math.round(spatial * 2))]!;
          total += weight; weighted += weight * coarse[sample]!;
          const fraction = coarse[sample]! / 255;
          const foreground = weight * fraction, background = weight * (1 - fraction);
          fw += foreground; bw += background;
          fr += foreground * linear[colors[color]!]!; fg += foreground * linear[colors[color + 1]!]!; fb += foreground * linear[colors[color + 2]!]!;
          br += background * linear[colors[color]!]!; bg += background * linear[colors[color + 1]!]!; bb += background * linear[colors[color + 2]!]!;
        }
      }
      let value = total > 0.00001 ? weighted / total : smooth;
      if (fw > 0 && bw > 0) {
        br /= bw; bg /= bw; bb /= bw;
        const rr = fr / fw - br, gg = fg / fw - bg, bl = fb / fw - bb;
        const contrast = rr * rr + gg * gg + bl * bl;
        // A colour line estimates partial coverage; low contrast retains the spatial estimate.
        if (contrast > (20 / 255) ** 2) value = 255 * Math.max(0, Math.min(1,
          ((linear[red]! - br) * rr + (linear[green]! - bg) * gg + (linear[blue]! - bb) * bl) / contrast));
      }
      output[index] = Math.round(value);
    }
  }
  return featherSubjectCutout(output, width, height);
}

/** A compact triangular kernel softens subpixel hair without a fixed-size halo. */
export function featherSubjectCutout(alpha: Uint8Array, width: number, height: number): Uint8Array {
  if (alpha.length !== width * height) throw new Error('Invalid subject feather input');
  const radius = Math.max(1, Math.round(Math.min(width, height) / 1400));
  const horizontal = new Uint8Array(alpha.length), output = new Uint8Array(alpha.length);
  const denominator = (radius + 1) ** 2;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let dx = -radius; dx <= radius; dx++) sum += alpha[y * width + Math.max(0, Math.min(width - 1, x + dx))]! * (radius + 1 - Math.abs(dx));
    horizontal[y * width + x] = Math.round(sum / denominator);
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let dy = -radius; dy <= radius; dy++) sum += horizontal[Math.max(0, Math.min(height - 1, y + dy)) * width + x]! * (radius + 1 - Math.abs(dy));
    output[y * width + x] = Math.round(sum / denominator);
  }
  return output;
}

