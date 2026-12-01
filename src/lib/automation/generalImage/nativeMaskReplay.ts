/** A caller can smooth coverage while keeping the nearest-cell footprint as the write boundary. */
export function resampleRetainedMask(
  mask: Uint8Array, srcW: number, srcH: number, dstW: number, dstH: number,
  mode: 'nearest' | 'inward-bilinear' = 'nearest',
): Uint8Array {
  if (srcW === dstW && srcH === dstH) return mask;
  const out = new Uint8Array(dstW * dstH);
  const xMap = new Int32Array(dstW);
  const xLeft = new Int32Array(dstW);
  const xWeight = new Float64Array(dstW);
  const smooth = mode === 'inward-bilinear' && dstW >= srcW && dstH >= srcH;
  for (let x = 0; x < dstW; x++) {
    const edge = (x + 0.5) * srcW / dstW;
    xMap[x] = Math.floor(edge);
    const center = Math.max(0, Math.min(srcW - 1, edge - 0.5));
    xLeft[x] = Math.floor(center);
    xWeight[x] = center - xLeft[x]!;
  }
  for (let y = 0; y < dstH; y++) {
    const edge = (y + 0.5) * srcH / dstH;
    const nearestRow = Math.floor(edge) * srcW;
    const center = Math.max(0, Math.min(srcH - 1, edge - 0.5));
    const top = Math.floor(center);
    const row0 = top * srcW;
    const row1 = Math.min(srcH - 1, top + 1) * srcW;
    const fy = center - top;
    for (let x = 0; x < dstW; x++) {
      const index = y * dstW + x;
      const prior = mask[nearestRow + xMap[x]!]!;
      if (!prior) continue;
      if (!smooth) {
        out[index] = prior;
        continue;
      }
      const x0 = xLeft[x]!;
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = xWeight[x]!;
      const a = mask[row0 + x0]! * (1 - fx) + mask[row0 + x1]! * fx;
      const b = mask[row1 + x0]! * (1 - fx) + mask[row1 + x1]! * fx;
      out[index] = Math.min(prior, Math.round(a * (1 - fy) + b * fy));
    }
  }
  return out;
}
