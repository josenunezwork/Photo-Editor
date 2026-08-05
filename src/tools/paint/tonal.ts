import type { DodgeBurnRange, SpongeMode } from '@/model/EditorValueTypes';

export function dodgeBurnChannel(value: number, exposure: number, range: DodgeBurnRange): number {
  const v = Math.min(1, Math.max(0, value));
  let output: number;
  if (range === 'highlights') {
    output = v * (1 + exposure * 0.333333);
  } else if (range === 'midtones') {
    const factor = exposure < 0 ? 1 - exposure * 0.333333 : 1 / (1 + exposure);
    output = v ** factor;
  } else if (exposure >= 0) {
    const factor = 0.333333 * exposure;
    output = factor + v - factor * v;
  } else {
    const factor = -0.333333 * exposure;
    output = v < factor ? 0 : (v - factor) / (1 - factor);
  }
  return Math.min(1, Math.max(0, output));
}

export function spongeSaturation(saturation: number, rate: number, mode: SpongeMode): number {
  const value = Math.min(1, Math.max(0, saturation));
  return mode === 'saturate'
    ? Math.min(1, Math.max(0, value * (1 + 0.333333 * rate)))
    : value * (1 - 0.333333 * rate);
}
