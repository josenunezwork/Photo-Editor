/** Who is asked on the ladder, and with whose money. No question leaves this Mac: the claude command and the address of the relay are stand-ins. */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { usdFor } from '@/lib/automation/askWay/askWay';

import { Lanes, type KeyDeps } from '../../../scripts/claudeKey/claudeByKey';
import { canTestDesk } from '../pydesk/lockedPython';
import { keyAsker, planAsker } from './askAskers';
import { standIn } from './askHands.harness';
import { RELAY_KEY } from './askKey';
import { ladderOf } from './askLadder';
import { askPython } from './askPython';
import { askedIn, helpText, type Asked } from './askWords';

let desk = '';
beforeEach(() => { desk = mkdtempSync(join(tmpdir(), 'ask-ladder-')); vi.stubEnv('PATH', `${desk}${delimiter}${process.env.PATH ?? ''}`); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(desk, { recursive: true, force: true }); });

const TYPED = ['python', '--in', 'photos', '--out', 'out', '--say', 'A bit brighter', '--relay', 'http://127.0.0.1:9', '--yes', '--most', '0.02'];
const asPython = (...more: string[]): Extract<Asked, { is: 'python' }> => askedIn([...TYPED, ...more]) as Extract<Asked, { is: 'python' }>;
const block = (by: number): string => `\`\`\`python\nimg = cg.open('mug.jpg').copy()\nimg[:90, :, :3] = ${by}\ncg.finish(img, 'Brighter.')\n\`\`\``, DOUBT = '{"answers": [{"q": "light", "see": "It is too pale.", "grade": "back"}]}';
/** Each answer counts as if it had used all that it might. */
const costly = (asked: string[], sent: number[]): KeyDeps['fetch'] => (_to, init) => {
  const { max_tokens: out, model, system } = JSON.parse(init!.body as string) as { max_tokens: number; model: 'claude-haiku-5-5'; system: { text: string }[] }, usage = { input_tokens: 1000, output_tokens: out };
  asked.push(model); sent.push(usdFor(model, { fresh: 1000, out, read: 0, written: 0 }));
  const events = [{ type: 'message_start', message: { usage } }, { type: 'content_block_delta', delta: { type: 'text_delta', text: system[0]!.text.startsWith('You check') ? DOUBT : block(200) } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: {} }, { type: 'message_stop' }];
  return Promise.resolve(new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')));
};

it('is off unless it is named, takes no other way beside it, and begins where it is told to', () => {
  expect([asPython().ladder, asPython('--ladder').ladder, asPython('--start', 'sonnet', '--looker', 'haiku').ladder]).toEqual([null, { start: null, looker: 'sonnet' }, { start: 'sonnet', looker: 'haiku' }]);
  for (const wrong of [['--looker', 'haiku'], ['--ladder', '--with', 'key'], ['--start', 'gpt'], ['--ladder', '--looker', 'opus']]) expect(() => asPython(...wrong)).toThrow();
});

it('says before anything is sent which way is missing, and never offers the other one for it', () => {
  const none = (): never => { throw new Error('An asker was built.'); }, open = (lacks: 'plan' | 'key', start: 'sonnet' | null, looker: 'haiku' | 'sonnet', relay: string | null = null) => ladderOf({ signIn: 'plan', start, looker, wish: 'A bit brighter' }, relay, { askerFor: none, relayAsker: none, wayTrouble: (way) => (way === lacks ? 'no' : null) }).trouble;
  expect(open('plan', null, 'sonnet', 'http://127.0.0.1:9')).toMatch(/claude command is not on this Mac/u);
  expect(open('key', null, 'sonnet')).toMatch(/Haiku with your API key/u);
  expect(open('key', 'sonnet', 'haiku')).toMatch(/Haiku with your API key/u);
  expect([open('key', null, 'sonnet', 'http://127.0.0.1:9'), open('key', 'sonnet', 'sonnet')]).toEqual([null, null]);
});

it.runIf(canTestDesk())('holds all steps together to the one price that was said, and says so when it is used up', { timeout: 90_000 }, async () => {
  writeFileSync(join(desk, 'answer.json'), `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: block(120), total_cost_usd: 0.04 })}\n`);
  writeFileSync(join(desk, 'claude'), `#!/bin/sh\ncat > /dev/null\necho "$@" >> "${desk}/asked.txt"\ncat "${desk}/answer.json"\n`);
  chmodSync(join(desk, 'claude'), 0o755);
  const asked: string[] = [], sent: number[] = [], built: number[] = [], deps: KeyDeps = { address: 'http://127.0.0.1:9', fetch: costly(asked, sent), lanes: new Lanes(), wait: () => Promise.resolve() };
  const { hands, here, rows, said } = standIn({ photos: 1, askerFor: (way, _most, at, paidBy, effort) => { if (way === 'key') throw new Error('The key was asked for.'); return planAsker(at, paidBy, effort); }, relayAsker: (_to, most, at, effort) => { built.push(most); return keyAsker(RELAY_KEY, most, deps, at, effort); } });
  mkdirSync(join(here, 'out'), { recursive: true });
  writeFileSync(join(here, 'photos/jar.jpg'), 'bad');
  try {
    await askPython(asPython('--start', 'haiku', '--looker', 'haiku'), hands);
    // Once, and not for each model that took the wish.
    expect(said.filter((line) => line.startsWith('jar.jpg cannot be read'))).toHaveLength(1);
    expect(built).toEqual([0.02]);
    expect(sent.reduce((sum, usd) => sum + usd, 0)).toBeLessThanOrEqual(0.02);
    expect([...new Set(asked)]).toEqual(['claude-haiku-5-5']);
    expect(readFileSync(join(desk, 'asked.txt'), 'utf8')).toMatch(/^[^]*claude-sonnet-5-6(?![^]*haiku)/u);
    expect(rows.at(-1)).toMatchObject({ is: 'python', end: 'in doubt', doubts: expect.arrayContaining([expect.stringMatching(/^Haiku could not be asked: it would have cost more than was said\./u)]) as unknown });
    const { ladder } = rows.at(-1) as { ladder: string }, { cents, planCents, steps } = JSON.parse(readFileSync(ladder, 'utf8')) as { cents: number; planCents: number; steps: { model: string }[] };
    // One answer of the plan for each step after the first.
    expect([steps.slice(0, 2).map(({ model }) => model), planCents >= 4 * (steps.length - 1), cents <= 2]).toEqual([['haiku', 'sonnet'], true, true]);
    expect(said.join('\n')).toMatch(/never more than 2 cents for all steps together/u);
  } finally { rmSync(here, { recursive: true, force: true }); }
});

it.runIf(canTestDesk())('asks nobody where the sign-in is not known to be a Claude plan, wherever it begins, and says why', async () => {
  // Whoever started it would leave a line.
  writeFileSync(join(desk, 'claude'), `#!/bin/sh\necho "$@" >> "${desk}/asked.txt"\n`);
  chmodSync(join(desk, 'claude'), 0o755);
  for (const paidBy of ['billed', null] as const) for (const begins of [['--ladder'], ['--start', 'haiku'], ['--start', 'sonnet'], ['--start', 'opus', '--looker', 'haiku']]) for (const isRelayed of [true, false]) for (const wayTrouble of [() => null, (way: string) => (way === 'key' ? 'no' : null)]) {
    const built: string[] = [], questions: string[] = [], { hands, here } = standIn({ photos: 1, wayTrouble, paidBy: () => Promise.resolve(paidBy), terminal: { ask: (question) => { questions.push(question); return Promise.resolve('y'); } }, askerFor: (way, _most, at, paid, effort) => { built.push(way); return planAsker(at, paid, effort); }, relayAsker: () => { built.push('relay'); throw new Error('The relay was asked for.'); } }), typed = asPython(...begins);
    try {
      await expect(askPython(isRelayed ? typed : { ...typed, relay: null }, hands)).rejects.toThrow(paidBy ? /only on a Claude plan, and your claude command is signed in with an account that is billed by use\. So nobody was asked/u : /only on a Claude plan, and this app cannot tell whether .* So nobody was asked/u);
      expect([built, questions, existsSync(join(desk, 'asked.txt'))]).toEqual([[], [], false]);
    } finally { rmSync(here, { recursive: true, force: true }); }
  }
});

it.runIf(canTestDesk())('says that Opus is used up, which ends no run by itself, and promises no cost that it cannot know', async () => {
  const limit = JSON.stringify({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'api_error', result: 'You’ve hit your limit · resets 3pm' });
  writeFileSync(join(desk, 'answer.json'), `${limit}\n`);
  writeFileSync(join(desk, 'claude'), `#!/bin/sh\ncat > /dev/null\necho "$@" >> "${desk}/asked.txt"\ncat "${desk}/answer.json"\n`);
  chmodSync(join(desk, 'claude'), 0o755);
  const { hands, here, rows, said } = standIn({ photos: 1, askerFor: (_way, _most, at, paidBy, effort) => planAsker(at, paidBy, effort) });
  try {
    expect(await askPython({ ...asPython('--start', 'opus'), relay: null }, hands)).toEqual({ good: 0, check: 0, left: 1 });
    expect(readFileSync(join(desk, 'asked.txt'), 'utf8')).toMatch(/claude-opus-5-6/u);
    expect(rows.at(-1)).toMatchObject({ end: 'refused', note: expect.stringMatching(/Opus could not be asked: the Claude plan is used up for now/u) as unknown });
    expect([said.some((line) => /Sonnet and Opus use your Claude plan, Opus more of it\. If usage credits are switched on/u.test(line)), said.some((line) => /cost no money\. |costs no money/u.test(line))]).toEqual([true, false]);
  } finally { rmSync(here, { recursive: true, force: true }); }
});

it('asks Haiku about every wish where it can be asked, and has words decide only without a key', async () => {
  const asked: string[] = [], asker = { ask: (one: { readonly words: string }) => { asked.push(one.words); return Promise.reject(new Error('off')); }, trouble: () => null, usd: () => 0, cost: () => '', asks: 1 }, LONG = 'word '.repeat(20);
  const open = (wish: string, hasKey: boolean) => ladderOf({ signIn: 'plan', start: null, looker: 'sonnet', wish }, null, { askerFor: () => asker, relayAsker: () => asker, wayTrouble: (way) => (way === 'key' && !hasKey ? 'no' : null) });
  const opened = open(LONG, true);
  expect([opened.trouble, opened.cost(0.02)]).toEqual([null, expect.stringMatching(/^Haiku says whether the wish is easy or hard/u)]);
  opened.open(0.02, desk, () => () => Promise.reject(new Error('off')), { photos: 1, signal: new AbortController().signal });
  await Promise.resolve();
  expect(asked).toEqual([expect.stringContaining('1 photo. The wish: ')]);
  // No key: the long one begins at the top, which needs none, and the plain one would need Haiku.
  expect([open(LONG, false).trouble, open(LONG, false).cost(0.02), open('A bit brighter', false).trouble]).toEqual([null, expect.stringMatching(/^Opus begins/u), expect.stringMatching(/Haiku with your API key/u)]);
  expect(helpText()).toMatch(/--ladder \[--start haiku\|sonnet\|opus\] \[--looker haiku\|sonnet\]/u);
  for (const flag of ['--ladder', '--start', '--looker']) expect(readFileSync(join(import.meta.dirname, '../../../docs/agents/ask-cli.md'), 'utf8')).toContain(flag);
});
