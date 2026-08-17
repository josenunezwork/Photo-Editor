import { describe, expect, it } from 'vitest';
import { patchSelection } from './patch';

describe('patchSelection', () => {
  it('changes only the explicit selected target and preserves alpha', () => {
    const data = new Uint8Array(9 * 7 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([40, 80, 120, 173], i);
    // A distinct source texture to the right of the selected target.
    data.set([190, 50, 30, 173], (3 * 9 + 6) * 4);
    const selection = new Uint8Array(9 * 7);
    selection[3 * 9 + 2] = 1;
    const result = patchSelection({ width: 9, height: 7, data }, { width: 9, height: 7, data: selection }, { x: 4, y: 0 });
    expect(result).not.toBeNull();
    expect(result!.output[(3 * 9 + 2) * 4 + 3]).toBe(173);
    expect(result!.output[(3 * 9 + 1) * 4]).toBe(data[(3 * 9 + 1) * 4]);
  });

  it('refuses a source drag that leaves the layer bounds', () => {
    const data = new Uint8Array(6 * 6 * 4).fill(255);
    const selection = new Uint8Array(36);
    selection[3 * 6 + 3] = 1;
    expect(patchSelection({ width: 6, height: 6, data }, { width: 6, height: 6, data: selection }, { x: 4, y: 0 })).toBeNull();
  });
});
