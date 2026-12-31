/** Clear parts on bright green were taken for old ground and cut away: nobody who looks may see a color there that could be one. */
import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { Finished } from '@/lib/automation/askLook/look';

import { isLaterBetter } from './better';
import { closeAsk } from './closeLook';
import { eyeAsk } from './freshEye';
import { ruled } from './ruled';
import type { Said } from './talk';

const WIDE = 400, HIGH = 300;
/** A clay thing in the middle, and nothing around it. */
const cutOut = (level = 170): Pixels => { const data = new Uint8ClampedArray(WIDE * HIGH * 4); for (let y = 100; y < 200; y += 1) for (let x = 150; x < 250; x += 1) data.set([level, 100, 70, 255], (y * WIDE + x) * 4); return { width: WIDE, height: HIGH, data }; };
const isGray = (r: number, g: number, b: number): boolean => Math.max(r, g, b) - Math.min(r, g, b) < 12;
/** All colors of a view that are neither gray nor the thing, and whether its corner lies on squares. */
const seenIn = ({ data, width }: Pixels): { readonly others: number; readonly isChecked: boolean } => {
  let others = 0;
  const grays = new Set<number>();
  for (let at = 0; at < data.length; at += 4) { if (data[at + 1]! > data[at]! + 20) others += 1; }
  for (let y = 0; y < 40; y += 1) for (let x = 0; x < 40; x += 1) { const at = (y * width + x) * 4; if (isGray(data[at]!, data[at + 1]!, data[at + 2]!)) grays.add(data[at]!); }
  return { others, isChecked: grays.has(214) && grays.has(240) };
};
const picturesOf = (said: readonly Said[]): Pixels[] => said.flatMap((one) => (one.is === 'picture' ? [one.pixels] : []));

it('shows clear parts to the eyes and to the desk of front 4 on gray squares', async () => {
  const now = cutOut(), views = [...picturesOf(eyeAsk('Cut the mug out', { name: 'mug.png', before: cutOut(120), given: null, now } as unknown as Finished).said), ...picturesOf(closeAsk('Cut the mug out', [{ before: null, now, box: { left: 140, top: 90, right: 180, bottom: 130 }, why: 'a rim' }]).said), ruled(now, { left: 0, top: 0, right: WIDE, bottom: HIGH }, 1000, undefined, false, undefined, 4)];
  await isLaterBetter({ wish: 'Cut the mug out', before: null, standing: now, later: cutOut(90), signal: new AbortController().signal, eye: (_page, said) => { views.push(...picturesOf(said)); return Promise.resolve({ text: '', usd: 0 }); } });
  expect(views.length).toBeGreaterThan(8);
  expect(views.map((view) => seenIn(view).others)).toEqual(views.map(() => 0));
  // A piece that lies wholly inside of the thing has none.
  expect(views.filter((view) => seenIn(view).isChecked).length).toBeGreaterThan(5);
});
