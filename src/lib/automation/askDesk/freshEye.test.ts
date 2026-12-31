import { expect, it } from 'vitest';

import { eyeAsk, piecesOf } from './freshEye';

const plain = (width: number, height: number, value: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(value) });
it('enlarges what changed, and puts a fault back on its place in the photo', () => {
  const before = plain(400, 200, 255), now = plain(400, 200, 255);
  for (let y = 100; y < 160; y += 1) for (let x = 200; x < 260; x += 1) now.data[(y * 400 + x) * 4] = 0;
  const finished = { name: 'result', before, now }, pieces = piecesOf(finished as never), { read, said } = eyeAsk('Make it cyan', finished as never);
  expect(pieces[0]!.left).toBeGreaterThan(150);
  expect(pieces.at(-1)!.right).toBeLessThan(300);
  expect(said.filter(({ is }) => is === 'picture')).toHaveLength(2 + 2 * pieces.length);
  const doubts = read('Sure: {"seen": "a rim", "faults": [{"piece": 1, "at": [0, 0, 500, 500], "why": "A white rim"}, {"why": ""}]}');
  expect(doubts).toHaveLength(1);
  expect(doubts![0]!.why).toBe('A white rim');
  expect(read('I cannot say')).toBeNull();
  expect(eyeAsk('Make it cyan', finished as never).takenBack('{"faults": [{"why": "A ring; no clear fault."}, {"why": "A rim"}]}')).toHaveLength(1);
  const whys = (...all: string[]) => read(JSON.stringify({ faults: all.map((why) => ({ piece: 1, why })) }))?.map(({ why }) => why);
  expect(whys('A lighter ring, but it reads as natural wax sheen rather than a defect; no clear fault.', 'No fault at the top, but a gray rim on the left.')).toEqual(['No fault at the top, but a gray rim on the left.']);
});
