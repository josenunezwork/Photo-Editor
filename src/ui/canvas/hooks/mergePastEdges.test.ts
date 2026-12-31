import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';

import { joinPastEdges } from './mergePastEdges';

describe('joinPastEdges', () => {
  /** 40 rows of `alphaAt` from 20 columns left of a photo of 40 by 40 to its right edge. */
  function joined(alphaAt: (column: number, row: number) => number) {
    const draw = (x: number, width: number) => ({ data: Uint8Array.from({ length: width * 40 * 4 },
      (_, at) => (at % 4 === 3 ? alphaAt(((at >> 2) % width) + x, Math.floor((at >> 2) / width)) : 255)), height: 40, width });
    const room = { document: createDocument({ height: 40, name: 'Room', width: 60 }), x: -20, y: 0 };
    return joinPastEdges(draw(0, 40), draw(-20, 60), room);
  }
  /** A photo of this opacity, with something that fills the first `rows` rows beside it at `past`. */
  const photoAnd = (rows: number, past = 255, photo = 255) => joined((column, row) => (column >= 0 ? photo : row < rows ? past : 0));

  it('leaves a photo at its own size when only something small hangs over its edge, so a blur keeps the edge solid', () => {
    expect(photoAnd(10)).toBe(false);
  });

  it('leaves it so also when what hangs over is see-through all along the edge, or the photo itself is', () => {
    expect(photoAnd(40, 26)).toBe(false);
    expect(photoAnd(10, 255, 128)).toBe(false);
  });

  it('keeps what lies outside when the picture goes on there, also as a fade', () => {
    expect(photoAnd(40)).toBe(true);
    expect(joined((column) => 100 + column * 4)).toBe(true);
  });
});
