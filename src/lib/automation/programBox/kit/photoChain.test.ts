import { expect, it } from 'vitest';
import { changeTo, find } from './frontDoors';
import { photoChains, type ChainTools } from './photoChain';
import { change, fill, type Picture } from './pictures';

const scene = change(fill(240, 240, '#c8b8a6'), (r, g, b, a, x, y) => (x >= 80 && x < 160 && y >= 50 && y < 200 ? [246, 240, 228, 255] : [r, g, b, a]));

it('one line is a whole program: it runs, is saved once, and says what was done', async () => {
  const saved: [string, Picture][] = [], said: string[] = [];
  const tools = { files: ['candle.jpg', 'other.jpg'], readPicture: () => Promise.resolve(scene), savePicture: (picture: Picture, name: string) => { saved.push([name, picture]); }, answer: ({ say }: { say: string }) => { said.push(say); }, seen: (_: Picture, place: unknown) => place, find, changeTo } as unknown as ChainTools;
  const { end, names: { photo } } = photoChains(tools);
  photo.find('the candle', [70, 38, 172, 212]).color('#7c1f2b');
  await end();
  expect(saved.map(([name]) => name)).toEqual(['candle-new.jpg']);
  const { data } = saved[0]![1];
  expect([...data.slice(0, 3)]).toEqual([200, 184, 166]);
  expect(data[(120 * 240 + 120) * 4]! - data[(120 * 240 + 120) * 4 + 1]!).toBeGreaterThan(60);
  expect(said).toEqual(['The color is #7c1f2b now.']);
});
