import { describe, expect, it } from 'vitest';
import { THING_PLANE, besideWords, chooseThings, distinctThings, hasCell, readThingAnswer, scoreThings, thingCell, thingGrid, unseenPeople, type PeopleMap, type PhotoBox, type ThingAnswer } from './photoThings';

const CELLS = THING_PLANE * THING_PLANE;
type Box = readonly [left: number, top: number, right: number, bottom: number];

/** The finder's three outlines at one point, each a box in shares of the photo. */
function answersAt(point: number, cell: number, boxes: readonly [Box, Box, Box]): ThingAnswer[] {
  const logits = new Float32Array(CELLS * 3).fill(-9);
  boxes.forEach(([left, top, right, bottom], candidate) => {
    for (let y = Math.round(top * THING_PLANE); y < Math.round(bottom * THING_PLANE); y += 1) {
      for (let x = Math.round(left * THING_PLANE); x < Math.round(right * THING_PLANE); x += 1) logits[candidate * CELLS + y * THING_PLANE + x] = 9;
    }
  });
  return boxes.map((_, candidate) => readThingAnswer(logits, candidate, 0.9, point, cell)).filter((answer) => answer !== null);
}

const within = ([left, top, right, bottom]: Box, x: number, y: number) => x >= left && x < right && y >= top && y < bottom;
const WALKER: Box = [0.11, 0.36, 0.14, 0.45], MUG: Box = [0.5, 0.4, 0.75, 0.75], LABEL: Box = [0.55, 0.5, 0.7, 0.65], GROUND: Box = [0, 0.3, 1, 1];

describe('the things a photo shows', () => {
  const colours = new Uint8Array(CELLS * 3);
  for (let i = 0; i < CELLS; i += 1) colours.fill(within(MUG, (i % THING_PLANE) / THING_PLANE, Math.floor(i / THING_PLANE) / THING_PLANE) ? 200 : 60, i * 3, i * 3 + 3);
  const walker = new Uint8Array(CELLS).map((_, i) => (within(WALKER, (i % THING_PLANE) / THING_PLANE, Math.floor(i / THING_PLANE) / THING_PLANE) ? 230 : 0));
  const people: PeopleMap = { looks: [{ person: walker, living: walker }] };
  const points = thingGrid(1500, 1000);
  const cells = points.map(({ x, y }) => thingCell(x, y));
  const answers = points.flatMap(({ x, y }, i) => answersAt(i, cells[i]!, within(MUG, x, y) ? [MUG, within(LABEL, x, y) ? LABEL : MUG, MUG] : [GROUND, GROUND, GROUND]));
  const choose = (all: readonly ThingAnswer[], asked: readonly number[]) => {
    const things = distinctThings(all, asked);
    scoreThings(things, people, colours);
    return chooseThings(things);
  };
  const covers = (thing: { readonly bits: Uint32Array } | undefined, [left, top, right, bottom]: Box) => thing !== undefined && hasCell(thing.bits, thingCell((left + right) / 2, (top + bottom) / 2));

  it('offers the mug once, not its label and not the ground it stands on', () => {
    const chosen = choose(answers, cells);
    expect(chosen).toHaveLength(1);
    expect(covers(chosen[0], MUG)).toBe(true);
  });

  it('takes what lies where a word stands for a letter, but keeps the mug a word runs across', () => {
    const things = distinctThings(answers, cells);
    const mugsBeside = (word: PhotoBox) => besideWords(things, [word]).filter((thing) => covers(thing, MUG) && thing.sides === 0).length;
    expect(mugsBeside({ left: 0.3, top: 0.5, width: 0.6, height: 0.1 })).toBe(2);
    expect(mugsBeside({ left: 0.45, top: 0.35, width: 0.4, height: 0.45 })).toBe(0);
  });

  it('asks again where the people map shows a walker no grid point met, and offers him too', () => {
    expect(points.some(({ x, y }) => within(WALKER, x, y))).toBe(false);
    const spots = unseenPeople(people, choose(answers, cells));
    expect(spots).toHaveLength(1);
    expect(within(WALKER, spots[0]!.x, spots[0]!.y)).toBe(true);
    const spot = thingCell(spots[0]!.x, spots[0]!.y);
    const chosen = choose([...answers, ...answersAt(cells.length, spot, [WALKER, WALKER, WALKER])], [...cells, spot]);
    expect(chosen).toHaveLength(2);
    expect(chosen.some((thing) => thing.person >= 0.4 && covers(thing, WALKER))).toBe(true);
  });
});
