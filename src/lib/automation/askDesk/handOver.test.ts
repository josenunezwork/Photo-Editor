import { expect, it } from 'vitest';

import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { newMemory, type Memory, type Step } from '@/lib/automation/askRoad/passes';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { faultsIn } from './handOver';

const AT: Box = { left: 40, top: 50, right: 90, bottom: 110 }, WIDE = 200, HIGH = 150;
const picture = (width: number, height: number, at: (x: number, y: number) => readonly number[]): Pixels => { const data = new Uint8ClampedArray(width * height * 4); for (let p = 0; p < width * height; p += 1) data.set([...at(p % width, Math.floor(p / width)), 255], p * 4); return { width, height, data }; };
const isMug = (x: number, y: number): boolean => x >= AT.left && x < AT.right && y >= AT.top && y < AT.bottom, clay = [170, 100, 70], blue = [60, 100, 170], table = [120, 110, 100];

it('says where a color changed that nobody asked for: without the place the model looked for it in six steps', async () => {
  const photo = picture(WIDE, HIGH, (x, y) => (isMug(x, y) ? clay : table)), now = picture(WIDE, HIGH, (x, y) => (isMug(x, y) ? blue : x > 150 && y < 40 ? [40, 110, 160] : table));
  const memory: Memory = newMemory();
  memory.steps.set('cut', { state: 'done', tool: 'cutOut', key: 'cut', of: 'mug.png', words: 'the mug', made: { on: { width: WIDE, height: HIGH }, thing: { box: AT, pixels: picture(50, 60, () => clay), foot: 110, cutOff: [], exact: false } } } as unknown as Step);
  const outcome = { status: 'done', results: [{ kind: 'picture', name: 'mug-new.png', width: WIDE, height: HIGH, bytes: new Uint8Array(now.data.buffer) }] } as unknown as ProgramBoxOutcome;
  const { faults } = await faultsIn(outcome, { wish: 'The mug in blue.', files: ['mug.png'], photo: () => Promise.resolve(photo), lists: '', memory });
  const one = faults.find(({ why }) => why.includes('changed its color'));
  expect([one!.at!.left > 140, one!.at!.top]).toEqual([true, 0]);
});
