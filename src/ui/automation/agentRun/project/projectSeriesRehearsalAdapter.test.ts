import { describe, expect, it } from 'vitest';
import { projectSeriesRehearsalSampleV1 } from './projectSeriesRehearsalAdapter';

describe('project rehearsal point sampling', () => {
  it('keeps exact straight-alpha bytes when no scale is needed', () => {
    const source = { width: 2, height: 1, data: new Uint8Array([200, 100, 37, 1, 0, 150, 255, 0]) };
    const sampled = projectSeriesRehearsalSampleV1(source);
    expect(sampled).toEqual(source);
    expect(sampled.data).not.toBe(source.data);
  });
  it('bounds the long edge without changing aspect or interpolating colors', () => {
    const data = new Uint8Array(768 * 384 * 4);
    for (let i = 0; i < data.length; i += 4) { data[i] = (i / 4) % 256; data[i + 3] = 255; }
    const sampled = projectSeriesRehearsalSampleV1({ width: 768, height: 384, data });
    expect([sampled.width, sampled.height, sampled.data.length]).toEqual([192, 96, 192 * 96 * 4]);
    expect([...sampled.data.slice(0, 4)]).toEqual([...data.slice((2 * 768 + 2) * 4, (2 * 768 + 2) * 4 + 4)]);
  });
  it('refuses missing or corrupt buffers', () => {
    expect(() => projectSeriesRehearsalSampleV1({ width: 192, height: 192, data: new Uint8Array(0) })).toThrow();
    expect(() => projectSeriesRehearsalSampleV1({ width: 0, height: 1, data: new Uint8Array(0) })).toThrow();
  });
});
