import { describe, expect, it } from 'vitest';

import { PRELUDE } from './programKit';
import { cutOff } from './wholeness';

const W = 200, H = 150, cover = (is: (x: number, y: number) => boolean): Uint8Array => Uint8Array.from({ length: W * H }, (_, p) => (is(p % W, Math.floor(p / W)) ? 255 : 0));
const size = { width: W, height: H };

it('tells at which side the photo ends in the middle of a thing', () => {
  expect(cutOff(cover((x, y) => x > 60 && x < 140 && y > 40), size)).toEqual(['bottom']);
  // A pouch with a round foot of which only the lowest part is missing.
  expect(cutOff(cover((x, y) => x > 60 && x < 140 && y > 20 && y < 160 - ((x - 100) / 9) ** 2), size)).toEqual(['bottom']);
  // A thin chain that runs out at the top.
  expect(cutOff(cover((x, y) => (Math.abs(x - 100) < 3 && y < 90) || Math.hypot(x - 100, y - 100) < 20), size)).toEqual(['top']);
  expect(cutOff(cover((x, y) => x > 60 && y > 40 && y < 90), size)).toEqual(['right']);
});

it('leaves a whole thing whole, also one that just touches the edge, and a speck there', () => {
  expect(cutOff(cover((x, y) => x > 60 && x < 140 && y > 40 && y < 120), size)).toEqual([]);
  expect(cutOff(cover((x, y) => Math.hypot(x - 100, y - 100) < 50.5), size)).toEqual([]);
  expect(cutOff(cover((x, y) => (x > 60 && x < 140 && y > 40 && y < 120) || (y > 147 && x < 3)), size)).toEqual([]);
});

describe('in a program', () => {
  /** What `done` says to these layers; the pouch is 20x30 and the photo ended at its foot. */
  const say = async (layers: string, more = ''): Promise<string> => {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the kit is a program of ours, run here as the box runs it
    const go = new Function('readText', 'readPicture', 'savePicture', 'saveFile', 'answer', 'cut', 'resize', `return (async () => {${PRELUDE}{ const p = await thing('pouch'), ground = blank__(200, 100, 0, 0); ground.data.fill(255); ${more} done({width: 200, height: 100, layers: [${layers}]}); }})()`) as (...tools: unknown[]) => Promise<void>;
    const box = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) }), nothing = (): void => undefined;
    try { await go(() => Promise.resolve('{"pouch":{"left":5,"top":70,"cut":["bottom"]}}'), () => Promise.resolve(box(20, 30)), nothing, nothing, nothing, (one: object) => ({ ...one }), (_: object, to: { width: number; height: number }) => box(to.width, to.height)); return 'done'; } catch (error) { return (error as Error).message; }
  };

  it('does not let a cut thing stand free, however it was made larger, turned or colored', async () => {
    expect(await say('ground, stand(p, {height: 36, centerX: 100, foot: 80})')).toMatch(/“pouch” is cut off flat at the bottom.*edge of the picture.*drawn first/u);
    expect(await say('ground, arrange([p, p], {left: 0, top: 0, right: 200, bottom: 80})[0]')).toContain('cut off flat');
    expect(await say("ground, {...tilt(p, 3), left: 40, top: 20, name: 'Pouch'}")).toContain('“Pouch” is cut off flat');
  });

  it('lets it lie with that side on the edge of the picture, or where the photo below it ends as well', async () => {
    expect(await say('ground, stand(p, {height: 36, centerX: 100, foot: 100})')).toBe('done');
    expect(await say("ground, {...given, name: 'photo'}, {...p, left: 45, top: 30}", 'const given = blank__(40, 40, 40, 20);')).toBe('done');
    // Below the end of that photo it is open again.
    expect(await say("ground, {...given, name: 'photo'}, {...p, left: 45, top: 36}", 'const given = blank__(40, 40, 40, 20);')).toContain('cut off flat');
  });
});

it('puts a thing where another one stood: the same foot, the middle of what that stood on', async () => {
  // An old lamp whose arm reaches far to the right of its base: base from 10 to 30, foot at 90 + 60.
  const old = { width: 80, height: 60, data: new Uint8ClampedArray(80 * 60 * 4) }, box = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) });
  for (let p = 0; p < 80 * 60; p += 1) { const x = p % 80, y = Math.floor(p / 80); if ((x >= 10 && x < 30) || (y < 8 && x >= 10)) old.data[p * 4 + 3] = 255; }
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the kit is a program of ours, run here as the box runs it
  const go = new Function('readText', 'readPicture', 'cut', 'resize', `return (async () => {${PRELUDE}; return instead;})()`) as (...tools: unknown[]) => Promise<(p: object, name: string, size?: object) => Promise<{ left: number; top: number; width: number; height: number }>>;
  const instead = await go(() => Promise.resolve('{"old lamp":{"left":100,"top":90,"cut":[]}}'), () => Promise.resolve(old), (one: object) => ({ ...one }), (_: object, to: { width: number; height: number }) => box(to.width, to.height));
  for (const [size, high] of [[undefined, 60], [{ height: 40 }, 40]] as const) { const { height, left, top, width } = await instead(box(50, 100), 'old lamp', size); expect([height, top + height, left + width / 2]).toEqual([high, 150, 120]); }
});
