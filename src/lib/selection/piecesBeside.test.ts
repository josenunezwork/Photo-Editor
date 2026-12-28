import { expect, it } from 'vitest';
import { piecesBeside } from './piecesBeside';

const W = 200, H = 160, box = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
type Where = ReturnType<typeof box>;
const cup = box(70, 40, 130, 90), saucer = box(55, 90, 145, 105);
const cells = (is: Where, value = 1) => Uint8Array.from({ length: W * H }, (_, i) => (is(i % W, Math.floor(i / W)) ? value : 0));
const photoOf = (colorAt: (x: number, y: number) => readonly number[]) => ({ width: W, height: H, data: Uint8Array.from(Array.from({ length: W * H }, (_, i) => [...colorAt(i % W, Math.floor(i / W)), 255]).flat()) });
const table = photoOf((x, y) => (cup(x, y) ? [200, 60, 50] : saucer(x, y) ? [235, 232, 225] : [150, 110, 80])), both: Where = (x, y) => cup(x, y) || saucer(x, y);

it('adds the saucer that the finder has together with the cup', () => {
  const { added, places } = piecesBeside(cells(cup), table)!, place = places[0]!;
  expect(places).toHaveLength(1);
  expect(saucer(place.x, place.y)).toBe(true);
  expect(added(cells(both, 255), place)).toEqual(cells(saucer));
});

it('leaves out what the finder tells as a thing of its own, or together with much else', () => {
  const { added, places } = piecesBeside(cells(cup), table)!, place = places[0]!;
  expect(added(cells(saucer, 255), place)).toBeNull();
  expect(added(cells((x, y) => both(x, y) || box(0, 0, W, 30)(x, y), 255), place)).toBeNull();
});

it('leaves out a shadow, which fades out', () => {
  const shade = (x: number, y: number) => (y >= 90 && y < 125 && x >= 60 && x < 140 ? Math.min(1, (125 - y) / 35, (x - 60) / 25, (140 - x) / 25) * 0.45 : 0);
  const photo = photoOf((x, y) => (cup(x, y) ? [200, 60, 50] : [150, 110, 80].map(v => Math.round(v * (1 - shade(x, y)))))), beside = piecesBeside(cells(cup), photo)!;
  for (const place of beside.places) expect(beside.added(cells((x, y) => cup(x, y) || shade(x, y) > 0.1, 255), place)).toBeNull();
  expect(beside.places.length).toBeGreaterThan(0);
});
