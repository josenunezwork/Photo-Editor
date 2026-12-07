import { describe, expect, it } from 'vitest';

import { deltaE2000, deltaE2000Srgb8, srgbToSpace, SPACES } from './colour';
import type { CompatEntry, ExpectedSample } from './manifest';
import { aggregate, classifyExport, classifyOpen, compareSamples, formatReport, judgeFile, type OpenObservation, type Pixels } from './score';

const W = 8;
const H = 4;

function solid(width: number, height: number, rgba: readonly number[]): Pixels {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set(rgba, i * 4);
  return { width, height, data };
}

/** Left half red, right half translucent green: asymmetric so a 180-degree turn is detectable. */
function chartPixels(): Pixels {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) data.set(x < W / 2 ? [255, 0, 0, 255] : [0, 200, 0, 128], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}

const samples: ExpectedSample[] = [
  { id: 'red', x: 1, y: 1, rgba: [255, 0, 0, 255] },
  { id: 'green', x: 6, y: 2, rgba: [0, 200, 0, 128] },
];

function entry(overrides: Partial<CompatEntry['expected']> = {}, s: readonly ExpectedSample[] = samples): CompatEntry {
  return {
    file: 'x.png',
    category: 'png',
    description: 'test',
    tool: 'test',
    expected: { width: W, height: H, samples: s, maxDeltaE: 1.5, maxAlphaDelta: 3, hasAlpha: true, ...overrides },
  };
}

const opened = (pixels: Pixels, extra: Partial<OpenObservation> = {}): OpenObservation => ({
  ingestable: true, added: true, refWidth: pixels.width, refHeight: pixels.height, pixels, ...extra,
});

describe('CIEDE2000', () => {
  it('matches the Sharma et al. reference pairs', () => {
    // Pairs 1, 7 and 17 of the published CIEDE2000 test data.
    expect(deltaE2000([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 4);
    expect(deltaE2000([50, 0, 0], [50, -1, 2])).toBeCloseTo(2.3669, 4);
    expect(deltaE2000([50, 2.5, 0], [56, -27, -3])).toBeCloseTo(31.903, 3);
  });

  it('is zero for identical colours and large for a missed wide-gamut profile', () => {
    expect(deltaE2000Srgb8([12, 200, 99], [12, 200, 99])).toBe(0);
    const p3Red = srgbToSpace([1, 0, 0], SPACES['display-p3']).map((v) => v * 255) as [number, number, number];
    // A decoder that ignores the P3 tag shows the stored values as sRGB: above every managed-file limit (2-3).
    expect(deltaE2000Srgb8([255, 0, 0], p3Red)).toBeGreaterThan(3);
  });
});

describe('compareSamples', () => {
  it('passes exact pixels and fails a deliberately corrupted expected value', () => {
    expect(compareSamples(samples, chartPixels(), { maxDeltaE: 1.5, maxAlphaDelta: 3, radius: 1, alpha: 'compare' }).pass).toBe(true);
    const corrupted: ExpectedSample[] = [{ ...samples[0]!, rgba: [240, 10, 10, 255] }, samples[1]!];
    const result = compareSamples(corrupted, chartPixels(), { maxDeltaE: 1.5, maxAlphaDelta: 3, radius: 1, alpha: 'compare' });
    expect(result.pass).toBe(false);
    expect(result.worst).toBe('red');
  });

  it('skips translucent samples and alpha when asked (JPEG export)', () => {
    const flattened = solid(W, H, [255, 0, 0, 255]);
    expect(compareSamples(samples, flattened, { maxDeltaE: 1.5, maxAlphaDelta: 3, radius: 1, alpha: 'skip' }).pass).toBe(true);
    expect(compareSamples(samples, flattened, { maxDeltaE: 1.5, maxAlphaDelta: 3, radius: 1, alpha: 'compare' }).pass).toBe(false);
  });

  it('flags a small alpha drift beyond the limit', () => {
    const drift = chartPixels();
    for (let i = 3; i < drift.data.length; i += 4) if (drift.data[i] === 128) drift.data[i] = 140;
    expect(compareSamples(samples, drift, { maxDeltaE: 1.5, maxAlphaDelta: 3, radius: 1, alpha: 'compare' }).pass).toBe(false);
  });
});

describe('classifyOpen', () => {
  it('passes a correct open', () => {
    expect(classifyOpen(entry(), opened(chartPixels()), 1).failure).toBeNull();
  });

  it('classifies each failure in order', () => {
    expect(classifyOpen(entry(), { ingestable: false, added: false }, 1).failure).toBe('skipped-extension');
    expect(classifyOpen(entry(), { ingestable: true, added: false, skipReason: 'bad' }, 1).failure).toBe('decode-error');
    expect(classifyOpen(entry(), opened(chartPixels(), { refWidth: H, refHeight: W }), 1).failure).toBe('wrong-orientation');
    expect(classifyOpen(entry(), opened(chartPixels(), { refWidth: 9 }), 1).failure).toBe('wrong-dimensions');
    expect(classifyOpen(entry(), opened(solid(W, 5, [0, 0, 0, 255]), { refHeight: H }), 1).failure).toBe('wrong-dimensions');
    expect(classifyOpen(entry(), { ingestable: true, added: true, refWidth: W, refHeight: H, openError: 'boom' }, 1)).toEqual({ failure: 'decode-error', detail: 'boom' });
  });

  it('tells alpha-lost, a 180-degree turn and wrong colour apart', () => {
    const opaque = chartPixels();
    for (let i = 3; i < opaque.data.length; i += 4) opaque.data[i] = 255;
    expect(classifyOpen(entry(), opened(opaque), 1).failure).toBe('alpha-lost');

    const turned = chartPixels();
    const src = chartPixels();
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      turned.data.set(src.data.subarray(((H - 1 - y) * W + (W - 1 - x)) * 4, ((H - 1 - y) * W + (W - 1 - x)) * 4 + 4), (y * W + x) * 4);
    }
    expect(classifyOpen(entry(), opened(turned), 1).failure).toBe('wrong-orientation');

    const shifted = chartPixels();
    for (let i = 0; i < shifted.data.length; i += 4) if (shifted.data[i] === 255) shifted.data[i + 2] = 40;
    expect(classifyOpen(entry(), opened(shifted), 1).failure).toBe('wrong-colour');
  });

  it('reports layers-lost only after the pixels pass', () => {
    expect(classifyOpen(entry({ minLayers: 4 }), opened(chartPixels(), { layerCount: 1 }), 1).failure).toBe('layers-lost');
    expect(classifyOpen(entry({ minLayers: 4 }), opened(chartPixels(), { layerCount: 5 }), 1).failure).toBeNull();
  });
});

describe('classifyExport and judgeFile', () => {
  it('scores exports', () => {
    expect(classifyExport(entry(), { format: 'png', error: 'nope' }, 1).failure).toBe('export-error');
    expect(classifyExport(entry(), { format: 'png', pixels: solid(2, 2, [0, 0, 0, 255]) }, 1).failure).toBe('export-mismatch');
    expect(classifyExport(entry(), { format: 'jpeg', pixels: solid(W, H, [255, 0, 0, 255]) }, 1).failure).toBeNull();
    expect(classifyExport(entry(), { format: 'png', pixels: solid(W, H, [255, 0, 0, 255]) }, 1).failure).toBe('export-mismatch');
  });

  it('a file passes only when it opens and every export matches', () => {
    const good = judgeFile(entry(), opened(chartPixels()), [{ format: 'png', pixels: chartPixels() }, { format: 'jpeg', pixels: solid(W, H, [255, 0, 0, 255]) }], 1);
    expect(good).toMatchObject({ opens: true, exports: true, failure: null });
    const bad = judgeFile(entry(), opened(chartPixels()), [{ format: 'png', pixels: chartPixels() }, { format: 'jpeg', error: 'x' }], 1);
    expect(bad).toMatchObject({ opens: true, exports: false, failure: 'export-error' });
  });

  it('aggregates and ranks failure classes by count', () => {
    const files = [
      { file: 'a.tif', category: 'tiff', opens: false, exports: false, failure: 'skipped-extension' as const, detail: '' },
      { file: 'b.tif', category: 'tiff', opens: false, exports: false, failure: 'skipped-extension' as const, detail: '' },
      { file: 'c.png', category: 'png', opens: true, exports: false, failure: 'export-mismatch' as const, detail: '' },
      { file: 'd.png', category: 'png', opens: true, exports: true, failure: null, detail: '' },
    ];
    const score = aggregate(files);
    expect(score).toMatchObject({ total: 4, passed: 1, opened: 2 });
    expect(score.failures.map((f) => [f.failure, f.count])).toEqual([['skipped-extension', 2], ['export-mismatch', 1]]);
    expect(score.byCategory.png).toEqual({ total: 2, passed: 1, opened: 2 });
    expect(formatReport('t', files, score)).toContain('SCORE 1/4 (25.0%)');
  });
});
