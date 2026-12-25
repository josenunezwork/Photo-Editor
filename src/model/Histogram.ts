export interface HistogramData {
  bins: number;
  luminance: Uint32Array;
  red: Uint32Array;
  green: Uint32Array;
  blue: Uint32Array;
  max: number;
  sampleCount: number;
  /** The color of a gray thing in these pixels (`photoNeutral`); absent when nobody looked. */
  neutral?: readonly [number, number, number];
}

export function emptyHistogramData(bins = 256): HistogramData {
  return {
    bins,
    luminance: new Uint32Array(bins),
    red: new Uint32Array(bins),
    green: new Uint32Array(bins),
    blue: new Uint32Array(bins),
    max: 0,
    sampleCount: 0,
  };
}
