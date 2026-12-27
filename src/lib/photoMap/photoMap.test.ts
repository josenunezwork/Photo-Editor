import { describe, expect, it } from 'vitest';
import { readPartExpression } from './partExpression';
import { partFacts } from './partFacts';
import { partsOfPhoto } from './partsOfPhoto';
import { selectParts } from './selectParts';

/** A gray ground, a red square on it, and in the square a small blue one; `k` photo pixels for each of the scene. */
function scene(k: number) {
  const width = 90 * k, height = 60 * k, data = new Uint8Array(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i += 1) {
    const x = (i % width) / k, y = Math.floor(i / width) / k, isRed = x >= 20 && x < 60 && y >= 10 && y < 50, isBlue = x >= 35 && x < 47 && y >= 24 && y < 36;
    data.set(isBlue ? [30, 60, 200] : isRed ? [200, 40, 40] : [150, 150, 150], i * 4);
  }
  return { width, height, data };
}
const small = scene(2), photo = scene(4), map = partsOfPhoto(small), facts = partFacts(map, small, 2);
const numberOf = (color: string) => facts.find((one) => one.color === color)!.number;
const [ground, red, blue] = ['#969696', '#c82828', '#1e3cc8'].map(numberOf) as [number, number, number];
const select = (sum: string) => { const read = readPartExpression(sum, map.parts); if ('wrong' in read) throw new Error(read.wrong); return selectParts(read.node, photo, map); };
/** Scene squares selected, and the box in scene units. */
const measured = (sum: string) => { const got = select(sum)!; return { area: Math.round(got.mask.reduce((a, b) => a + b, 0) / 16), box: got.box.map((v) => Math.round(v / 4)) }; };

describe('the numbered map of a photo', () => {
  it('gives each thing one number, the same every time, and says what lies in what', () => {
    expect(map.parts).toBe(3);
    expect(partsOfPhoto(small).labels).toEqual(map.labels);
    expect(facts[blue - 1]).toMatchObject({ box: [140, 96, 48, 48], inside: red, touches: [red] });
    expect(facts[red - 1]!.inside).toBe(ground);
  });

  it('selects by a sum, on the edges of the photo at its own size', () => {
    expect(measured(String(red)).box).toEqual([20, 10, 40, 40]);
    expect(Math.abs(measured(String(red)).area - 1456)).toBeLessThan(6);
    expect(Math.abs(measured(`${red} + ${blue}`).area - 1600)).toBeLessThan(6);
    expect(Math.abs(measured(`all - ${ground}`).area - 1600)).toBeLessThan(6);
    expect(Math.abs(measured(`${red}, fill`).area - 1600)).toBeLessThan(6);
    expect(measured(`the left half of (${red} + ${blue})`).box).toEqual([20, 10, 20, 40]);
    // Light is read a little spread out, so the edge of the darker part is not as exact.
    expect(Math.abs(measured(`the darker 9% of (${red} + ${blue})`).area - 144)).toBeLessThan(15);
    // The frame of the photo is no rim: the ground's rim runs round the square on it.
    expect(measured(`the rim of ${ground}, 8 wide`).box).toEqual([18, 8, 44, 44]);
    expect(measured(`${blue}, grow 8`).box).toEqual([33, 22, 16, 16]);
    expect(select(`${red} & ${blue}`)).toBeNull();
    // What a program may have forgotten to name, the longest shared edge first.
    expect(select(String(red))!.beside).toEqual([ground, blue]);
    expect(select(`${red} + ${blue}`)!.beside).toEqual([ground]);
  });

  it('says what to write instead of what it does not know', () => {
    const wrong = (sum: string) => { const read = readPartExpression(sum, 48); return 'wrong' in read ? read.wrong : read.node; };
    expect(wrong('71 + 2')).toBe('Part 71 does not exist, the map has 1 to 48.');
    for (const sum of ['', '2 +', '(2 + 3', '2 3', '2, melt 4', '2, grow 0', '2, grow 9999', 'left 0% of 2', 'rim of 5', '5 to 2', 'constructor', '2; 3', `${'('.repeat(40)}2${')'.repeat(40)}`]) expect(wrong(sum), sum).toBeTypeOf('string');
  });
});
