import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/generalImage/capability/programBox';
import type { PlatformAiSection } from '@/lib/platform/host/platformHost';

import { consentToWrite, writeProgram, type ProgramWriter } from './writeProgram';

const writer: ProgramWriter = { id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' };
const sent: string[] = [];
const aiThatSays = (...replies: string[]) => ({
  run: vi.fn(async ({ prompt }: { prompt: string }) => { sent.push(prompt); return Promise.resolve({ ok: true, value: { text: replies[sent.length - 1] ?? replies.at(-1)! } }); }),
  cancel: vi.fn(async () => Promise.resolve({ ok: true, value: undefined })),
}) as unknown as PlatformAiSection;
const click = (isActive: boolean) => { vi.stubGlobal('navigator', { userActivation: { isActive } }); };
const wish = (ai: PlatformAiSection, run: (program: string) => Promise<ProgramBoxOutcome>) => writeProgram({
  ai, consent: consentToWrite(writer, 'photo'), page: 'PAGE', task: { words: 'Blue, please', about: 'a.jpg: photo', hasPicture: false }, picture: null, run, onStep: () => undefined, signal: new AbortController().signal,
});
const block = (code: string) => `\`\`\`js\n${code}\n\`\`\``;

beforeEach(() => { sent.length = 0; click(true); });
afterEach(() => { vi.unstubAllGlobals(); });

it('gives a mistake back with what was printed, and never asks more than three times for one click', async () => {
  const fails = vi.fn(() => Promise.reject(new ProgramBoxError('program', 'No layer “Sky”.', 2, 'looked')));
  await expect(wish(aiThatSays(block('one()'), block('two()'), block('three()')), fails)).rejects.toMatchObject({ code: 'program' });
  expect(fails.mock.calls).toEqual([['one()'], ['two()'], ['three()']]);
  expect(sent).toHaveLength(3);
  expect(sent[1]).toContain('It stopped in line 2: No layer “Sky”. It printed:\nlooked');
});

it('sends nothing without a click, and runs no sentence as a program', async () => {
  const run = vi.fn();
  click(false);
  await expect(wish(aiThatSays(block('one()')), run)).rejects.toMatchObject({ code: 'consent' });
  expect(sent).toHaveLength(0);
  click(true);
  await expect(wish(aiThatSays('I would rather not.'), run)).rejects.toMatchObject({ code: 'no-program' });
  expect(run).not.toHaveBeenCalled();
});
