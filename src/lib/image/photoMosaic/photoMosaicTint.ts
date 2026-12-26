/**
 * Contrast-preserving photographic tile tinting for Photo Mosaic.
 *
 * Rather than laying a flat milky color wash over a photo, we bilinearly interpolate the tile's
 * 3×3 target RGB field across the tile and blend with W3C Soft Light plus a smooth progressive
 * color pull. At low settings (default 0.22 — well on the side of "True photos") every tile keeps
 * crisp blacks, highlights, and real photographic color while softly hugging the large picture's
 * local light and color gradient.
 */

function softLightChannel(base: number, blend: number): number {
  if (blend <= 0.5) {
    return base - (1 - 2 * blend) * base * (1 - base);
  }
  const d = base <= 0.25 ? ((16 * base - 12) * base + 4) * base : Math.sqrt(base);
  return base + (2 * blend - 1) * (d - base);
}

/** Bilinearly samples one channel (`0=R, 1=G, 2=B`) of the tile's 3×3 target RGB grid at `(u, v) ∈ [0, 1]²`. */
function sample3x3Channel(srgb3x3: Uint8Array, u: number, v: number, channel: number): number {
  // Cell centers sit at 1/6, 3/6, 5/6 -> map [0, 1] to [-0.5, 2.5] clamped to [0, 2].
  const fx = Math.max(0, Math.min(2, u * 3 - 0.5));
  const fy = Math.max(0, Math.min(2, v * 3 - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(2, x0 + 1);
  const y1 = Math.min(2, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;

  const c00 = srgb3x3[(y0 * 3 + x0) * 3 + channel]!;
  const c10 = srgb3x3[(y0 * 3 + x1) * 3 + channel]!;
  const c01 = srgb3x3[(y1 * 3 + x0) * 3 + channel]!;
  const c11 = srgb3x3[(y1 * 3 + x1) * 3 + channel]!;

  const top = c00 + (c10 - c00) * tx;
  const bot = c01 + (c11 - c01) * tx;
  return (top + (bot - top) * ty) / 255;
}

/**
 * Applies smooth, contrast-preserving photographic tinting in-place to an RGBA tile pixel buffer.
 *
 * Uses a mean-shifted exposure & white-balance pull combined with subtle Soft Light so each tile
 * keeps ~90%+ of its photographic contrast and crisp detail (never foggy or washed out) while
 * nudging its local 3×3 tone field cleanly toward the large picture.
 *
 * `tintStrength = 0` leaves pixels completely unchanged ("True photos");
 * `tintStrength = 1` strongly matches the target 3×3 field while keeping photo texture ("True picture").
 */
export function applyPhotographicTileTint(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  target3x3Rgb: Uint8Array,
  tintStrength: number,
): void {
  const s = Math.max(0, Math.min(1, tintStrength));
  if (s <= 0.001 || width <= 0 || height <= 0) return;

  // Measure the tile's own RGB mean so we shift exposure/white-balance relative to the photo's real tones.
  const pixelCount = width * height;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let opaqueCount = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const o = i * 4;
    if (rgba[o + 3] === 0) continue;
    sumR += rgba[o]!;
    sumG += rgba[o + 1]!;
    sumB += rgba[o + 2]!;
    opaqueCount += 1;
  }
  const invOpaque = 1 / Math.max(1, opaqueCount * 255);
  const meanR = sumR * invOpaque;
  const meanG = sumG * invOpaque;
  const meanB = sumB * invOpaque;

  // At default s = 0.25 ("well on the side of true photos"):
  //   shiftAmt ≈ 0.34 (local 3×3 lightness & color moves ~34% toward target),
  //   contrastKeep ≈ 0.93 (keeps 93% of the real photo's crisp internal contrast!),
  //   softAmt ≈ 0.22 (gentle highlight/shadow shaping).
  const shiftAmt = Math.min(0.95, 0.34 * Math.pow(s / 0.25, 0.72));
  const contrastKeep = 1 - 0.22 * s - 0.38 * s * s;
  const softAmt = Math.min(0.65, s * 0.85);
  const invW = 1 / width;
  const invH = 1 / height;

  for (let y = 0; y < height; y += 1) {
    const v = (y + 0.5) * invH;
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const o = rowOff + x * 4;
      if (rgba[o + 3] === 0) continue;

      const u = (x + 0.5) * invW;
      const tr = sample3x3Channel(target3x3Rgb, u, v, 0);
      const tg = sample3x3Channel(target3x3Rgb, u, v, 1);
      const tb = sample3x3Channel(target3x3Rgb, u, v, 2);

      const br = rgba[o]! / 255;
      const bg = rgba[o + 1]! / 255;
      const bb = rgba[o + 2]! / 255;

      // Shift the photo's local mean toward the 3×3 target field while preserving local detail around the mean.
      const mr = meanR + (tr - meanR) * shiftAmt + (br - meanR) * contrastKeep;
      const mg = meanG + (tg - meanG) * shiftAmt + (bg - meanG) * contrastKeep;
      const mb = meanB + (tb - meanB) * shiftAmt + (bb - meanB) * contrastKeep;

      const cr = Math.max(0, Math.min(1, mr));
      const cg = Math.max(0, Math.min(1, mg));
      const cb = Math.max(0, Math.min(1, mb));

      // Gentle Soft Light finishes highlights/shadows cleanly so extreme bright/dark spots harmonize.
      const fr = cr + (softLightChannel(cr, tr) - cr) * softAmt;
      const fg = cg + (softLightChannel(cg, tg) - cg) * softAmt;
      const fb = cb + (softLightChannel(cb, tb) - cb) * softAmt;

      rgba[o] = Math.max(0, Math.min(255, Math.round(fr * 255)));
      rgba[o + 1] = Math.max(0, Math.min(255, Math.round(fg * 255)));
      rgba[o + 2] = Math.max(0, Math.min(255, Math.round(fb * 255)));
    }
  }
}
