import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { toldWrong } from '@/lib/automation/askRoad/wrongIn';

import { deskPage, saidAtDesk } from './page';

const at = (path: string): string => readFileSync(`src/lib/automation/${path}`, 'utf8'), KIT = `${at('programBox/kit/PAGE.md')}\n\n${at('programBox/kit/PHOTO.md')}`;

it('offers the desk no command that only stops there', () => {
  const page = deskPage(at('askDesk/DESK.md'), KIT, true), without = deskPage(at('askDesk/DESK.md'), KIT, false);
  expect(page).not.toMatch(/`(?:await )?(?:variants|rename|answer|savePicture|doubles)\(/u);
  expect([page, without].map((one) => /`await imagine\(/u.test(one))).toEqual([true, false]);
  // One program that does the whole job is the short road's way; here the work goes on in steps.
  expect(KIT).toContain('in this one program'); expect(page).not.toContain('in this one program');
});

it('tells the desk a place in the photo\'s own pixels, and names the tools it has', () => {
  const wrong = [{ what: 'missing', say: '', left: 400, top: 400, right: 800, bottom: 800 }] as const, photo = { width: 2560, height: 1920 };
  expect([toldWrong(wrong, photo), toldWrong(wrong, photo, true)]).toEqual(['something missing at seen(photo, [100, 100, 200, 200])', 'something missing at [400, 400, 800, 800]']);
  expect(saidAtDesk('Let `answer({did: \'ask\'})` ask, or `traced(photo, name, seen(photo, points))`; `answer` says so.')).toBe('Let `ask` ask, or `traced(photo, name, points)`; `finish` says so.');
});
