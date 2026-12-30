import { describe, expect, it } from 'vitest';

import { peopleIn, type Cutout, type Fit } from './people';

const EDGE = 256, HAIR = 1, FACE = 3, CLOTHES = 4;
const SQUARE: Fit = { padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 };
/** A photo of 512 by 256. */
const FLAT: Fit = { padLeft: 0, padTop: 64, resizedWidth: 256, resizedHeight: 128 };

/** A block of one class with the share `much`; the rest of it is background. */
type Block = readonly [kind: number, much: number, left: number, top: number, width: number, height: number];
function scores(...blocks: readonly Block[]): Float32Array {
  const out = new Float32Array(EDGE * EDGE * 6).fill(-30);
  for (let at = 0; at < out.length; at += 6) out[at] = 0;
  for (const [kind, much, left, top, width, height] of blocks) for (let y = top; y < top + height; y += 1) for (let x = left; x < left + width; x += 1) {
    const at = (y * EDGE + x) * 6;
    out.fill(-30, at + 1, at + 6);
    out[at + kind] = Math.log(much / (1 - much));
  }
  return out;
}
function goods(width: number, height: number, left: number, top: number, right: number, bottom: number): Cutout {
  const data = new Uint8Array(width * height);
  for (let y = top; y < bottom; y += 1) data.fill(255, y * width + left, y * width + right);
  return { width, height, data };
}
const box = goods(256, 256, 68, 48, 188, 208);

describe('peopleIn', () => {
  it('does not take a small face printed on a box for a person, which the face alone would be', () => {
    const print = scores([FACE, 0.48, 122, 122, 12, 12], [FACE, 0.7, 127, 127, 2, 2]);
    expect(peopleIn(print, FLAT, () => null)).toEqual({ shown: true, why: 'face' });
    expect(peopleIn(print, FLAT, () => goods(512, 256, 136, 20, 376, 236))).toEqual({ shown: false, why: 'print' });
  });

  it('holds a portrait, and does not even ask for a cut-out', () => {
    const portrait = scores([HAIR, 0.9, 108, 44, 40, 16], [FACE, 0.9, 113, 60, 30, 40], [CLOTHES, 0.9, 98, 100, 60, 60]);
    expect(peopleIn(portrait, SQUARE, () => { throw new Error('asked'); })).toEqual({ shown: true, why: 'face' });
  });

  it('holds a real face without hair or body on a plain ground: the person covers it', () => {
    expect(peopleIn(scores([FACE, 0.9, 118, 110, 20, 25]), SQUARE, () => box)).toEqual({ shown: true, why: 'face' });
  });

  it('holds a person seen from behind, and not a backpack that is taken for clothes in part', () => {
    expect(peopleIn(scores([CLOTHES, 0.9, 60, 40, 130, 210]), SQUARE, () => box)).toEqual({ shown: true, why: 'body' });
    expect(peopleIn(scores([CLOTHES, 0.9, 64, 64, 125, 128]), SQUARE, () => box)).toEqual({ shown: false, why: 'nobody' });
  });

  it('finds nobody on a plain product, leaves the scores as they were, and never calls a broken answer nobody', () => {
    const plain = scores(), was = plain.slice();
    expect(peopleIn(plain, SQUARE, () => box)).toEqual({ shown: false, why: 'nobody' });
    expect(plain).toEqual(was);
    expect(() => peopleIn(new Float32Array(12), SQUARE, () => box)).toThrow();
    expect(() => peopleIn(new Float32Array(EDGE * EDGE * 6).fill(NaN), SQUARE, () => box)).toThrow();
  });
});
