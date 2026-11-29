import { describe, expect, it } from 'vitest';
import { measureGroundingColour } from './groundingConfirmation';

describe('mark colour evidence', () => {
  it('confirms ink covering only a quarter of a neutral detector mask', () => {
    const bounds = { x: 0, y: 0, width: 8, height: 8 };
    const data = new Uint8Array(8 * 8 * 4);
    for (let i = 0; i < 64; i++) data.set(i < 16 ? [220, 25, 25, 255] : [150, 150, 150, 255], i * 4);
    const source = { width: 8, height: 8, data };
    const alpha = new Uint8Array(8 * 8).fill(255);
    expect(measureGroundingColour(source, alpha, bounds, 'red', undefined, [150, 150, 150])).toBe('unknown');
    expect(measureGroundingColour(source, alpha, bounds, 'red', undefined, [150, 150, 150], true)).toBe('matches');
  });

  it('contradicts the requested colour when the sampled mark is vividly opposed', () => {
    const bounds = { x: 0, y: 0, width: 8, height: 8 };
    const data = new Uint8Array(8 * 8 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([20, 65, 220, 255], i);
    const source = { width: 8, height: 8, data };
    const alpha = new Uint8Array(8 * 8).fill(255);
    expect(measureGroundingColour(source, alpha, bounds, 'red', undefined, [20, 65, 220], true)).toBe('contradicts');
  });
});
