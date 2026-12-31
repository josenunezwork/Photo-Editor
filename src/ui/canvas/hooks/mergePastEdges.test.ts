import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';

import { joinPastEdges } from './mergePastEdges';

describe('joinPastEdges', () => {
  /** A solid photo of 40 by 40 with 20 clear columns to its left, of which something fills the first `rows` rows. */
  function photoAnd(rows: number) {
    const solid = (width: number) => new Uint8Array(width * 40 * 4).fill(255);
    const around = { data: solid(60), height: 40, width: 60 };
    for (let row = rows; row < 40; row += 1) around.data.fill(0, row * 240, row * 240 + 80);
    const room = { document: createDocument({ height: 40, name: 'Room', width: 60 }), x: -20, y: 0 };
    return joinPastEdges({ data: solid(40), height: 40, width: 40 }, around, room);
  }

  it('leaves a photo at its own size when only something small hangs over its edge, so a blur keeps the edge solid', () => {
    expect(photoAnd(10)).toBe(false);
  });

  it('keeps what lies outside when the picture goes on there', () => {
    expect(photoAnd(40)).toBe(true);
  });
});
