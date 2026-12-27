import type { MatchedLight } from './matchLight';
import { LINEAR, toByteFast } from './patch';

/** Gives the light back, in place, on straight-alpha sRGB bytes. `amount` 1 is all of it. */
export function applyLight(photo: { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }, light: MatchedLight, amount = 1): void {
  const { rect, from, cell, gridWidth: w, gridHeight: h, gain, sign } = light, times = Float32Array.from({ length: 4097 }, (_, v) => 2 ** ((v - 2048) / 512));
  const data = photo.data, pw = photo.width, rx = rect.x, ry = rect.y, rw = rect.w, rh = rect.h;
  const g0 = gain[0], g1 = gain[1], g2 = gain[2], kSign = sign * amount * 512;
  const invCx = 1 / cell.x, invCy = 1 / cell.y;
  const fx0 = new Int32Array(rw), fx1 = new Int32Array(rw), ftx = new Float32Array(rw);
  for (let x = 0; x < rw; x += 1) {
    const fx = Math.min(w - 1, Math.max(0, (x + rx + 0.5 - from.x) * invCx - 0.5)), x0 = fx | 0;
    fx0[x] = x0; fx1[x] = Math.min(w - 1, x0 + 1); ftx[x] = fx - x0;
  }
  for (let y = 0; y < rh; y += 1) {
    const fy = Math.min(h - 1, Math.max(0, (y + ry + 0.5 - from.y) * invCy - 0.5)), y0 = fy | 0, y1 = Math.min(h - 1, y0 + 1), ty = fy - y0, ity = 1 - ty;
    const r0 = y0 * w, r1 = y1 * w;
    let p = ((y + ry) * pw + rx) * 4;
    for (let x = 0; x < rw; x += 1, p += 4) {
      if (data[p + 3] === 0) continue;
      const x0 = fx0[x]!, x1 = fx1[x]!, tx = ftx[x]!, itx = 1 - tx;
      const i00 = r0 + x0, i01 = r0 + x1, i10 = r1 + x0, i11 = r1 + x1;
      const a0 = (g0[i00]! * itx + g0[i01]! * tx) * ity + (g0[i10]! * itx + g0[i11]! * tx) * ty;
      const a1 = (g1[i00]! * itx + g1[i01]! * tx) * ity + (g1[i10]! * itx + g1[i11]! * tx) * ty;
      const a2 = (g2[i00]! * itx + g2[i01]! * tx) * ity + (g2[i10]! * itx + g2[i11]! * tx) * ty;
      if (Math.abs(a0) >= 0.004) { const idx = Math.min(4096, Math.max(0, Math.round(a0 * kSign + 2048))); data[p] = toByteFast(LINEAR[data[p]!]! * times[idx]!); }
      if (Math.abs(a1) >= 0.004) { const idx = Math.min(4096, Math.max(0, Math.round(a1 * kSign + 2048))); data[p + 1] = toByteFast(LINEAR[data[p + 1]!]! * times[idx]!); }
      if (Math.abs(a2) >= 0.004) { const idx = Math.min(4096, Math.max(0, Math.round(a2 * kSign + 2048))); data[p + 2] = toByteFast(LINEAR[data[p + 2]!]! * times[idx]!); }
    }
  }
}
