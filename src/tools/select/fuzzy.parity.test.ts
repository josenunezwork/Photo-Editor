import { describe, expect, it } from 'vitest';

import { boundsFromMask, type SelectionBounds } from '@/model/Selection';
import type { SelectCriterion } from '@/model/ToolValueTypes';
import {
  fuzzySelect,
  selectByColor,
  type FuzzySelectOptions,
  type PixelBuffer,
  type SelectByColorReference,
} from './fuzzy';

const EPSILON = 1e-6;

function refChannel(data: Uint8Array | Uint8ClampedArray, index: number): number {
  return (data[index] ?? 0) / 255;
}

function refRgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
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

function refPixelDifference(
  referenceData: Uint8Array | Uint8ClampedArray,
  a: number,
  data: Uint8Array | Uint8ClampedArray,
  b: number,
  criterion: SelectCriterion,
): number {
  if (criterion === 'red') {
    return Math.abs(refChannel(referenceData, a) - refChannel(data, b));
  }

  if (criterion === 'green') {
    return Math.abs(refChannel(referenceData, a + 1) - refChannel(data, b + 1));
  }

  if (criterion === 'blue') {
    return Math.abs(refChannel(referenceData, a + 2) - refChannel(data, b + 2));
  }

  if (criterion === 'alpha') {
    return Math.abs(refChannel(referenceData, a + 3) - refChannel(data, b + 3));
  }

  if (criterion === 'hue' || criterion === 'saturation' || criterion === 'value') {
    const hsvA = refRgbToHsv(
      refChannel(referenceData, a),
      refChannel(referenceData, a + 1),
      refChannel(referenceData, a + 2),
    );
    const hsvB = refRgbToHsv(
      refChannel(data, b),
      refChannel(data, b + 1),
      refChannel(data, b + 2),
    );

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
    Math.abs(refChannel(referenceData, a) - refChannel(data, b)),
    Math.abs(refChannel(referenceData, a + 1) - refChannel(data, b + 1)),
    Math.abs(refChannel(referenceData, a + 2) - refChannel(data, b + 2)),
  );
}

function refSelectValue(diff: number, threshold: number, antialias: boolean): number {
  if (antialias && threshold > 0) {
    const aa = 1.5 - diff / threshold;

    if (aa <= 0) {
      return 0;
    }

    return aa < 0.5 ? aa * 2 : 1;
  }

  return diff > threshold ? 0 : 1;
}

function refEvaluatePixel(
  referenceData: Uint8Array | Uint8ClampedArray,
  a: number,
  data: Uint8Array | Uint8ClampedArray,
  b: number,
  criterion: SelectCriterion,
  threshold: number,
  antialias: boolean,
): number {
  const refAlpha = referenceData[a + 3] ?? 0;
  if (criterion === 'alpha' || refAlpha === 0) {
    return refSelectValue(
      Math.abs(refChannel(referenceData, a + 3) - refChannel(data, b + 3)),
      threshold,
      antialias,
    );
  }
  if ((data[b + 3] ?? 0) === 0) {
    return 0;
  }
  return refSelectValue(
    refPixelDifference(referenceData, a, data, b, criterion),
    threshold,
    antialias,
  );
}

function referenceFuzzySelect(
  source: PixelBuffer,
  sx: number,
  sy: number,
  options: FuzzySelectOptions,
): { data: Float32Array; bounds: SelectionBounds | null } {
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

    const seedValue = refEvaluatePixel(
      source.data,
      seedBase,
      source.data,
      point * 4,
      options.criterion,
      threshold,
      options.antialias,
    );

    if (seedValue <= 0) {
      seen[point] = 1;
      continue;
    }

    const py = Math.floor(point / width);
    const px = point - py * width;
    let xl = px;

    while (xl >= 0) {
      const index = py * width + xl;
      if (seen[index]) break;
      const value = refEvaluatePixel(
        source.data,
        seedBase,
        source.data,
        index * 4,
        options.criterion,
        threshold,
        options.antialias,
      );
      if (value <= 0) break;
      mask[index] = value;
      seen[index] = 1;
      xl -= 1;
    }
    xl += 1;

    let xr = px + 1;
    while (xr < width) {
      const index = py * width + xr;
      if (seen[index]) break;
      const value = refEvaluatePixel(
        source.data,
        seedBase,
        source.data,
        index * 4,
        options.criterion,
        threshold,
        options.antialias,
      );
      if (value <= 0) break;
      mask[index] = value;
      seen[index] = 1;
      xr += 1;
    }
    xr -= 1;

    const start = options.diagonal ? Math.max(0, xl - 1) : xl;
    const end = options.diagonal ? Math.min(width - 1, xr + 1) : xr;

    for (const nextY of [py - 1, py + 1]) {
      if (nextY < 0 || nextY >= height) continue;
      for (let nx = start; nx <= end; nx += 1) {
        const nextIndex = nextY * width + nx;
        if (!seen[nextIndex]) {
          queue.push(nextIndex);
        }
      }
    }
  }

  return { data: mask, bounds: boundsFromMask(width, height, mask) };
}

function referenceSelectByColor(
  source: PixelBuffer,
  reference: SelectByColorReference,
  options: Omit<FuzzySelectOptions, 'diagonal'>,
): { data: Float32Array; bounds: SelectionBounds | null } {
  const threshold = Math.min(1, Math.max(0, options.threshold / 255)) + 0.0001;
  const mask = new Float32Array(source.width * source.height);
  const byte = (value: number) => Math.min(255, Math.max(0, Math.round(Number.isFinite(value) ? value : 0)));
  const explicit = typeof reference === 'number'
    ? null
    : Uint8Array.of(byte(reference.r), byte(reference.g), byte(reference.b), byte(reference.a ?? 255));
  const referenceData = explicit ?? source.data;
  const referenceBase = explicit
    ? 0
    : Math.min(source.width * source.height - 1, Math.max(0, reference as number)) * 4;

  for (let index = 0; index < mask.length; index += 1) {
    mask[index] = refEvaluatePixel(
      referenceData,
      referenceBase,
      source.data,
      index * 4,
      options.criterion,
      threshold,
      options.antialias,
    );
  }

  return { data: mask, bounds: boundsFromMask(source.width, source.height, mask) };
}

function expectMasksBitIdentical(actual: Float32Array, expected: Float32Array): void {
  expect(actual.length).toBe(expected.length);
  const actualBits = new Uint32Array(actual.buffer, actual.byteOffset, actual.length);
  const expectedBits = new Uint32Array(expected.buffer, expected.byteOffset, expected.length);

  for (let i = 0; i < actualBits.length; i += 1) {
    if (actualBits[i] !== expectedBits[i]) {
      throw new Error(
        `Mask mismatch at pixel ${i}: actual=${actual[i]} (0x${actualBits[i]?.toString(16)}) vs expected=${expected[i]} (0x${expectedBits[i]?.toString(16)})`,
      );
    }
  }
}

function buildSyntheticFixtures(): Array<{ name: string; buffer: PixelBuffer; seeds: Array<[number, number]> }> {
  // 1. Multi-channel smooth gradient + hue wheel + alpha ramp + achromatic patches
  const gradW = 64;
  const gradH = 48;
  const gradData = new Uint8Array(gradW * gradH * 4);
  for (let y = 0; y < gradH; y += 1) {
    for (let x = 0; x < gradW; x += 1) {
      const idx = (y * gradW + x) * 4;
      if (y < 8 && x < 8) {
        // Pure achromatic gray ramp for hue/saturation zero-chroma edge cases
        const gray = x * 32;
        gradData[idx] = gray;
        gradData[idx + 1] = gray;
        gradData[idx + 2] = gray;
        gradData[idx + 3] = 255;
      } else {
        gradData[idx] = Math.round((x / (gradW - 1)) * 255);
        gradData[idx + 1] = Math.round((y / (gradH - 1)) * 255);
        gradData[idx + 2] = Math.round(((gradW - 1 - x + y) / (gradW + gradH - 2)) * 255);
        gradData[idx + 3] = ((x * 7 + y * 13) & 255);
      }
    }
  }

  // 2. Deterministic pseudo-random textured noise + islands + barriers
  const noiseW = 53;
  const noiseH = 41;
  const noiseData = new Uint8Array(noiseW * noiseH * 4);
  let rng = 0x12345678;
  const nextByte = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return (rng >>> 24) & 0xff;
  };
  for (let i = 0; i < noiseData.length; i += 4) {
    noiseData[i] = nextByte();
    noiseData[i + 1] = nextByte();
    noiseData[i + 2] = nextByte();
    noiseData[i + 3] = nextByte();
  }
  // Carve winding spiral / serpentine channels to stress span-stack re-entry
  for (let y = 2; y < noiseH - 2; y += 2) {
    for (let x = 2; x < noiseW - 2; x += 1) {
      const idx = (y * noiseW + x) * 4;
      noiseData[idx] = 120 + (x % 5);
      noiseData[idx + 1] = 180 - (y % 7);
      noiseData[idx + 2] = 210;
      noiseData[idx + 3] = 240;
    }
    const bridgeX = (y % 4 === 2) ? noiseW - 3 : 2;
    if (y + 1 < noiseH - 2) {
      const idx = ((y + 1) * noiseW + bridgeX) * 4;
      noiseData[idx] = 122;
      noiseData[idx + 1] = 178;
      noiseData[idx + 2] = 210;
      noiseData[idx + 3] = 240;
    }
  }

  // 3. Hue wraparound fixture (reds just above 0 deg and purples/reds near 360 deg)
  const hueW = 32;
  const hueH = 24;
  const hueData = new Uint8Array(hueW * hueH * 4);
  for (let y = 0; y < hueH; y += 1) {
    for (let x = 0; x < hueW; x += 1) {
      const idx = (y * hueW + x) * 4;
      hueData[idx] = 250 - (x % 12);
      hueData[idx + 1] = y % 2 === 0 ? x * 3 : 0;
      hueData[idx + 2] = y % 2 === 1 ? x * 3 : 0;
      hueData[idx + 3] = (x + y) % 5 === 0 ? 0 : 255;
    }
  }

  return [
    {
      name: 'gradient+gray+alpha',
      buffer: { width: gradW, height: gradH, data: gradData },
      seeds: [[0, 0], [4, 4], [32, 24], [63, 47]],
    },
    {
      name: 'serpentine+noise',
      buffer: { width: noiseW, height: noiseH, data: noiseData },
      seeds: [[2, 2], [26, 20], [10, 11], [50, 38]],
    },
    {
      name: 'hue-wraparound',
      buffer: { width: hueW, height: hueH, data: hueData },
      seeds: [[0, 0], [5, 4], [5, 5], [20, 12]],
    },
  ];
}

const CRITERIA: readonly SelectCriterion[] = [
  'composite',
  'red',
  'green',
  'blue',
  'alpha',
  'hue',
  'saturation',
  'value',
];

const THRESHOLDS = [0, 1, 7, 15, 32, 64, 128, 255] as const;

describe('fuzzySelect & selectByColor bit-exact parity with reference algorithm', () => {
  const fixtures = buildSyntheticFixtures();

  for (const fixture of fixtures) {
    it(`matches reference fuzzySelect bit-for-bit on ${fixture.name} across all criteria, tolerances, antialias, and diagonal modes`, () => {
      for (const criterion of CRITERIA) {
        for (const threshold of THRESHOLDS) {
          for (const antialias of [false, true]) {
            for (const diagonal of [false, true]) {
              const [sx, sy] = fixture.seeds[(threshold + (antialias ? 1 : 0) + (diagonal ? 2 : 0)) % fixture.seeds.length]!;
              const options: FuzzySelectOptions = { threshold, criterion, antialias, diagonal };
              const actual = fuzzySelect(fixture.buffer, sx, sy, options);
              const expected = referenceFuzzySelect(fixture.buffer, sx, sy, options);

              expect(actual.bounds).toEqual(expected.bounds);
              expectMasksBitIdentical(actual.data, expected.data);
            }
          }
        }
      }
    });

    it(`matches reference selectByColor bit-for-bit on ${fixture.name} across all criteria, tolerances, and reference forms`, () => {
      for (const criterion of CRITERIA) {
        for (const threshold of THRESHOLDS) {
          for (const antialias of [false, true]) {
            const [sx, sy] = fixture.seeds[(threshold + (antialias ? 1 : 0)) % fixture.seeds.length]!;
            const seedIndex = sy * fixture.buffer.width + sx;
            const options = { threshold, criterion, antialias };

            const actualByIndex = selectByColor(fixture.buffer, seedIndex, options);
            const expectedByIndex = referenceSelectByColor(fixture.buffer, seedIndex, options);
            expect(actualByIndex.bounds).toEqual(expectedByIndex.bounds);
            expectMasksBitIdentical(actualByIndex.data, expectedByIndex.data);

            const explicitColor = { r: 123, g: 175, b: 208, a: 192 };
            const actualByColor = selectByColor(fixture.buffer, explicitColor, options);
            const expectedByColor = referenceSelectByColor(fixture.buffer, explicitColor, options);
            expect(actualByColor.bounds).toEqual(expectedByColor.bounds);
            expectMasksBitIdentical(actualByColor.data, expectedByColor.data);
          }
        }
      }
    });
  }
});
