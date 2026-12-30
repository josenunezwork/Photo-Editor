import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { DESKTOP_MAX_AI_PROMPT_LENGTH } from '@/lib/platform/host/desktopBridgeContract';

import { pageAndTask, promptFor, type EarlierTry } from './programTask';
import { LINES } from './writerPage';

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

it('tells a wish only of the commands its files call for, and of all when a program stopped', () => {
  const page = readFileSync('src/lib/automation/programBox/kit/PAGE.md', 'utf8'), told = (about: string, words = 'Paint it blue', earlier: readonly EarlierTry[] = []): string => promptFor(page, { words, about, pictures: 1 }, earlier, 1);
  // Each line the table names is there once: a page that changed must not quietly tell every wish all of it.
  for (const [begins] of LINES) expect(page.split('\n').filter((line) => line.startsWith(begins)), begins).toHaveLength(1);
  const photos = told('mug.jpg: photo, 1600 × 1200'), photoshop = told('shop.psd:\nLogo, picture'), everything = told('“mug.jpg” is open, 1600 × 1200: `await openFile()`');
  expect(photos).toContain('`things(photo)`'); expect(photos).toContain('`doc.add(picture'); expect(photos).not.toMatch(/\*\*A layer\*\*|doc\.find|saveCopy\('/u);
  expect(photoshop).toContain('**A layer**'); expect(photoshop).not.toMatch(/`things\(photo\)`|all\.jpg/u);
  for (const both of [everything, told('mug.jpg: photo', 'Give me a Photoshop file with two layers'), told('a.csv:\n1;2')]) expect(both).toContain(page.trim());
  // The page stays as it was, so that it is paid once; what it left out comes beside the mistake, every line of it.
  const stopped = told('mug.jpg: photo', 'Blue', [{ program: 'x', happened: 'It stopped: TypeError', pictures: [] }]);
  expect(pageAndTask(stopped).page).toBe(pageAndTask(told('mug.jpg: photo', 'Blue')).page);
  for (const line of page.split('```')[0]!.split('\n').filter(Boolean)) expect(stopped).toContain(line);
});
