import type { LutAsset } from '@/model/LutAsset';

/** CPU oracle for the exact linear-domain, trilinear GPU LUT contract. */
export function sampleLut3d(asset: LutAsset, rgb: readonly [number, number, number]): [number, number, number] {
  const coordinate = rgb.map((value, index) => clamp01((value - asset.domainMin[index]!) / (asset.domainMax[index]! - asset.domainMin[index]!))) as [number, number, number];
  const scaled = coordinate.map((value) => value * (asset.size - 1)) as [number, number, number];
  const low = scaled.map((value) => Math.floor(value)) as [number, number, number];
  const high = low.map((value) => Math.min(asset.size - 1, value + 1)) as [number, number, number];
  const fraction = scaled.map((value, index) => value - low[index]!) as [number, number, number];
  const sample = (r: number, g: number, b: number, channel: number) => asset.data[(((b * asset.size + g) * asset.size + r) * 3) + channel]!;
  const result = [0, 0, 0] as [number, number, number];
  for (let channel = 0; channel < 3; channel += 1) {
    const c00 = mix(sample(low[0], low[1], low[2], channel), sample(high[0], low[1], low[2], channel), fraction[0]);
    const c10 = mix(sample(low[0], high[1], low[2], channel), sample(high[0], high[1], low[2], channel), fraction[0]);
    const c01 = mix(sample(low[0], low[1], high[2], channel), sample(high[0], low[1], high[2], channel), fraction[0]);
    const c11 = mix(sample(low[0], high[1], high[2], channel), sample(high[0], high[1], high[2], channel), fraction[0]);
    result[channel] = mix(mix(c00, c10, fraction[1]), mix(c01, c11, fraction[1]), fraction[2]);
  }
  return result;
}

function mix(a: number, b: number, amount: number): number { return a + (b - a) * amount; }
function clamp01(value: number): number { return Math.max(0, Math.min(1, value)); }
