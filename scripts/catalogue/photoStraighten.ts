/** Turns a leaning photo upright for `photos:check --straighten`, cropped as the editor's Rotate Image by Angle crops it. */
import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { cropOutputRect } from '@/tools/cropOutput';

type Pixels = { readonly width: number; readonly height: number; readonly data: Uint8Array };
const STEPS = 16383;
const TO_BYTE = Uint8Array.from({ length: STEPS + 1 }, (_, i) => { const v = i / STEPS; return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); });
/** How much each of the four neighbors in a row counts at `t` between the middle two (Catmull-Rom). */
const weigh = (t: number, out: Float64Array) => { out[0] = ((2 - t) * t - 1) * t / 2; out[1] = ((3 * t - 5) * t * t + 2) / 2; out[2] = ((4 - 3 * t) * t + 1) * t / 2; out[3] = (t - 1) * t * t / 2; };

/** `degrees` above 0 turns clockwise. Mixed in linear light, each pixel by how much of it is there. */
export function turnPhoto({ data, height, width }: Pixels, degrees: number): Pixels {
  const angle = degrees * Math.PI / 180, crop = cropOutputRect({ x: 0, y: 0, w: width, h: height }, { width, height }, angle, true);
  const w = Math.round(crop.w), h = Math.round(crop.h), out = new Uint8Array(w * h * 4), c = Math.cos(angle), s = Math.sin(angle), wx = new Float64Array(4), wy = new Float64Array(4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const dx = x + 0.5 - w / 2, dy = y + 0.5 - h / 2, sx = width / 2 + c * dx + s * dy - 0.5, sy = height / 2 - s * dx + c * dy - 0.5, left = Math.floor(sx), top = Math.floor(sy);
    weigh(sx - left, wx); weigh(sy - top, wy);
    let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < 4; j += 1) {
      const row = Math.max(0, Math.min(height - 1, top - 1 + j)) * width;
      for (let i = 0; i < 4; i += 1) {
        const at = (row + Math.max(0, Math.min(width - 1, left - 1 + i))) * 4, part = wx[i]! * wy[j]! * data[at + 3]! / 255;
        r += SRGB8_TO_LINEAR[data[at]!]! * part; g += SRGB8_TO_LINEAR[data[at + 1]!]! * part; b += SRGB8_TO_LINEAR[data[at + 2]!]! * part; a += part;
      }
    }
    const to = (y * w + x) * 4, byte = (sum: number) => TO_BYTE[Math.round(Math.max(0, Math.min(1, sum / a)) * STEPS)]!;
    if (a > 0) { out[to] = byte(r); out[to + 1] = byte(g); out[to + 2] = byte(b); out[to + 3] = Math.round(Math.min(1, a) * 255); }
  }
  return { width: w, height: h, data: out };
}
