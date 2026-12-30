import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { DESKTOP_MAX_AI_PROMPT_LENGTH } from '@/lib/platform/host/desktopBridgeContract';

import { promptFor, type EarlierTry } from './programTask';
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
});

it('lets a mend look first only while another program is left after it', () => {
  const tried: EarlierTry = { program: 'answer({say: 1})', happened: 'It answered.', pictures: [] }, mend = (left: number): string => promptFor('PAGE', { words: 'Take it away', about: 'a.jpg', pictures: 0 }, [tried], left, [1]);
  expect([2, 1].map((left) => /without `answer`/u.test(mend(left)))).toEqual([true, false]);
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
  expect(new Set(heads(told('mug.jpg: photo', 'The mug in teal (#2F7F83)', stopped, road)))).toEqual(new Set(heads(road)));
  expect(told('mug.jpg: photo', 'The mug in teal (#2F7F83)', stopped, road).startsWith(told('mug.jpg: photo', 'The mug in teal (#2F7F83)', [], road).split('# Your task')[0]!)).toBe(true);
});
