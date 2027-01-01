// A question that Claude sends back for too many cache marks, over the app's own road to the signed-in command. Claude is a script of this test.
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import type { SentQuestion } from '../../scripts/deskHost/hostWire';
import { OTHER_SIGN_IN_LATER } from '../../scripts/deskHost/whoAnswers';
import type { DeskJob, DesktopAccountCli } from '../../src/lib/platform/host/desktopBridgeContract';
import { openDeskModels, type DeskModels } from './deskModels';
import type { SectionContext } from './ipcRouter';
import { createSection } from './sections/ai';

/** Writes down how many marks of ours came. With one it fails as `refusal` says, as the command does where Claude refuses. */
const CLAUDE = `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs'), { join } = require('node:path');
const { content } = JSON.parse(readFileSync(0, 'utf8')).message, marks = content.filter((one) => one.cache_control).length, refusal = readFileSync(join(__dirname, 'refusal'), 'utf8');
appendFileSync(join(__dirname, 'asked.jsonl'), JSON.stringify({ marks, words: content.map(({ text }) => text).join('') }) + '\\n');
const isRefused = marks > 0 && refusal !== '';
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: isRefused, result: isRefused ? refusal : 'Answer.', usage: { output_tokens: isRefused ? 0 : 5 } }));
process.exitCode = isRefused ? 1 : 0;`;
const TOO_MANY = 'API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"A maximum of 4 blocks with cache_control may be provided. Found 5."}}';
const FIRST = 'The wish:\nblue', THEN = `${FIRST}\nYou wrote this.`, LAST = `${FIRST}\nYou wrote that.`;

let folder = '', looks = 0, paidBy: DesktopAccountCli['paidBy'] = 'plan', onLook = (): void => undefined, onCleared = (): void => undefined, open: DeskModels[] = [];
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'desk-marks-')); looks = 0; paidBy = 'plan'; onLook = () => undefined; onCleared = () => undefined; open = []; writeFileSync(join(folder, 'claude'), CLAUDE); chmodSync(join(folder, 'claude'), 0o755); refuses(''); });
afterEach(async () => { for (const one of open) await one.stop(); rmSync(folder, { recursive: true, force: true }); });
const refuses = (why: string): void => { writeFileSync(join(folder, 'refusal'), why); };
const asked = (): readonly { readonly marks: number; readonly words: string }[] => (existsSync(join(folder, 'asked.jsonl')) ? readFileSync(join(folder, 'asked.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { marks: number; words: string }) : []);
/** One run of the app. */
function app(version = '2.1.346'): (id: string, words: string) => Promise<string> {
  const none = { getWindow: () => null, emit: () => undefined } as unknown as SectionContext;
  const models = openDeskModels({
    ai: (mayStart, said) => createSection(none, { ...said, mayStart, makeTempDir: () => Promise.resolve(mkdtempSync(join(folder, 'run-'))), removeDir: (path: string) => { onCleared(); rmSync(path, { recursive: true, force: true }); return Promise.resolve(); }, spawn: (file, args, options) => spawn(file, [...args], options), detect: () => Promise.resolve({ clis: [], local: [], needsCheck: [], runnable: new Map([['claude', { kind: 'claude', id: 'claude', path: join(folder, 'claude'), version }]]) }) }),
    askWay: { handlers: {} }, signIn: () => { looks += 1; onLook(); return Promise.resolve({ id: 'claude', installed: true, signedIn: 'yes', ...(paidBy ? { paidBy } : {}) }); },
    check: { ready: ({ question }) => Promise.resolve({ page: question.page, words: question.said.join('\n'), pictures: [] }), close: () => undefined }, places: [folder], handedOf: () => folder,
  });
  open.push(models);
  return (id, words) => {
    const job: DeskJob = { is: 'wish', id, wish: 'blue', photos: [], way: 'plan', pays: 'plan', mostUsd: 0 }, question: SentQuestion = { to: 'writer', about: 'program', page: 'You write. '.repeat(400), said: [words] };
    return models.ask(job, question, AbortSignal.timeout(60_000)).then(({ text }) => text, (error: unknown) => (error as Error).message);
  };
}

it('goes once more without our mark, with what pays looked at again, and no later question of that run of the app has one', async () => {
  refuses(TOO_MANY);
  const ask = app();
  expect([await ask('a', FIRST), await ask('a', THEN)]).toEqual(['Answer.', 'Answer.']);
  // Twice for the first question of a wish, and once for every start after it.
  expect([asked(), looks]).toEqual([[{ marks: 0, words: FIRST }, { marks: 1, words: THEN }, { marks: 0, words: THEN }], 4]);
  for (const [id, words] of [['a', LAST], ['b', FIRST], ['b', THEN]] as const) expect(await ask(id, words)).toBe('Answer.');
  expect(asked().slice(3).map(({ marks }) => marks)).toEqual([0, 0, 0]);
  const next = app();
  expect([await next('c', FIRST), await next('c', THEN), asked().slice(6).map(({ marks }) => marks)]).toEqual(['Answer.', 'Answer.', [0, 1, 0]]);
});

it('does not go again where the sign-in is paid for in another way by then', async () => {
  refuses(TOO_MANY);
  const ask = app();
  await ask('a', FIRST);
  onLook = () => { if (looks === 4) paidBy = 'billed'; };
  expect([await ask('a', THEN), asked().length]).toEqual([`${OTHER_SIGN_IN_LATER}.`, 2]);
});

it('goes once only where it fails for anything else, or is answered, and our mark stays', async () => {
  refuses('API Error: 529 Overloaded');
  const ask = app();
  await ask('a', FIRST);
  expect(await ask('a', THEN)).toContain('No answer came.');
  refuses('');
  expect([await ask('a', LAST), asked().map(({ marks }) => marks)]).toEqual(['Answer.', [0, 1, 1]]);
});

it.each(['2.1.107', 'claude'])('a claude that does not know the five minutes, or does not tell its version, gets no mark: %s', async (version) => {
  const ask = app(version);
  expect([await ask('a', FIRST), await ask('a', THEN), asked().map(({ marks }) => marks)]).toEqual(['Answer.', 'Answer.', [0, 0]]);
});

it('starts nothing more once the app quits: no second try of a question that came back', async () => {
  refuses(TOO_MANY);
  const ask = app();
  await ask('a', FIRST);
  let quit: Promise<void> | null = null;
  // The folder of a run is cleared when its claude is gone, and the second try comes after that. The one before it may be cleared late.
  onCleared = () => { if (asked().length === 2) quit ??= open[0]!.stop(); };
  expect(await ask('a', THEN)).toBe('The app quits.');
  await quit;
  expect(asked().map(({ marks }) => marks)).toEqual([0, 1]);
});

it('starts nothing more once the app quits: none that waited for its turn, and none asked after that', async () => {
  const ask = app();
  let quit: Promise<void> | null = null;
  // Two may run at once. The app quits while the sign-in is looked at for them, and the third waits.
  onLook = () => { if (looks === 2) quit = open[0]!.stop(); };
  const all = await Promise.all(['a', 'b', 'c'].map((id) => ask(id, FIRST)));
  await quit;
  expect([all, asked(), await ask('d', FIRST)]).toEqual([['The app quits.', 'The app quits.', 'The app quits.'], [], 'The app quits.']);
});
