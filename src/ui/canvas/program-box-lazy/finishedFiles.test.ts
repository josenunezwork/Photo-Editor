// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';

import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { filesLeftBehind, FinishedFiles, hearOfLeftBehind, isReplaced, leaveBehind, leaveBehindToo, type UnsavedFile } from './finishedFiles';

const file = (name: string): ProgramBoxResult => ({ kind: 'file', name, bytes: new Uint8Array(1) });
/** A program as the app sees it: “a.jpg” is asked for, “> x.csv” comes out. */
function saw(...steps: string[]): FinishedFiles {
  const seen = new FinishedFiles();
  for (const step of steps) if (step.startsWith('> ')) seen.add(file(step.slice(2)), seen.inHand); else seen.comesTo(step);
  return seen;
}
const unsaved = (name: string): UnsavedFile => ({ result: file(name), from: null, subject: null });
afterEach(() => { leaveBehind([]); });

it.each<[string, string[], string[], string[], string[]]>([
  ['one by one', ['1.jpg', '> x1.csv', '2.jpg'], ['1.jpg', '2.jpg', '3.jpg'], ['2.jpg', '3.jpg'], []],
  ['a list of prices goes along again', ['prices.csv', '1.jpg', '> x1.csv', '2.jpg'], ['prices.csv', '1.jpg', '2.jpg'], ['prices.csv', '2.jpg'], []],
  ['a list alone is no work left', ['prices.csv', '1.jpg', '> x1.csv'], ['prices.csv', '1.jpg'], [], []],
  ['all read first, results named after them', ['oak.jpg', 'elm.jpg', 'ash.jpg', '> oak-new.csv'], ['oak.jpg', 'elm.jpg', 'ash.jpg'], ['elm.jpg', 'ash.jpg'], []],
  ['all read first, and no name tells', ['1.jpg', '2.jpg', '3.jpg', '> x1.csv'], ['1.jpg', '2.jpg', '3.jpg', '4.jpg'], ['4.jpg'], ['1.jpg', '2.jpg']],
  ['a logo that is called by its name goes along again', ['logo.png', '1.jpg', '> x1.csv'], ['logo.png', '1.jpg', '2.jpg'], ['logo.png', '2.jpg'], []],
])('knows which files are left: %s', (_what, steps, given, others, unsure) => {
  expect(saw(...steps).notReached(given, "await readPicture('logo.png')")).toEqual({ others, unsure });
});

it('offers no second half of many made from one layered file: its list names those that are done, too', () => {
  expect(saw('card.psd', 'all.csv', '1.jpg', '> 1.psd').notReached(['card.psd', 'all.csv', '1.jpg', '2.jpg'], "await variants('card.psd', 'all.csv')").others).toEqual([]);
});

it('believes a program that lied in nothing, and one that made room for a name first', () => {
  expect(saw('a.csv', '> new.csv', '> A.csv').forPerson(['a.csv'])).toEqual([]);
  const seen = new FinishedFiles();
  seen.add({ kind: 'move', name: 'old/a.csv', from: 'a.csv', bytes: new Uint8Array() }, null);
  seen.add(file('a.csv'), 'a.csv');
  expect(seen.forPerson(['a.csv']).map(({ name }) => name)).toEqual(['a.csv']);
});

it('brings files that could not be saved to a window that is open already, and to the next one', () => {
  const heard: string[] = [], stop = hearOfLeftBehind(files => { heard.push(...files.map(({ result }) => result.name)); });
  leaveBehind([unsaved('1.csv')]);
  leaveBehindToo([unsaved('2.csv')]);
  stop();
  leaveBehindToo([unsaved('3.csv')]);
  expect(heard).toEqual(['2.csv']);
  expect(filesLeftBehind().map(({ result }) => result.name)).toEqual(['1.csv', '2.csv', '3.csv']);
});

it('lets the first three of many take the place of nothing', () => {
  const later = { subject: null, results: [file('1.csv')] };
  expect(isReplaced(unsaved('1.csv'), { ...later, isFirstThree: true })).toBe(false);
  expect(isReplaced(unsaved('1.csv'), { ...later, isFirstThree: false })).toBe(true);
});

it('asks before the app is closed over files that no window holds any more', () => {
  const asks = (): boolean => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  expect(asks()).toBe(false);
  leaveBehind([unsaved('1.csv')]);
  expect(asks()).toBe(true);
  leaveBehind([]);
  expect(asks()).toBe(false);
});
