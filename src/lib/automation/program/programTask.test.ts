import { expect, it } from 'vitest';

import { DESKTOP_MAX_AI_PROMPT_LENGTH } from '@/lib/platform/host/desktopBridgeContract';

import { promptFor, type EarlierTry } from './programTask';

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
