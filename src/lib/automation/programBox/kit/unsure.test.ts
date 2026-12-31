import { expect, it } from 'vitest';

import { checkBuilt, isBuiltOn, warned } from './unsure';

const wrong = [{ what: 'missing', left: 6, top: 7, right: 12, bottom: 14, say: 'a piece is missing' }] as const, lid = (sure: number) => ({ name: 'the lid', data: [], sure, wrong });

it('warns of an unsure cut in one line with the place, and lets nothing be built on it below the line, also in a list', () => {
  expect(warned('the lid', lid(0.9))).toMatch(/^Careful: cutOut “the lid” is not sure: 90 % .*at \[6, 7, 12, 14\] a piece is missing\. It can be built on/u);
  expect(warned('the lid', lid(0.4))).toMatch(/^Careful: .*Nothing can be built on it/u);
  expect([isBuiltOn(undefined), isBuiltOn({}), isBuiltOn(lid(0.4)), isBuiltOn(lid(0.9))]).toEqual([false, false, false, true]);
  expect(() => { checkBuilt('recolor', [{ data: [] }, lid(0.9), '#ff0000', { keep: [] }]); }).not.toThrow();
  expect(() => { checkBuilt('newGround', [{ data: [] }, [lid(0.9), lid(0.4)], '#ffffff']); }).toThrow(/newGround: “the lid” did not come out right: 40 %.*Mend it first/u);
});

it('a picture that a command made and tells of is no cut: a doubt in it stops nobody, and no place is read out of its sentences', () => {
  const made = { name: 'the shoe', data: [], said: 'It stands on white.', sure: 0.52, wrong: ['It leans by 10 degrees.', 'It is a little soft.'] };
  expect(() => { checkBuilt('savePicture', [made, 'shoe.png']); }).not.toThrow();
});

it('says of a cut that nobody has looked at just that, and no share of its rim, and still builds nothing on it', () => {
  const unseen = { ...lid(0), unmeasured: 'unseen' as const };
  expect(warned('the lid', unseen)).toMatch(/nobody has looked at it.*Nothing can be built on it.*a box close around all of it/u);
  expect(warned('the lid', unseen)).not.toContain('%');
  expect(() => { checkBuilt('recolor', [{ data: [] }, unseen]); }).toThrow(/“the lid” cannot be built on: nobody has looked at it/u);
  expect(warned('the lid', { ...lid(0), unmeasured: 'other' })).toContain('saw another thing in it');
});
