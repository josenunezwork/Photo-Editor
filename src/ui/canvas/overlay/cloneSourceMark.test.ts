import { describe, expect, it } from 'vitest';

import { sourceMarkPlacement } from './cloneSourceMark';

const surface = { width: 400, height: 300 };


describe('sourceMarkPlacement', () => {

  it('waits at the nearest edge and points the way once the source is out of view', () => {
    expect(sourceMarkPlacement({ x: 900, y: 150 }, surface)).toEqual({ at: { x: 368, y: 150 }, towards: 0 });
    const above = sourceMarkPlacement({ x: 200, y: -500 }, surface);
    expect(above.at).toEqual({ x: 200, y: 32 });
    expect(above.towards).toBeCloseTo(-Math.PI / 2);
  });
});
