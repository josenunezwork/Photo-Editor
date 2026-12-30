import { describe, expect, it } from 'vitest';
import { withoutHaze } from './evenRim';

const SIDE = 200, MID = 100;
/** A round white thing of radius 60 on a ground, and a cut of it that fades out over 12 pixels more. */
function scene(groundAt: (x: number, y: number) => number, thingIs: number): { photo: Parameters<typeof withoutHaze>[0]; thing: Parameters<typeof withoutHaze>[1] } {
  const photo = new Uint8ClampedArray(SIDE * SIDE * 4), cut = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const i = (y * SIDE + x) * 4, far = Math.hypot(x - MID, y - MID), value = far <= 60 ? thingIs : groundAt(x, y);
    for (const data of [photo, cut]) { data[i] = value; data[i + 1] = value; data[i + 2] = value; }
    photo[i + 3] = 255; cut[i + 3] = Math.round(255 * Math.min(1, Math.max(0, (72 - far) / 12)));
  }
  return { photo: { width: SIDE, height: SIDE, left: 0, top: 0, data: photo }, thing: { width: SIDE, height: SIDE, left: 0, top: 0, data: cut, name: 'plate' } };
}
const alphaAt = ({ data }: { data: ArrayLike<number> }, x: number): number => data[(MID * SIDE + x) * 4 + 3]!;

describe('withoutHaze', () => {
  it('takes the ground out of the soft rim of a white thing on white paper, and nothing out of the thing', () => {
    const { photo, thing } = scene(() => 255, 236), made = withoutHaze(photo, thing);
    expect(alphaAt(thing, MID + 64)).toBeGreaterThan(150);
    expect(alphaAt(made, MID + 64)).toBeLessThan(8);
    expect(alphaAt(made, MID + 57)).toBe(255);
    expect(made.name).toBe('plate');
  });
  it('leaves a cut from a ground that is not even as it is', () => {
    const { photo, thing } = scene((x, y) => 120 + ((x * 7 + y * 13) % 60), 236);
    expect(withoutHaze(photo, thing)).toBe(thing);
  });
  it('takes nothing that the cut was sure of from a thing that is all of the color of its ground', () => {
    const { photo, thing } = scene(() => 255, 255), made = withoutHaze(photo, thing);
    for (let x = MID - 57; x <= MID + 57; x += 1) expect(alphaAt(made, x)).toBe(255);
  });
});
