import {
  deltaE2000Lab as marketplaceDeltaE2000Lab,
  deltaE2000Srgb8 as marketplaceDeltaE2000Srgb8,
  srgb8ToLab as marketplaceSrgb8ToLab,
  srgb8ToLabInto as marketplaceSrgb8ToLabInto,
  type CieLab,
} from '@/lib/marketplace/color';

export type { CieLab };

export function srgb8ToLab(r: number, g: number, b: number): CieLab {
  return marketplaceSrgb8ToLab(r, g, b);
}

export function srgb8ToLabInto(r: number, g: number, b: number, output: Float64Array): void {
  marketplaceSrgb8ToLabInto(r, g, b, output);
}

export function deltaE2000Lab(reference: CieLab, sample: CieLab): number {
  return marketplaceDeltaE2000Lab(reference, sample);
}

export function deltaE2000Srgb8(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
): number {
  return marketplaceDeltaE2000Srgb8(r1, g1, b1, r2, g2, b2);
}
