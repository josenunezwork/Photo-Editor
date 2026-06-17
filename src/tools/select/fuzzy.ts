import { createSelectionFromMask, type Selection } from '@/model/Selection';

export type SelectCriterion = 'composite' | 'red' | 'green' | 'blue' | 'alpha' | 'hue' | 'saturation' | 'value';

export interface PixelBuffer {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export interface FuzzySelectOptions {
  threshold: number;
  criterion: SelectCriterion;
  antialias: boolean;
  diagonal: boolean;
}

const EPSILON = 1e-6;

export function fuzzySelect(
  source: PixelBuffer,
  sx: number,
  sy: number,
  options: FuzzySelectOptions,
): Selection {
  const width = source.width;
  const height = source.height;
  const x = Math.min(width - 1, Math.max(0, Math.floor(sx)));
  const y = Math.min(height - 1, Math.max(0, Math.floor(sy)));
  const threshold = Math.min(1, Math.max(0, options.threshold / 255));
  const mask = new Float32Array(width * height);
  const seen = new Uint8Array(width * height);
  const seedBase = (y * width + x) * 4;
  const queue: number[] = [y * width + x];

  while (queue.length > 0) {
    const point = queue.pop();

    if (point === undefined || seen[point]) {
      continue;
    }

    const py = Math.floor(point / width);
    const px = point - py * width;
    let xl = px;

    while (xl >= 0) {
      const index = py * width + xl;

      if (seen[index]) {
        break;
      }

      const value = selectValue(pixelDifference(source.data, seedBase, index * 4, options.criterion), threshold, options.antialias);

      if (value <= 0) {
        break;
      }

      mask[index] = value;
      seen[index] = 1;
      xl -= 1;
    }

    xl += 1;

    let xr = px + 1;

    while (xr < width) {
      const index = py * width + xr;

      if (seen[index]) {
        break;
      }

      const value = selectValue(pixelDifference(source.data, seedBase, index * 4, options.criterion), threshold, options.antialias);

      if (value <= 0) {
        break;
      }

      mask[index] = value;
      seen[index] = 1;
      xr += 1;
    }

    xr -= 1;

    const start = options.diagonal ? Math.max(0, xl - 1) : xl;
    const end = options.diagonal ? Math.min(width - 1, xr + 1) : xr;

    for (const nextY of [py - 1, py + 1]) {
      if (nextY < 0 || nextY >= height) {
        continue;
      }

      for (let nx = start; nx <= end; nx += 1) {
        const nextIndex = nextY * width + nx;

        if (!seen[nextIndex]) {
          queue.push(nextIndex);
        }
      }
    }
  }

  return createSelectionFromMask(width, height, mask);
}

export function selectByColor(source: PixelBuffer, referenceIndex: number, options: Omit<FuzzySelectOptions, 'diagonal'>): Selection {
  const threshold = Math.min(1, Math.max(0, options.threshold / 255)) + 0.0001;
  const mask = new Float32Array(source.width * source.height);
  const ref = Math.min(source.width * source.height - 1, Math.max(0, referenceIndex)) * 4;

  for (let index = 0; index < mask.length; index += 1) {
    mask[index] = selectValue(pixelDifference(source.data, ref, index * 4, options.criterion), threshold, options.antialias);
  }

  return createSelectionFromMask(source.width, source.height, mask);
}

export function selectByReferenceColor(
  source: PixelBuffer,
  reference: readonly [number, number, number, number],
  options: Omit<FuzzySelectOptions, 'diagonal'>,
): Selection {
  const threshold = Math.min(1, Math.max(0, options.threshold / 255)) + 0.0001;
  const mask = new Float32Array(source.width * source.height);
  const color = new Uint8Array([
    Math.round(reference[0] * 255),
    Math.round(reference[1] * 255),
    Math.round(reference[2] * 255),
    Math.round(reference[3] * 255),
  ]);

  for (let index = 0; index < mask.length; index += 1) {
    mask[index] = selectValue(pixelDifferenceAgainstColor(source.data, color, index * 4, options.criterion), threshold, options.antialias);
  }

  return createSelectionFromMask(source.width, source.height, mask);
}

function selectValue(diff: number, threshold: number, antialias: boolean): number {
  if (antialias && threshold > 0) {
    const aa = 1.5 - diff / threshold;

    if (aa <= 0) {
      return 0;
    }

    return aa < 0.5 ? aa * 2 : 1;
  }

  return diff > threshold ? 0 : 1;
}

function pixelDifference(data: Uint8Array | Uint8ClampedArray, a: number, b: number, criterion: SelectCriterion): number {
  if (criterion === 'red') {
    return Math.abs(channel(data, a) - channel(data, b));
  }

  if (criterion === 'green') {
    return Math.abs(channel(data, a + 1) - channel(data, b + 1));
  }

  if (criterion === 'blue') {
    return Math.abs(channel(data, a + 2) - channel(data, b + 2));
  }

  if (criterion === 'alpha') {
    return Math.abs(channel(data, a + 3) - channel(data, b + 3));
  }

  if (criterion === 'hue' || criterion === 'saturation' || criterion === 'value') {
    const hsvA = rgbToHsv(channel(data, a), channel(data, a + 1), channel(data, a + 2));
    const hsvB = rgbToHsv(channel(data, b), channel(data, b + 1), channel(data, b + 2));

    if (criterion === 'hue') {
      if ((hsvA.s <= EPSILON) !== (hsvB.s <= EPSILON)) {
        return 10;
      }

      const m = Math.abs(hsvA.h - hsvB.h);
      return Math.min(m, 1 - m);
    }

    if (criterion === 'saturation') {
      return Math.abs(hsvA.s - hsvB.s);
    }

    return Math.abs(hsvA.v - hsvB.v);
  }

  return Math.max(
    Math.abs(channel(data, a) - channel(data, b)),
    Math.abs(channel(data, a + 1) - channel(data, b + 1)),
    Math.abs(channel(data, a + 2) - channel(data, b + 2)),
  );
}

function pixelDifferenceAgainstColor(
  data: Uint8Array | Uint8ClampedArray,
  color: Uint8Array,
  b: number,
  criterion: SelectCriterion,
): number {
  if (criterion === 'red') {
    return Math.abs(channel(color, 0) - channel(data, b));
  }

  if (criterion === 'green') {
    return Math.abs(channel(color, 1) - channel(data, b + 1));
  }

  if (criterion === 'blue') {
    return Math.abs(channel(color, 2) - channel(data, b + 2));
  }

  if (criterion === 'alpha') {
    return Math.abs(channel(color, 3) - channel(data, b + 3));
  }

  if (criterion === 'hue' || criterion === 'saturation' || criterion === 'value') {
    const hsvA = rgbToHsv(channel(color, 0), channel(color, 1), channel(color, 2));
    const hsvB = rgbToHsv(channel(data, b), channel(data, b + 1), channel(data, b + 2));

    if (criterion === 'hue') {
      if ((hsvA.s <= EPSILON) !== (hsvB.s <= EPSILON)) {
        return 10;
      }

      const m = Math.abs(hsvA.h - hsvB.h);
      return Math.min(m, 1 - m);
    }

    if (criterion === 'saturation') {
      return Math.abs(hsvA.s - hsvB.s);
    }

    return Math.abs(hsvA.v - hsvB.v);
  }

  return Math.max(
    Math.abs(channel(color, 0) - channel(data, b)),
    Math.abs(channel(color, 1) - channel(data, b + 1)),
    Math.abs(channel(color, 2) - channel(data, b + 2)),
  );
}

function channel(data: Uint8Array | Uint8ClampedArray, index: number): number {
  return (data[index] ?? 0) / 255;
}

function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const s = max <= EPSILON ? 0 : delta / max;
  let h = 0;

  if (delta > EPSILON) {
    if (max === r) {
      h = (g - b) / delta + (g < b ? 6 : 0);
    } else if (max === g) {
      h = (b - r) / delta + 2;
    } else {
      h = (r - g) / delta + 4;
    }

    h /= 6;
  }

  return { h, s, v: max };
}
