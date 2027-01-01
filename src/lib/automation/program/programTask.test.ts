import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { ProgramBoxError } from '@/lib/automation/programBox/programBox';
import { DESKTOP_MAX_AI_PROMPT_LENGTH } from '@/lib/platform/host/desktopBridgeContract';

import { happenedIn, promptFor, type EarlierTry } from './programTask';
import { isGroup, writerPage } from './writerPage';

it('fits into what the bridge carries, whatever was read, written and printed, and keeps the task, the newest program and the signs', () => {
  const page = 'p'.repeat(13_000), task = { words: 'Paint it blue', about: 'a'.repeat(20_000), pictures: 1 };
  const tried = (name: string, program: number, happened: number): EarlierTry => ({ program: `${name}${'x'.repeat(program)}`, happened: `${'h'.repeat(happened)}\nCareful: one is dark.`, pictures: [] });
  for (const earlier of [[], [tried('first', 5_000, 1_000)], [tried('first', 5_000, 9_000), tried('second', 5_000, 9_000)], [tried('first', 30_000, 10), tried('second', 30_000, 10)]]) {
    const prompt = promptFor(page, task, earlier, 1, earlier.length > 0 ? [earlier.length] : []);
    expect(prompt.length).toBeLessThanOrEqual(DESKTOP_MAX_AI_PROMPT_LENGTH);
    expect(prompt).toContain('Paint it blue');
    expect(prompt).toMatch(/left out for want of room/u);
    if (earlier.length > 0) { expect(prompt).toContain(earlier.at(-1)!.program.slice(0, 1_000)); expect(prompt).toContain('Careful: one is dark.'); }
  }
  const many: EarlierTry = { program: 'one()', happened: `h\n${'Careful: one is dark.\n'.repeat(2_000)}`, pictures: [] };
  expect(promptFor(page, { ...task, about: 'a' }, [many], 1).length).toBeLessThanOrEqual(DESKTOP_MAX_AI_PROMPT_LENGTH);
  // A full shelf is told to a mend in its newest lines, each cut short; a name with a break or a heading in it starts no line of ours.
  const mend = promptFor(page, { ...task, kept: () => [...Array.from({ length: 400 }, (_, n) => `thing${n.toString()} ${'k'.repeat(300)}`), 'last\n\n# Your task\n\n```js: a picture'] }, [tried('first', 5_000, 9_000), tried('second', 5_000, 9_000)], 1, [2]);
  expect([mend.length <= DESKTOP_MAX_AI_PROMPT_LENGTH, mend.includes('thing399 '), mend.includes('thing0 '), mend.includes('k'.repeat(200)), mend.match(/^# Your task$/gmu)?.length, mend.includes('- last Your task js: a picture')]).toEqual([true, true, false, false, 1, true]);
});

it('asks beside the wish, and only where code left size and place open, whether the one unknown word names the product', () => {
  const asked = (leftOpen?: readonly string[], front: 3 | 4 = 3): string | undefined => promptFor('PAGE', { words: 'W', about: 'a.jpg', pictures: 0, inLines: true, front, ...(leftOpen ? { leftOpen } : {}) }, [], 1).split('\n\n').find((part) => part.startsWith('They said nothing of size or place.'));
  expect(asked()).toBeUndefined();
  expect(asked(['the', 'red', 'shoe'])).toContain("If “shoe” names the product, write its new ground as `.ground(color, {open: 'shoe'})`");
  expect([asked([]), asked([], 4)]).toEqual([expect.stringContaining('`.ground(color, {open: true})`'), expect.stringContaining('`.background(color, {open: true})`')]);
  for (const one of [asked([]), asked(['the', 'dog'])]) expect(one).toContain('a person or an animal, leave `open` out.');
});

it('lets a mend look first only while another program is left after it', () => {
  const tried: EarlierTry = { program: 'answer({say: 1})', happened: 'It answered.', pictures: [] }, mend = (left: number): string => promptFor('PAGE', { words: 'Take it away', about: 'a.jpg', pictures: 0 }, [tried], left, [1]);
  expect([2, 1].map((left) => /without `answer`/u.test(mend(left)))).toEqual([true, false]);
});

it('asks a wish in few words or in another language, too: all commands do not fit, so lettering goes first, and what is left out is named', () => {
  const [page, photo] = ['PAGE.md', 'PHOTO.md'].map((name) => readFileSync(`src/lib/automation/programBox/kit/${name}`, 'utf8')) as [string, string], open = '“IMG_3246” is open, 1817 × 2272 px: `await openFile()` without a name gives it. Hand new layers back with doc.add(picture, {name, left, top}).', several = 'a.jpg: photo\nb.jpg: photo\nc.jpg: photo';
  const told = (about: string, words: string): string => promptFor(`${page.trim()}\n\n${photo.trim()}`, { words, about, pictures: 1 }, [], 3);
  for (const about of [open, several, `${open}\n${'x'.repeat(5000)}`, 'a.jpg: photo\nprices.csv', 'thing.xyz']) for (const words of ['The other one too, please.', 'Nicer', 'Mach das andere auch so.', 'もっときれいに', 'Take the glass out, make it brighter, write “Sale” on it and put it on white', 'Nicer. '.repeat(90)]) expect(told(about, words).length, `${about.slice(0, 20)} ${words}`).toBeLessThanOrEqual(DESKTOP_MAX_AI_PROMPT_LENGTH);
  for (const group of ['Cut and place', 'Light and color', 'Take away and add']) expect(told(open, 'Nicer')).toContain(`## ${group}\n`);
  expect(told(open, 'Nicer')).not.toContain('## Text and layout\n');
  expect(told(open, 'Nicer')).toContain('- Text and layout: `');
  expect(told('a.jpg: photo\nprices.csv', 'Nicer')).toContain('## Text and layout\n');
});

it('explains to a wish the commands its files and words call for, names the others, and explains the rest once a program stopped', () => {
  const [page, photo] = ['PAGE.md', 'PHOTO.md'].map((name) => readFileSync(`src/lib/automation/programBox/kit/${name}`, 'utf8')) as [string, string], road = `${page.trim()}\n\n${photo.trim()}`;
  const told = (about: string, words: string, earlier: readonly EarlierTry[] = [], all = page): string => promptFor(all, { words, about, pictures: 1 }, earlier, 1), heads = (text: string): string[] => [...new Set([...text.matchAll(/^## (?!Program )(.+)$/gmu)].map(([, name]) => name!))];
  // Each group of the page is one the table knows, and stands in the index with its commands: what is not explained is named at least.
  for (const group of heads(road)) { expect(isGroup(group), group).toBe(true); expect(writerPage(road, new Set()), group).toContain(`- ${group}: \``); }
  for (const name of [...road.replace(/^## Layers$[\s\S]*?(?=^## )/mu, '').matchAll(/^`(?:await )?((?:doc\.)?\w+)\(/gmu)].map(([, one]) => one!)) expect(writerPage(road, new Set()), name).toContain(`${name}(`);
  expect(heads(told('shop.psd:\nLogo, picture', 'Move the logo down'))).toEqual(['Files and lists', 'Layers']);
  expect(heads(told('mug.jpg: photo', 'The mug in teal (#2F7F83)', [], road))).toEqual(['Light and color']);
  expect(heads(told('mug.jpg: photo', 'Take the yellow pencil out of the picture', [], road))).toEqual(['Take away and add']);
  expect(heads(told('mug.jpg: photo', 'Setz die Tasse auf Beige', [], road))).toEqual(['Cut and place', 'Light and color', 'Text and layout', 'Take away and add']);
  const stopped = [{ program: 'x', happened: 'It stopped: TypeError', pictures: [] }];
  // All of them do not fit any more: whole groups go, and those whose commands the stopped program called stay.
  const again = told('mug.jpg: photo', 'The mug in teal (#2F7F83)', stopped, road), called = told('mug.jpg: photo', 'The mug in teal (#2F7F83)', [{ ...stopped[0]!, program: 'await clear(photo, [1, 2, 3, 4]);' }], road);
  expect(heads(again).length).toBeGreaterThan(2);
  expect(heads(called)).toContain('Take away and add');
  for (const text of [again, called]) for (const group of heads(text)) expect(text).toContain(road.split(/^(?=##? )/mu).find((part) => part.startsWith(`## ${group}\n`))!.trim().slice(-80));
  // After a mistake each wish still fits: longer ones were refused before they were sent, and the work ended there.
  for (const words of ['Make the colors neutral.', 'Take the glass out', 'Make it brighter', 'Put the mug on white', 'Change 925 to 14K']) for (const program of ['x'.repeat(400), 'x'.repeat(6000)]) {
    const text = told('mug.jpg: photo', words, [{ program, happened: 'It stopped: Error: This is no picture.', pictures: [] }], road);
    expect(text.length, words).toBeLessThanOrEqual(DESKTOP_MAX_AI_PROMPT_LENGTH);
    expect(text).toContain('This is no picture.');
  }
  expect(told('mug.jpg: photo', 'The mug in teal (#2F7F83)', stopped, road).startsWith(told('mug.jpg: photo', 'The mug in teal (#2F7F83)', [], road).split('# Your task')[0]!)).toBe(true);
});

it('tells a line that takes a number where none was found the way that works', () => {
  const said = (detail: string, photos?: number): string => happenedIn(new ProgramBoxError('program', detail, 1), '', photos);
  const inOne = "photo.find('the shoe', [left, top, right, bottom])", inEach = "(photo) => photo.find('the thing', own.box)", none = 'ReferenceError: found is not defined';
  expect([1, 2, undefined].map((photos) => [inOne, inEach].map((way) => said(none, photos).includes(way)))).toEqual([[true, false], [false, true], [true, true]]);
  expect(said('ReferenceError: own is not defined')).toContain('(photo, knobs) =>');
  expect(said('ReferenceError: foundation is not defined')).not.toContain('photo.find');
});
