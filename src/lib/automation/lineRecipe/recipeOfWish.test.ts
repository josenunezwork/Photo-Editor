import { expect, it } from 'vitest';

import { recipeForAnyThing, recipeOfWish } from './recipeOfWish';

const body = (text: string): string => text.split('\n').slice(1, -1).join('\n');

it('what names one photo alone becomes what each photo brings, and ground, size and share become knobs with what the line gave them', () => {
  const one = recipeOfWish("photo.find('the red mug', [12, 30, 400, 510.5]).ground('#F7F3EC', {size: '4:5', fills: 0.62})", 3);
  expect([body(one.program), one.knobs]).toEqual(["photo.find('the red mug', own.box).ground(knobs.color, {size: knobs.size, fills: knobs.share})", { color: '#F7F3EC', size: '4:5', share: 0.62 }]);
  expect(body(recipeOfWish("found[2].background('#ffffff', {size: [1200, 1500], fills: .7})", 4).program)).toBe("photo.find('the thing', own.box).background(knobs.color, {size: knobs.size, fills: knobs.share})");
  expect(recipeOfWish("found[2].background('#ffffff', {size: [1200, 1500], fills: .7})", 4).knobs).toEqual({ color: '#ffffff', size: [1200, 1500], share: 0.7 });
});

it('a value that is said twice in two ways is no knob, and a line of several things or of one file is none for other photos', () => {
  const two = recipeOfWish("photo.find('a', own.box).ground('#ffffff', {fills: 0.5}); photo.find('b', own.main).ground('#000000', {fills: 0.5})", 3);
  expect([two.knobs, two.program.includes("'#000000'")]).toEqual([{ share: 0.5 }, true]);
  for (const line of ['found[1].light(0.2); found[2].light(-0.2)', "open('mug.jpg').light(0.2)"]) expect(() => recipeOfWish(line, 3)).toThrow(/names no file and nothing by its number/u);
});

it('a function stays as it was declared, and unlike things that need the same work have the same recipe', () => {
  expect(recipeOfWish('(photo, knobs) => photo.light(knobs.by)', 4, { by: 0.3 })).toEqual({ program: '(photo, knobs) => photo.light(knobs.by)', knobs: { by: 0.3 } });
  const [mug, lamp] = ['the mug', 'the lamp’s foot'].map((thing) => recipeForAnyThing(recipeOfWish(`photo.find('${thing}', own.box).light(0.2)`, 3)));
  expect(mug).toEqual(lamp);
});
