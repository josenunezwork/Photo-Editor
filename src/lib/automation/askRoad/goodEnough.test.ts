import { expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import type { ToolPorts } from './contract';
import { keptAfterAll } from './goodEnough';

const box = { left: 0, top: 0, right: 100, bottom: 100 }, photo: Pixels = { width: 100, height: 100, data: new Uint8ClampedArray(40000).fill(200) };
/** A block with a hole in its middle. */
const thing = { box, pixels: { width: 100, height: 100, data: Uint8ClampedArray.from({ length: 40000 }, (_, at) => { const p = at >> 2, x = p % 100, y = Math.floor(p / 100), isIn = x > 10 && x < 90 && y > 10 && y < 90 && !(x > 40 && x < 60 && y > 40 && y < 60); return at % 4 === 3 ? (isIn ? 255 : 0) : 90; }) } } as never;
const asked = (...grades: string[]) => { const ask = vi.fn(() => Promise.resolve({ usd: 0.01, text: `{"grade":"${grades.shift() ?? 'bad'}","tell":"a small nick"}` })); return { ask, ports: { ask } as unknown as ToolPorts }; };
const run = (is: 'it' | 'more', why: string, ports: ToolPorts) => keptAfterAll(photo, box, 'the block', { thing, is, why }, ports, new AbortController().signal);

it('keeps a refused cut only when a second look finds it good enough, and never one with a neighbor on it', async () => {
  const small = asked('small'), bad = asked('bad'), more = asked('good');
  expect([(await run('it', 'A nick at the edge.', small.ports)).kept?.grade, (await run('it', 'A nick at the edge.', bad.ports)).kept, (await run('more', 'It has the cup, too.', more.ports)).kept, more.ask.mock.calls.length]).toEqual(['small', null, null, 0]);
});

it('fills the holes first where the look saw holes', async () => {
  const { kept } = await run('it', 'There is a hole in the middle.', asked('good').ports);
  expect(kept?.thing.pixels.data[(50 * 100 + 50) * 4 + 3]).toBe(255);
});
