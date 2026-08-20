import { describe, expect, it, vi } from 'vitest';

import { AGENT_IMAGE_INSPECTION_MAX_SAMPLES, AGENT_IMAGE_INSPECTION_V1, captureAgentImageInspectionV1, inspectAgentImageV1, parseAgentImageInspectionRequestV1 } from './agentImageInspection';

function pixels(width: number, height: number, rgba: readonly number[]): { data: Uint8Array; height: number; width: number } {
  return { data: new Uint8Array(rgba), height, width };
}

const allMetrics = [
  'luminance-percentiles', 'channel-means', 'clipping', 'contrast',
  'noise', 'edge-sharpness', 'alpha-coverage',
] as const;

describe('inspectAgentImageV1', () => {
  it('parses only an exact detached provider DTO', () => {
    const input = { scope: 'document', metrics: ['noise', 'contrast'] };
    const parsed = parseAgentImageInspectionRequestV1(input);
    expect(parsed).toEqual(input);
    expect(parsed).not.toBe(input);
    expect(parsed?.metrics).not.toBe(input.metrics);
    expect(Object.getPrototypeOf(parsed)).toBeNull();
    expect(Object.getPrototypeOf(parsed?.metrics)).toBeNull();
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed?.metrics)).toBe(true);
    input.metrics[0] = 'clipping';
    expect(parsed?.metrics).toEqual(['noise', 'contrast']);
  });

  it('accepts the dense null-prototype metric arrays returned by the hardened companion wire', () => {
    const metrics = ['contrast'];
    Object.setPrototypeOf(metrics, null);

    const parsed = parseAgentImageInspectionRequestV1({ scope: 'document', metrics });

    expect(parsed).toEqual({ scope: 'document', metrics: ['contrast'] });
    expect(Object.getPrototypeOf(parsed?.metrics)).toBeNull();
  });

  it('preserves the reviewed metric sequence when ambient array helpers and index setters are poisoned', () => {
    const originals = new Map<PropertyKey, PropertyDescriptor | undefined>();
    const poison = (key: PropertyKey, value: unknown) => {
      originals.set(key, Object.getOwnPropertyDescriptor(Array.prototype, key));
      Object.defineProperty(Array.prototype, key, { configurable: true, value, writable: true });
    };
    const restore = () => {
      for (const [key, descriptor] of originals) {
        if (descriptor) Object.defineProperty(Array.prototype, key, descriptor);
        else Reflect.deleteProperty(Array.prototype, key);
      }
    };
    const indexedSetter = vi.fn();

    try {
      poison('slice', () => { throw new Error('must not call slice'); });
      poison('some', () => { throw new Error('must not call some'); });
      poison('includes', () => { throw new Error('must not call includes'); });
      poison('push', () => { throw new Error('must not call push'); });
      originals.set('0', Object.getOwnPropertyDescriptor(Array.prototype, '0'));
      Object.defineProperty(Array.prototype, '0', { configurable: true, set: indexedSetter });

      const parsed = parseAgentImageInspectionRequestV1({
        scope: 'document',
        metrics: ['noise', 'contrast', 'clipping'],
      });
      restore();
      expect(parsed).toEqual({ scope: 'document', metrics: ['noise', 'contrast', 'clipping'] });
      expect(indexedSetter).not.toHaveBeenCalled();
      expect(Object.getPrototypeOf(parsed?.metrics)).toBeNull();
    } finally {
      restore();
    }
  });

  // A deliberate hole. This is the case that exercises the parser's density check (own keys must
  // equal length + 1); a dense `[..., undefined, ...]` would be rejected one check later instead,
  // leaving the density branch uncovered. Built by index assignment rather than as a sparse
  // literal — own keys 0/2/length, identical in shape to `['noise', , 'contrast']` — so that
  // `no-sparse-arrays` stays enforced everywhere else.
  const sparseMetrics: string[] = new Array<string>(3);
  sparseMetrics[0] = 'noise';
  sparseMetrics[2] = 'contrast';

  it.each([
    { scope: 'document', metrics: ['noise'], extra: 1 },
    Object.assign(Object.create({}), { scope: 'document', metrics: ['noise'] }),
    Object.assign(Object.create(null), { scope: 'document', metrics: ['noise'], [Symbol('extra')]: true }),
    { scope: 'document', metrics: sparseMetrics },
    Object.assign(['noise'], { extra: true }),
  ])('rejects extra keys, non-plain prototypes, symbols, and sparse metric lists', (input) => {
    expect(parseAgentImageInspectionRequestV1(input)).toBeNull();
  });

  it('reports deterministic, fixed-basis-point local statistics with no pixel or identity data', async () => {
    const source = pixels(2, 2, [
      0, 0, 0, 0,
      255, 255, 255, 255,
      255, 0, 0, 128,
      0, 255, 0, 255,
    ]);
    const request = { scope: 'document', metrics: allMetrics };
    const first = await inspectAgentImageV1(request, source);
    const second = await inspectAgentImageV1(request, source);

    expect(first).toEqual(second);
    expect(first).toMatchObject({ version: AGENT_IMAGE_INSPECTION_V1, scope: 'document', sampleCount: 3, digest: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(first?.metrics).toMatchObject({
      'luminance-percentiles': { p01: 2126, p50: 7152, p99: 10000 },
      'channel-means': { red: 6003, green: 7994, blue: 3997 },
      clipping: { shadows: 0, highlights: 3997 },
      'alpha-coverage': { meanOpacity: 6255, nonTransparent: 7500 },
    });
    const json = JSON.stringify(first);
    expect(json).not.toContain('data');
    expect(json).not.toContain('width');
    expect(json).not.toContain('height');
    expect(json).not.toContain('secret');
    expect(json).not.toContain('path');
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first?.metrics)).toBe(true);
  });

  it('computes luminance percentiles as linear-light Rec. 709 relative luminance', async () => {
    const result = await inspectAgentImageV1(
      { scope: 'document', metrics: ['luminance-percentiles', 'contrast'] },
      pixels(5, 1, [
        0, 0, 0, 255,
        128, 128, 128, 255,
        255, 0, 0, 255,
        0, 255, 0, 255,
        255, 255, 255, 255,
      ]),
    );

    // #808080 is roughly 21.59% relative luminance after the exact sRGB
    // EOTF, rather than the ~50.20% result from encoded-byte arithmetic.
    expect(result?.metrics).toEqual({
      contrast: { p01ToP99: 10000 },
      'luminance-percentiles': { p01: 0, p50: 2159, p99: 10000 },
    });
  });

  it('uses the Rec. 709 coefficients for fully saturated colored samples', async () => {
    const result = await inspectAgentImageV1(
      { scope: 'document', metrics: ['luminance-percentiles'] },
      pixels(3, 1, [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]),
    );

    expect(result?.metrics).toEqual({
      'luminance-percentiles': { p01: 722, p50: 2126, p99: 7152 },
    });
  });

  it('keeps clipping thresholds in encoded display space while percentiles are linear-light', async () => {
    const result = await inspectAgentImageV1(
      { scope: 'document', metrics: ['clipping'] },
      pixels(4, 1, [
        2, 2, 2, 255, // #020202: encoded 2/255 boundary, shadow-clipped.
        16, 16, 16, 255, // #101010: dark in linear light, but not clipped.
        252, 252, 252, 255, // #fcfcfc: not highlight-clipped.
        253, 253, 253, 255, // #fdfdfd: encoded 253/255 boundary, highlight-clipped.
      ]),
    );

    expect(result?.metrics).toEqual({ clipping: { highlights: 2500, shadows: 2500 } });
  });

  it('uses a deterministic bounded stride even for large input buffers', async () => {
    const pixelCount = AGENT_IMAGE_INSPECTION_MAX_SAMPLES * 3 + 9;
    const result = await inspectAgentImageV1(
      { scope: 'active-layer', metrics: ['channel-means', 'alpha-coverage'] },
      { width: pixelCount, height: 1, data: new Uint8Array(pixelCount * 4).fill(255) },
    );
    expect(result?.sampleCount).toBeLessThanOrEqual(AGENT_IMAGE_INSPECTION_MAX_SAMPLES);
    expect(result?.sampleCount).toBe(Math.ceil(pixelCount / 4));
    expect(result?.metrics).toEqual({ 'alpha-coverage': { meanOpacity: 10000, nonTransparent: 10000 }, 'channel-means': { blue: 10000, green: 10000, red: 10000 } });
  });

  it('uses immediate neighbors for bounded-stride edge and noise metrics without checkerboard aliasing', async () => {
    const width = 512;
    const height = 512;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        const value = (x + y) % 2 === 0 ? 0 : 255;
        data[offset] = value;
        data[offset + 1] = value;
        data[offset + 2] = value;
        data[offset + 3] = 255;
      }
    }
    const result = await inspectAgentImageV1(
      { scope: 'document', metrics: ['edge-sharpness', 'noise'] },
      { width, height, data },
    );

    // 512² samples at stride four. Every sampled centre is black; comparing
    // four pixels away would see only black and falsely report no texture.
    expect(result?.sampleCount).toBe(AGENT_IMAGE_INSPECTION_MAX_SAMPLES);
    expect(result?.metrics).toEqual({
      'edge-sharpness': { adjacentRgbDelta: 10000 },
      noise: { localResidual: 10000 },
    });
  });

  it('cannot aggregate RGB, clipping, edges, or noise from sparse unselected pixels', async () => {
    // Selection capture zeroes alpha for the black/red outliers. The remaining
    // two pixels are half- and fully-covered green, so every colour statistic
    // must describe green only while alpha coverage still reports the feather.
    const result = await inspectAgentImageV1(
      { scope: 'selection', metrics: allMetrics },
      pixels(4, 1, [255, 0, 0, 0, 0, 255, 0, 128, 0, 255, 0, 255, 0, 0, 255, 0]),
    );
    expect(result?.sampleCount).toBe(2);
    expect(result?.metrics).toMatchObject({
      'luminance-percentiles': { p01: 7152, p50: 7152, p99: 7152 },
      'channel-means': { red: 0, green: 10000, blue: 0 },
      clipping: { shadows: 0, highlights: 0 },
      'alpha-coverage': { meanOpacity: 3755, nonTransparent: 5000 },
    });
    expect((result?.metrics['edge-sharpness'] as { adjacentRgbDelta: number }).adjacentRgbDelta).toBe(0);
  });

  it.each([
    [{ scope: 'selection', metrics: [] }, pixels(1, 1, [0, 0, 0, 0])],
    [{ scope: 'selection', metrics: ['not-a-metric'] }, pixels(1, 1, [0, 0, 0, 0])],
    [{ scope: 'selection', metrics: ['noise', 'noise'] }, pixels(1, 1, [0, 0, 0, 0])],
    [{ scope: 'unknown', metrics: ['noise'] }, pixels(1, 1, [0, 0, 0, 0])],
    [{ scope: 'selection', metrics: ['noise'] }, { width: 1, height: 1, data: new Uint8Array(3) }],
    [{ scope: 'selection', metrics: ['noise'] }, null],
  ])('fails closed for malformed request or unavailable scoped readback', async (request, source) => {
    await expect(inspectAgentImageV1(request, source)).resolves.toBeNull();
  });

  it('does not invoke hostile inherited getters or accept accessor-backed inputs', async () => {
    const inherited = Object.create({ scope: 'document', metrics: ['noise'] });
    const getter = Object.create(null);
    Object.defineProperty(getter, 'scope', { enumerable: true, get: () => { throw new Error('must not read getter'); } });
    Object.defineProperty(getter, 'metrics', { enumerable: true, value: ['noise'] });
    const digest = vi.spyOn(crypto.subtle, 'digest');

    await expect(inspectAgentImageV1(inherited, pixels(1, 1, [0, 0, 0, 0]))).resolves.toBeNull();
    await expect(inspectAgentImageV1(getter, pixels(1, 1, [0, 0, 0, 0]))).resolves.toBeNull();
    expect(digest).not.toHaveBeenCalled();
  });

  it('fails closed for Proxy reflection traps without starting a capture readback', async () => {
    const trapped = new Proxy({}, { ownKeys: () => { throw new Error('trap'); } });
    const readPixels = vi.fn(() => pixels(1, 1, [0, 0, 0, 255]));
    await expect(inspectAgentImageV1(trapped, pixels(1, 1, [0, 0, 0, 255]))).resolves.toBeNull();
    await expect(captureAgentImageInspectionV1(trapped, { isCurrent: () => true, readPixels })).resolves.toBeNull();
    expect(parseAgentImageInspectionRequestV1(trapped)).toBeNull();
    expect(readPixels).not.toHaveBeenCalled();
  });

  it('measures vertical as well as horizontal adjacent edges', async () => {
    const result = await inspectAgentImageV1(
      { scope: 'document', metrics: ['edge-sharpness'] },
      pixels(1, 2, [0, 0, 0, 255, 255, 255, 255, 255]),
    );
    expect(result?.metrics).toEqual({ 'edge-sharpness': { adjacentRgbDelta: 10000 } });
  });

  it('rejects accessor-backed metrics and malformed requests before capture readback', async () => {
    const accessorMetrics = ['noise'];
    Object.defineProperty(accessorMetrics, '0', { configurable: true, enumerable: true, get: () => { throw new Error('must not read metric getter'); } });
    const readPixels = vi.fn(() => pixels(1, 1, [0, 0, 0, 255]));
    await expect(captureAgentImageInspectionV1(
      { scope: 'document', metrics: accessorMetrics },
      { isCurrent: () => true, readPixels },
    )).resolves.toBeNull();
    expect(readPixels).not.toHaveBeenCalled();
  });

  it('derives digest only from safe numeric output, not different raw pixel layouts with equal sampled stats', async () => {
    const request = { scope: 'document', metrics: ['channel-means', 'alpha-coverage'] as const };
    const left = await inspectAgentImageV1(request, pixels(2, 1, [0, 255, 0, 255, 255, 0, 255, 255]));
    const right = await inspectAgentImageV1(request, pixels(2, 1, [255, 0, 255, 255, 0, 255, 0, 255]));
    expect(left?.metrics).toEqual(right?.metrics);
    expect(left?.digest).toBe(right?.digest);
  });

  it('reads once and fails closed for unavailable selection readback', async () => {
    const readPixels = vi.fn(() => { throw new Error('Make a selection before exporting the selection.'); });
    const result = await captureAgentImageInspectionV1(
      { scope: 'selection', metrics: ['alpha-coverage'] },
      { isCurrent: () => true, readPixels },
    );
    expect(result).toBeNull();
    expect(readPixels).toHaveBeenCalledOnce();
  });

  it('does exactly one readback and rejects an ABA/revision fence change after async digest work', async () => {
    let revision = 7;
    let reads = 0;
    const original = crypto.subtle.digest.bind(crypto.subtle);
    const digest = vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (...args) => {
      revision = 8;
      return original(...args);
    });
    try {
      const result = await captureAgentImageInspectionV1(
        { scope: 'document', metrics: ['noise'] },
        {
          isCurrent: () => revision === 7,
          readPixels: () => { reads += 1; return pixels(1, 1, [0, 0, 0, 255]); },
        },
      );
      expect(result).toBeNull();
      expect(reads).toBe(1);
    } finally {
      digest.mockRestore();
    }
  });
});
