/** Box-averages an RGBA image down to `dstW × dstH` so huge 24 MP search crops stay fast and crisp. */
export function downsampleRgbaBox(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  const out = new Uint8Array(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  for (let dy = 0; dy < dstH; dy += 1) {
    const sy0 = Math.floor(dy * scaleY);
    const sy1 = Math.max(sy0 + 1, Math.min(srcH, Math.ceil((dy + 1) * scaleY)));
    for (let dx = 0; dx < dstW; dx += 1) {
      const sx0 = Math.floor(dx * scaleX);
      const sx1 = Math.max(sx0 + 1, Math.min(srcW, Math.ceil((dx + 1) * scaleX)));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        const row = sy * srcW;
        for (let sx = sx0; sx < sx1; sx += 1) {
          const p = (row + sx) * 4;
          r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!; a += rgba[p + 3]!;
          n += 1;
        }
      }
      const dp = (dy * dstW + dx) * 4;
      const inv = 1 / Math.max(1, n);
      out[dp] = Math.round(r * inv);
      out[dp + 1] = Math.round(g * inv);
      out[dp + 2] = Math.round(b * inv);
      out[dp + 3] = Math.round(a * inv);
    }
  }
  return out;
}
