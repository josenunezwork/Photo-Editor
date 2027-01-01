import { expect, it } from 'vitest';

import type { ProgramBoxAnew, ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { asksToKeep, leftOpen, setAnewSaid } from './leftOpen';

it('leaves size and place to the app only where a wish says no word on them', () => {
  const open = ['Put it on a plain light ground.', 'The shoe on a light pink background, #F3D9D8.', 'Put the small jar on plain white for our Etsy shop.', 'Just the mug on a white background, please.', 'Die Tasse auf weißem Grund.'];
  const said = ['Put it on white, the same size.', 'On white. Keep it where it is.', 'On a plain ground, a bit larger.', 'On white, in the middle.', 'White background, 1200 x 1200.', 'On sage, 4:5', 'Only change the background to white.', 'White ground, nothing else changes.', 'On white, and move it to the left.', 'Put it on white.\nkeep its size and place', 'Auf weißem Grund, gleiche Größe.', 'Sobre fondo blanco, del mismo tamaño.', 'Sur fond blanc, la même taille.', 'The cup and the jar side by side on white.'];
  expect(open.map(leftOpen)).toEqual(open.map(() => ({ light: true })));
  expect(said.filter((wish) => leftOpen(wish) !== null)).toEqual([]);
});

it('leaves the light alone where a wish keeps the light or the colors, or asks for another one, and the size stays open', () => {
  for (const wish of ['Put it on white, keep the light.', 'On white. The colors stay the same.', "On a plain ground, don't change its color.", 'On white, and a little brighter.', 'On white without changing the colours.']) expect([wish, leftOpen(wish)]).toEqual([wish, { light: false }]);
  expect(leftOpen('On white, keep its size and the light.')).toBeNull();
  expect(['keep its size and place', 'keep the light', 'make the ground cream'].map(asksToKeep)).toEqual([true, true, false]);
});

it('tells the person what was done beyond their words, with words that bring the old way back', () => {
  const made = (anew?: ProgramBoxAnew): ProgramBoxResult[] => [{ kind: 'picture', name: 'a.png', width: 10, height: 10, quality: null, bytes: new Uint8Array(400), laid: [{ left: 0, top: 0, right: 5, bottom: 5, ...(anew ? { anew } : {}) }] }];
  const both = setAnewSaid(made({ larger: 1.4, brighter: 1.25, moved: 0.1 }))!, words = [...both.matchAll(/“([^”]+)”/gu)].map(([, one]) => one!);
  expect(both).toMatch(/larger and in the middle.*brighter/u);
  expect(words.map((one) => leftOpen(`Put it on white.\n${one}`))).toEqual([null, { light: false }]);
  expect([setAnewSaid(made()), setAnewSaid(made({ larger: 1.01, brighter: 1, moved: 0.01 }))]).toEqual([null, null]);
});
