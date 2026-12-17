import { describe, expect, it } from 'vitest';
import { parseGeneralImageImageEditDispatch, parseGeneralImageServiceStreamEvent } from './protocol';

const source = { width: 1200, height: 800 };
const area = { rect: { x: 100, y: 40, width: 300, height: 200 }, sentWidth: 1024, sentHeight: 683, provider: 'gemini', scope: 'area' };
const whole = { rect: { x: 0, y: 0, width: 1200, height: 800 }, sentWidth: 1536, sentHeight: 1024, provider: 'openai', scope: 'whole-photo' };

describe('image edit dispatch fact', () => {
  it('accepts a marked-area crop and a whole-photo frame inside the source', () => {
    expect(parseGeneralImageImageEditDispatch(area, source)).toEqual(area);
    expect(parseGeneralImageImageEditDispatch(whole, source)).toEqual(whole);
    expect(parseGeneralImageServiceStreamEvent({ kind: 'dispatched', ...area }, source)).toEqual({ kind: 'dispatched', dispatch: area });
    expect(Object.isFrozen(parseGeneralImageImageEditDispatch(area, source)!.rect)).toBe(true);
  });

  it.each([
    ['an extra field', { ...area, model: 'x' }],
    ['a missing field', { rect: area.rect, sentWidth: 1024, sentHeight: 683, provider: 'gemini' }],
    ['an extra rect field', { ...area, rect: { ...area.rect, z: 1 } }],
    ['a rect past the right edge', { ...area, rect: { x: 1000, y: 0, width: 201, height: 10 } }],
    ['a rect past the bottom edge', { ...area, rect: { x: 0, y: 700, width: 10, height: 101 } }],
    ['an empty rect', { ...area, rect: { x: 0, y: 0, width: 0, height: 10 } }],
    ['a negative origin', { ...area, rect: { x: -1, y: 0, width: 10, height: 10 } }],
    ['a fractional size', { ...area, sentWidth: 10.5 }],
    ['a zero sent size', { ...area, sentHeight: 0 }],
    ['an oversized sent canvas', { ...area, sentWidth: 9000 }],
    ['an unknown provider', { ...area, provider: 'other' }],
    ['an unknown scope', { ...area, scope: 'crop' }],
    ['a full frame called an area', { ...whole, scope: 'area' }],
    ['a crop called the whole photo', { ...area, scope: 'whole-photo' }],
    ['a non-record', 'dispatched'],
  ])('refuses %s', (_label, value) => {
    expect(parseGeneralImageImageEditDispatch(value, source)).toBeNull();
    expect(parseGeneralImageServiceStreamEvent(typeof value === 'object' ? { kind: 'dispatched', ...value } : value, source)).toBeNull();
  });

  it('leaves the partial, result and error lines as they were', () => {
    expect(parseGeneralImageServiceStreamEvent({ kind: 'result', result: 1 })).toEqual({ kind: 'result', result: 1 });
    expect(parseGeneralImageServiceStreamEvent({ kind: 'error', status: 422, body: null })).toEqual({ kind: 'error', status: 422, body: null });
    expect(parseGeneralImageServiceStreamEvent({ kind: 'dispatch', ...area }, source)).toBeNull();
  });

  it('reads the in-band raster cache id on a result line and refuses a malformed one', () => {
    const digest = 'a'.repeat(64);
    expect(parseGeneralImageServiceStreamEvent({ kind: 'result', result: 1, rasters: [digest] })).toEqual({ kind: 'result', result: 1, rasters: [digest] });
    for (const rasters of [[], ['A'.repeat(64)], ['a'.repeat(63)], [1], digest, Array(5).fill(digest)]) {
      expect(parseGeneralImageServiceStreamEvent({ kind: 'result', result: 1, rasters })).toBeNull();
    }
  });
});
