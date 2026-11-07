import type { Raster } from '../graphicsPack/decode';
import { POLICY, need, type Accuracy, type Roi, type Score, scoreNumber } from './contract';
export const psnr = (error: number, samples: number): Score => error === 0 ? 'Infinity' : 10 * Math.log10(255 ** 2 * samples / error);
/** Stored sRGB bytes are the independent fixture's reference domain; alpha never weights away hidden RGB. */
export function accuracy(source: Raster, candidate: Raster, rois: Roi[]): Accuracy {
  need(source.width === candidate.width && source.height === candidate.height && source.data.length === candidate.data.length
    && source.data.length === source.width * source.height * 4, 'accuracy-geometry-mismatch');
  const { width, height } = source, a = source.data, b = candidate.data;
  let total = 0, edgeError = 0, edgePixels = 0, maxError = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4; let error = 0, edge = false;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a[p + c]! - b[p + c]!); error += d * d; maxError = Math.max(maxError, d);
      const v = a[p + c]!;
      if (x && Math.abs(v - a[p - 4 + c]!) >= POLICY.edgeDifference
        || x + 1 < width && Math.abs(v - a[p + 4 + c]!) >= POLICY.edgeDifference
        || y && Math.abs(v - a[p - width * 4 + c]!) >= POLICY.edgeDifference
        || y + 1 < height && Math.abs(v - a[p + width * 4 + c]!) >= POLICY.edgeDifference) edge = true;
    }
    total += error; if (edge) { edgeError += error; edgePixels++; }
  }
  const region = (x: number, y: number, w: number, h: number) => {
    const sums = [0, 0, 0]; let exact = true;
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
      const p = (yy * width + xx) * 4;
      for (let c = 0; c < 4; c++) {
        const d = a[p + c]! - b[p + c]!; if (d) exact = false;
        if (c < 3) sums[c] = sums[c]! + d * d;
      }
    }
    return { psnr: psnr(sums[0]! + sums[1]! + sums[2]!, 3 * w * h), channels: sums.map(s => psnr(s, w * h)), exact };
  };
  let worstTile: Accuracy['worstTile'] = { x: 0, y: 0, width: Math.min(16, width), height: Math.min(16, height), psnr: 'Infinity' };
  let worstChannelTile: Accuracy['worstChannelTile'] = { x: 0, y: 0, channel: 0, psnr: 'Infinity' };
  for (let y = 0; y < height; y += POLICY.tileSide) for (let x = 0; x < width; x += POLICY.tileSide) {
    const w = Math.min(POLICY.tileSide, width - x), h = Math.min(POLICY.tileSide, height - y), r = region(x, y, w, h);
    if (scoreNumber(r.psnr) < scoreNumber(worstTile.psnr)) worstTile = { x, y, width: w, height: h, psnr: r.psnr };
    for (let c = 0; c < 3; c++) if (scoreNumber(r.channels[c]!) < scoreNumber(worstChannelTile.psnr)) worstChannelTile = { x, y, channel: c, psnr: r.channels[c]! };
  }
  const regions = rois.map(r => ({ name: r.name, ...region(r.x, r.y, r.width, r.height) })).map(({ name, psnr, exact }) => ({ name, psnr, exact }));
  const whole = psnr(total, width * height * 3), edge = psnr(edgeError, edgePixels * 3), failures: string[] = [];
  if (scoreNumber(whole) < POLICY.whole) failures.push('whole-rgb-psnr');
  for (const [i, r] of rois.entries()) {
    if (r.kind === 'exact' ? !regions[i]!.exact : scoreNumber(regions[i]!.psnr) < POLICY.roi) failures.push('roi-' + r.kind + ': ' + r.name);
  }
  if (scoreNumber(worstTile.psnr) < POLICY.tile) failures.push('worst-tile-rgb');
  if (scoreNumber(worstChannelTile.psnr) < POLICY.channelTile) failures.push('worst-tile-channel');
  if (scoreNumber(edge) < POLICY.edge) failures.push('source-edge-rgb');
  if (maxError > POLICY.maxError) failures.push('maximum-channel-error');
  return { whole, rois: regions, worstTile, worstChannelTile, edge, edgePixels, maxError, failures };
}
