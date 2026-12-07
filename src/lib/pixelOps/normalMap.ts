/**
 * Normal map generator (height-from-luminance).
 *
 * Treats the image luminance as a height field and derives a tangent-space normal
 * map — the standard texture-authoring trick (Photoshop's *Generate Normal Map*,
 * GIMP's normalmap plugin). The surface slope is estimated with Sobel gradients,
 * and the normal n = normalize(−s·dx, −s·dy, 1) is packed into RGB with the usual
 * [-1,1]→[0,1] encoding, giving the familiar lavender-blue normal texture used for
 * real-time bump/relief lighting. Pure, deterministic, no GPU. Alpha preserved. A
 * neighbour under alpha 0 reads as the centre height (flat across the hole, like the clamped
 * border), so hidden RGB never shapes visible relief; alpha-0 pixels are left as found.
 */

import { REC709, type RgbaImage } from './rgbaImage';

export interface NormalMapOptions {
  /** Bump strength (slope scale). Higher = steeper relief. Clamped >= 0. Default 2. */
  strength?: number;
  /** Invert height (treat dark as high instead of bright). Default false. */
  invert?: boolean;
}

/**
 * Generate a tangent-space normal map. Returns a new image; the input is not
 * mutated and alpha is preserved.
 */
export function normalMap(img: RgbaImage, options: NormalMapOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const strength = Math.max(0, options.strength ?? 2);
  const sign = options.invert ? -1 : 1;
  const n = width * height;

  // Height field = luminance in [0,1].
  const h = new Float32Array(n);
  for (let p = 0; p < n; p += 1) {
    const i = p * 4;
    h[p] = (sign * (data[i] * REC709[0] + data[i + 1] * REC709[1] + data[i + 2] * REC709[2])) / 255;
  }

  const at = (x: number, y: number, cx: number, cy: number): number => {
    let xx = x;
    let yy = y;
    if (xx < 0) xx = 0;
    else if (xx >= width) xx = width - 1;
    if (yy < 0) yy = 0;
    else if (yy >= height) yy = height - 1;
    const q = yy * width + xx;
    return data[q * 4 + 3] === 0 ? h[cy * width + cx] : h[q];
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] === 0) continue; // alpha 0: leave RGB as found
      // Sobel slope estimate (clamp-to-edge borders).
      const tl = at(x - 1, y - 1, x, y);
      const t = at(x, y - 1, x, y);
      const tr = at(x + 1, y - 1, x, y);
      const l = at(x - 1, y, x, y);
      const r = at(x + 1, y, x, y);
      const bl = at(x - 1, y + 1, x, y);
      const b = at(x, y + 1, x, y);
      const br = at(x + 1, y + 1, x, y);
      const dx = tr + 2 * r + br - (tl + 2 * l + bl);
      const dy = bl + 2 * b + br - (tl + 2 * t + tr);

      // Normal = normalize(-strength·dx, -strength·dy, 1).
      let nx = -strength * dx;
      let ny = -strength * dy;
      const nz = 1;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= inv;
      ny *= inv;
      const nzn = nz * inv;

      const o = (y * width + x) * 4;
      out.data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      out.data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out.data[o + 2] = Math.round((nzn * 0.5 + 0.5) * 255);
      // alpha preserved.
    }
  }

  return out;
}
