import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { toldWrong } from '@/lib/automation/askRoad/wrongIn';
import { SCOPE_4, TAKES, TAKES_4 } from '@/lib/automation/programBox/kit/lineFront';
import { FIRST_4, SECOND } from '@/lib/automation/programBox/kit/lineNames';
import { pixelNames } from '@/lib/automation/programBox/pixelKit/pixelKit';

import { deskPage, saidAtDesk } from './page';

const at = (path: string): string => readFileSync(`src/lib/automation/${path}`, 'utf8'), KIT = `${at('programBox/kit/PAGE.md')}\n\n${at('programBox/kit/PHOTO.md')}`;

it('offers the desk no command that only stops there', () => {
  const page = deskPage(at('askDesk/DESK.md'), KIT, true), without = deskPage(at('askDesk/DESK.md'), KIT, false);
  expect(page).not.toMatch(/`(?:await )?(?:variants|rename|answer|savePicture|doubles)\(/u);
  expect([page, without].map((one) => /`await imagine\(/u.test(one))).toEqual([true, false]);
  // One program that does the whole job is the short road's way; here the work goes on in steps.
  expect(KIT).toContain('in this one program'); expect(page).not.toContain('in this one program');
});

it('explains every command at the desk, whatever the words of the wish are and in whatever language', () => {
  const page = (words: string): string => deskPage(at('askDesk/DESK.md'), KIT, true, { words, about: 'mug.jpg' }), all = [...KIT.matchAll(/^## (.+)$/gmu)].map(([, heading]) => heading!);
  expect(all.length).toBeGreaterThan(4);
  for (const words of ['The mug in blue', 'Hazlo más bajito y ancho']) expect(all.filter((heading) => !page(words).includes(`## ${heading}`))).toEqual([]);
});

it('tells the desk a place in the photo\'s own pixels, and names the tools it has', () => {
  const wrong = [{ what: 'missing', say: '', left: 400, top: 400, right: 800, bottom: 800 }] as const, photo = { width: 2560, height: 1920 };
  expect([toldWrong(wrong, photo), toldWrong(wrong, photo, true)]).toEqual(['something missing at seen(photo, [100, 100, 200, 200])', 'something missing at [400, 400, 800, 800]']);
  expect(saidAtDesk('Let `answer({did: \'ask\'})` ask, or `traced(photo, name, seen(photo, points))`; `answer` says so.')).toBe('Let `ask` ask, or `traced(photo, name, points)`; `finish` says so.');
});

it('names nothing on the page of front 4 that a program of front 4 has not, and no step by its second word', () => {
  const code = [...at('askDesk/DESK-4.md').matchAll(/`([^`\n]+)`/gu)].map(([, one]) => one!), all = (what: RegExp): string[] => [...new Set(code.flatMap((one) => [...one.matchAll(what)].map(([, name]) => name!)))];
  const steps = all(/(?<!\bpx)\.([a-zA-Z]+)\(/gu), px = all(/\bpx\.([a-zA-Z]+)/gu), commands = all(/(?<![.\w])([a-zA-Z]+)\(/gu), told = new Set(Object.keys({ ...TAKES, ...TAKES_4 }).flatMap((step) => [(FIRST_4 as Readonly<Record<string, string>>)[step] ?? step]));
  expect(steps.length).toBeGreaterThan(20);
  expect(px.filter((name) => !pixelNames(() => null).includes(name))).toEqual([]);
  expect(steps.filter((name) => !told.has(name) || (name in FIRST_4 && !(name in SECOND)))).toEqual([]);
  expect(commands.filter((name) => !(SCOPE_4 as readonly string[]).includes(name))).toEqual([]);
});

it('shows the desk of front 4 no part that is kept by a bare color, and a place under a thing for words', () => {
  const page = deskPage(at('askDesk/DESK-4.md'), KIT, true, undefined, 4), code = [...page.matchAll(/`([^`\n]+)`/gu)].map(([, one]) => one!);
  expect(code.filter((one) => /keep: *\[?[^}]*'#[0-9a-f]{3}/iu.test(one) || /^'#[0-9a-f]{6}'$/iu.test(one))).toEqual([]);
  expect(code.some((one) => /\.text\(.*\{at: \{under: found\[/u.test(one))).toBe(true);
});
