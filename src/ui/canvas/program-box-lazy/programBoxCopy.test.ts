import { expect, it } from 'vitest';

import { showGiven, type LookTools } from '@/lib/automation/programBox/kit/looks';
import { fill } from '@/lib/automation/programBox/kit/pictures';
import { promptFor } from '@/lib/automation/program/programTask';
import type { ProgramWriter } from '@/lib/automation/program/writeProgram';

import { sentWords } from './programBoxCopy';

const writer: ProgramWriter = { id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' };
/** Two red things on white, so that there is something to find. */
const photo = () => { const made = fill(400, 300, '#ffffff'); for (const left of [60, 240]) for (let y = 100; y < 200; y += 1) for (let x = left; x < left + 90; x += 1) made.data.set([200, 20, 20, 255], (y * 400 + x) * 4); return made; };
const list = ['code,price,remark', ...Array.from({ length: 100 }, (_, row) => `WT-${String(row + 100)},4.50,${row === 95 ? 'Mrs. Hale calls back' : ''}`)].join('\n');

/** What a model is told of these files, by the very program that looks at them for the card. */
async function toldOf(names: readonly string[]): Promise<string> {
  const lines: string[] = [], tools: LookTools = { names, openFile: () => Promise.reject(new Error('none')), readPicture: () => Promise.resolve(photo()), readText: () => Promise.resolve(list), print: (line) => { lines.push(line); }, savePicture: () => undefined, saveFile: (words) => { lines.push(String(words)); } };
  await showGiven(tools);
  return lines.join('\n');
}

it.each([[['a.jpg']], [['a.jpg', 'prices.csv']], [['a.jpg', 'b.jpg']], [['prices.csv']], [['notes.log', 'export.xml']], [[...Array.from({ length: 13 }, (_, n) => `${String(n)}.jpg`), 'prices.txt', 'keys.env']]])('names on the card what is told of %j', async (names) => {
  const told = await toldOf(names), card = sentWords(writer, names.map(name => ({ name })), 0);
  expect([told.includes('average color'), told.includes('WT-100'), told.includes('Mrs. Hale')]).toEqual([/places and colors of the things/u.test(card), /first 60 lines of your lists/u.test(card), /further down/u.test(card)]);
});

it('tells a writer that the person keeps the pictures back, where the words speak of a sheet', () => {
  const task = { words: 'Blue, please', about: 'a.jpg: photo, number 1 on the sheet', pictures: 0 };
  expect(promptFor('PAGE', { ...task, keepsPictures: true }, [], 3)).toContain('keeps the small pictures back');
  expect(promptFor('PAGE', task, [], 3)).not.toContain('keeps the small pictures back');
});
