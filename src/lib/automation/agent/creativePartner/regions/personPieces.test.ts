import { describe, expect, it } from 'vitest';
import { cutPersonPiece, lookAtPerson } from './personPieces';
import { isUndressingWish } from './personRecolorWords';
import { prepareSubjectRecolor, readSubjectRecolor } from './subjectRecolor';

const SIDE = 256;
/** A figure of flat colors: hair, face, a red shirt with a bare arm across it, blue trousers. */
const at = (x: number, y: number): readonly [kind: number, r: number, g: number, b: number] => {
  if (x < 80 || x >= 176 || y < 20 || y >= 240) return [0, 235, 235, 235];
  if (y < 45) return [1, 40, 25, 20];
  if (y < 80) return [3, 205, 150, 125];
  if (y >= 110 && y < 122 && x < 150) return [2, 205, 150, 125];
  return y < 160 ? [4, 190, 30, 40] : [4, 40, 60, 140];
};
const photo = { width: SIDE, height: SIDE, data: new Uint8Array(SIDE * SIDE * 4) };
for (let i = 0; i < SIDE * SIDE; i++) photo.data.set([...at(i % SIDE, Math.floor(i / SIDE)).slice(1), 255], i * 4);
const scores = (dressed: boolean) => async () => {
  const out = new Float32Array(SIDE * SIDE * 6);
  for (let i = 0; i < SIDE * SIDE; i++) { const kind = at(i % SIDE, Math.floor(i / SIDE))[0]; out[i * 6 + (dressed || kind === 4 ? kind : 0)] = 8; }
  return out;
};
const signal = new AbortController().signal;
const covered = (mask: Uint8Array, wanted: (kind: number, y: number) => boolean): number => {
  let n = 0, all = 0;
  for (let i = 0; i < mask.length; i++) if (wanted(at(i % SIDE, Math.floor(i / SIDE))[0], Math.floor(i / SIDE))) { all++; n += mask[i]! > 8 ? 1 : 0; }
  return n / all;
};

describe('recolor on a person', () => {
  it('paints the garment that was clicked and never the skin, the hair or the other garment', async () => {
    const view = await lookAtPerson(photo, { x: 120, y: 95 }, scores(true), signal);
    const { piece, keepOut } = cutPersonPiece(photo, view!, 'pointed');
    const made = prepareSubjectRecolor(readSubjectRecolor('make this green')!, photo, piece!, signal, true, { pieces: [piece!], keepOut })!;
    expect(covered(made.alpha8, (kind, y) => kind === 4 && y < 158)).toBeGreaterThan(0.95);
    // Up to a border pixel or two: the figure has hard stairs for edges.
    expect(covered(made.alpha8, kind => kind === 1 || kind === 2 || kind === 3)).toBeLessThan(0.005);
    expect(covered(made.alpha8, (_, y) => y > 163)).toBeLessThan(0.01);
  });

  it('leaves a thing that only looks like cloth to the ordinary Recolor', async () => {
    expect(await lookAtPerson(photo, { x: 120, y: 95 }, scores(false), signal)).toBeNull();
  });

  it('colors clothes and hair, and reads no wish to undress or to color skin', () => {
    expect(readSubjectRecolor('make her dress green')?.person).toEqual({ wish: 'any', whose: true });
    expect(readSubjectRecolor('make her hair auburn')?.person?.wish).toBe('hair');
    for (const wish of ['remove her shirt', 'undress her', 'make her dress transparent', 'make her skin blue']) expect([wish, isUndressingWish(wish), readSubjectRecolor(wish)]).toEqual([wish, true, null]);
    for (const wish of ['remove the stain on the shirt', 'make the dress nude', 'recolor the bikini to blue', 'remove the film strip', 'make the table legs longer', 'remove her jacket button']) expect([wish, isUndressingWish(wish)]).toEqual([wish, false]);
  });
});
