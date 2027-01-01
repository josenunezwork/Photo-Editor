import { expect, it } from 'vitest';

import { applyAdjustmentNodeToRaster } from '@/lib/automation/generalImage/layerProgramAdjustments';
import type { AdjustmentNodeValue } from '@/lib/automation/generalImage/layerProgramTypes';

import { createAdjustmentNode, createNewAdjustmentNode } from './registry';
import { OTHER_COLORS, SKIN_TONES, olderVibrance } from './vibrance.fixtures';

const ALL = [...SKIN_TONES, ...OTHER_COLORS];
const draw = (node: { readonly params: object }, vibrance: number): number[][] => {
  const size = { width: ALL.length, height: 1 }, value = { type: 'vibrance', params: { ...node.params, vibrance } } as AdjustmentNodeValue;
  const { data } = applyAdjustmentNodeToRaster({ ...size, data: Uint8Array.from(ALL.flatMap((rgb) => [...rgb, 255])) }, { x: 0, y: 0, ...size }, null, value);
  return ALL.map((_, i) => [...data.slice(i * 4, i * 4 + 3)]);
};
/** How much farther a color's channels lie apart afterwards. */
const growth = (before: readonly number[], after: readonly number[]) => (Math.max(...after) - Math.min(...after)) / (Math.max(...before) - Math.min(...before)) - 1;

it('raises the color of dark skin no more than that of light skin', () => {
  const after = draw(createNewAdjustmentNode('vibrance'), 0.5), grown = SKIN_TONES.map((tone, i) => growth(tone, after[i]!));
  const light = Math.max(...grown.slice(0, 3));
  // One step of 8 bits is 5 % of the range of the darkest tone.
  for (const share of grown.slice(3)) expect(share).toBeLessThanOrEqual(light + 0.05);
  expect(Math.min(...grown)).toBeGreaterThan(0.25);
});

it('leaves other colors, and every stored Vibrance, as they were', () => {
  for (const vibrance of [-0.6, 0.5, 1]) {
    const older = ALL.map((rgb) => olderVibrance(rgb.map((c) => c / 255), vibrance).map((c) => c * 255));
    const expectOlder = (drawn: number[][], from: number) => drawn.slice(from).forEach((rgb, i) => rgb.forEach((c, k) => expect(Math.abs(c - older[i + from]![k]!)).toBeLessThan(0.75)));
    expectOlder(draw(createAdjustmentNode('vibrance'), vibrance), 0);
    expectOlder(draw(createNewAdjustmentNode('vibrance'), vibrance), SKIN_TONES.length);
  }
});
