import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';

import { joinPastEdges, type MergeRoom } from './mergePastEdges';

describe('joinPastEdges', () => {
  /** 40 rows of `alphaAt` from 20 columns left of a photo of 40 by 40 to its right edge. */
  function joined(alphaAt: (column: number, row: number) => number, more: Partial<MergeRoom> = {}) {
    const draw = (x: number, width: number) => ({ data: Uint8Array.from({ length: width * 40 * 4 },
      (_, at) => (at % 4 === 3 ? alphaAt(((at >> 2) % width) + x, Math.floor((at >> 2) / width)) : 255)), height: 40, width });
    const room = { document: createDocument({ height: 40, name: 'Room', width: 60 }), goesOn: false, mayBeKept: true, x: -20, y: 0, ...more };
    const { cutOff, pixels, x } = joinPastEdges(draw(0, 40), draw(-20, 60), room);
    return { cutOff, width: pixels.width, x };
  }
  /** A photo of this opacity, with something that fills the first `rows` rows beside it at `past`. */
  const photoAnd = (rows: number, past = 255, photo = 255) => joined((column, row) => (column >= 0 ? photo : row < rows ? column === -20 ? 0 : past : 0));

  const alone = { cutOff: true, width: 40, x: 0 };

  it('leaves a photo at its own size when only something small hangs over its edge, so a blur keeps the edge solid', () => {
    expect(photoAnd(10)).toEqual(alone);
  });

  it('leaves it so also when what hangs over is see-through all along the edge, or the photo itself is', () => {
    expect(photoAnd(40, 26)).toEqual(alone);
    expect(photoAnd(10, 255, 128)).toEqual(alone);
  });

  it('keeps what lies outside when the picture goes on there, also as a fade', () => {
    expect(photoAnd(40)).toEqual({ cutOff: false, width: 59, x: -19 });
    expect(joined((column) => Math.max(0, 76 + column * 4))).toEqual({ cutOff: false, width: 58, x: -18 });
  });

  it('keeps a picture whose soft edge ends in the outermost pixels too faintly to be seen', () => {
    expect(joined((column) => (column === -20 ? 3 : 255))).toEqual({ cutOff: false, width: 60, x: -20 });
  });

  it('says so when the picture goes on past the room, or may not be kept', () => {
    expect(joined((column) => (column < 40 ? 255 : 0))).toEqual(alone);
    expect(joined((column) => (column > -20 ? 255 : 0), { mayBeKept: false })).toEqual(alone);
  });

  it('says nothing when nothing that can be seen lies outside, unless a layer lies further out than it looked', () => {
    const faint = (column: number) => (column >= 0 ? 255 : 3);
    expect(joined(faint)).toEqual({ ...alone, cutOff: false });
    expect(joined(faint, { goesOn: true, mayBeKept: false })).toEqual(alone);
  });
});
