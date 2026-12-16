/** The source samples one output pixel reads along one axis, and the part of them that limits ringing. */
export interface ResampleWeights {
  readonly start: number;
  readonly values: Float64Array;
  /** Samples under the tent's footprint: the result may not leave the range they span. */
  readonly coreStart: number;
  readonly coreEnd: number;
}

function sinc(value: number): number {
  if (value === 0) return 1;
  const radians = Math.PI * value;
  return Math.sin(radians) / radians;
}

/** Lanczos-3 stretched over the reduction when shrinking, plain interpolation when enlarging. */
export function resampleWeights(source: number, target: number): ResampleWeights[] {
  const ratio = source / target;
  const reducing = ratio > 1;
  const radius = reducing ? 3 * ratio : 1;
  return Array.from({ length: target }, (_, i) => {
    const center = (i + .5) * ratio - .5;
    const start = Math.max(0, Math.ceil(center - radius));
    const end = Math.min(source - 1, Math.floor(center + radius));
    const values = new Float64Array(end - start + 1);
    let sum = 0;
    for (let j = 0; j < values.length; j++) {
      const distance = Math.abs(start + j - center);
      const position = distance / ratio;
      values[j] = reducing ? (position < 3 ? sinc(position) * sinc(position / 3) : 0) : 1 - distance;
      sum += values[j]!;
    }
    for (let j = 0; j < values.length; j++) values[j]! /= sum;
    const coreStart = Math.max(start, Math.floor(center - ratio) + 1);
    const coreEnd = Math.min(end + 1, Math.ceil(center + ratio));
    return { start, values, coreStart, coreEnd };
  });
}
