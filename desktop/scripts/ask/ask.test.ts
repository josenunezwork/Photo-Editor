import { spawn } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { NoAnswer, type ModelAsk, type Pixels } from '@/lib/automation/askChain/types';
import { wishPrice } from '@/lib/automation/askWay/askWay';

import { Lanes, type KeyDeps } from '../../../scripts/claudeKey/claudeByKey';
import type { Cutter } from '../askHarness/setCuts';
import { keyAsker, planAsker, troubleText } from './askAskers';
import { macTools } from './askBox';
import { oncePressed } from './askHands';
import { askedOver } from './askPython';
import { takeKey, takeKeys, withoutKeys } from './askKey';
import { forModel } from './askPlain';
import { askedIn, cliFailureLine, DISK_FULL_SENTENCE, Sentence } from './askWords';

const KEY = 'sk-ant-test-0000', GOOGLE_KEY = 'AIzaSyTestGoogleKey0000000000000000000', TYPED = ['--in', 'a.jpg', '--out', 'b', '--say', 'brighter'], price = wishPrice(5, true);
const question = (model: ModelAsk['model']): ModelAsk => ({ for: 'steer', model, page: '', words: 'x'.repeat(300), pictures: [] }), never = new AbortController().signal;
let desk = '';
beforeEach(() => { desk = mkdtempSync(join(tmpdir(), 'ask-test-')); vi.stubEnv('PATH', `${desk}:/usr/bin:/bin`); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(desk, { recursive: true, force: true }); });

/** A made-up claude command: it writes down its environment and says this. */
function fakeClaude(result: object): void {
  writeFileSync(join(desk, 'said.json'), `${JSON.stringify({ type: 'result', subtype: 'success', ...result })}\n`);
  writeFileSync(join(desk, 'claude'), `#!/bin/sh\ncat > /dev/null\n/usr/bin/env > "${desk}/env.txt"\ncat "${desk}/said.json"\n`);
  chmodSync(join(desk, 'claude'), 0o755);
}
const answer = (usage: object, text = 'fine'): Response => new Response([
  { type: 'message_start', message: { usage } }, { type: 'content_block_delta', delta: { type: 'text_delta', text } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: {} }, { type: 'message_stop' },
].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''));
const depsWith = (fetch: KeyDeps['fetch']): KeyDeps => ({ address: 'http://127.0.0.1:1', fetch, lanes: new Lanes(), wait: () => Promise.resolve() });

it('takes the two signals of one Ctrl-C under npm for one press, though it is busy for long between them, and ends at once at a second', async () => {
  const heard: string[] = [], send = (): void => { process.kill(process.pid, 'SIGUSR2'); }, until = (many: number): Promise<unknown> => vi.waitUntil(() => heard.length >= many, { timeout: 20_000 });
  const press = oncePressed(() => { heard.push('stop'); send(); for (const end = performance.now() + 600; performance.now() < end;); }, () => { heard.push('end'); });
  process.on('SIGUSR2', press);
  try {
    send(); await until(1);
    await new Promise((done) => { setTimeout(done, 600); });
    expect(heard).toEqual(['stop']);
    send(); await until(2);
    expect(heard).toEqual(['stop', 'end']);
  } finally { process.off('SIGUSR2', press); }
});

it('ends an older word at one Ctrl-C with what is kept, and nothing that it laid aside stays', async () => {
  const root = resolve(import.meta.dirname, '../../..'), aside = join(desk, 'aside'), named = (folder: string, start: string): string | undefined => readdirSync(folder).find((name) => name.startsWith(start));
  mkdirSync(aside); copyFileSync(join(root, 'src/ui/hub/samples/sample-product-mug.jpg'), join(desk, 'mug.jpg'));
  const child = spawn(process.execPath, [join(root, 'desktop/scripts/ask/start.mjs'), 'line', 'for (;;);', '--in', 'mug.jpg', '--out', 'out'], { cwd: root, detached: true, env: { ...process.env, INIT_CWD: desk, TMPDIR: aside }, stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '';
  child.stderr.setEncoding('utf8').on('data', (piece: string) => { said += piece; });
  const ended = new Promise((done) => { child.once('close', (...how) => { done(how); }); });
  try {
    // Its box is being built: the command only waits, and hears each signal by itself.
    await vi.waitUntil(() => { const own = named(aside, 'gimpshop-ask'); return own && named(join(aside, own), 'box-'); }, { timeout: 150_000, interval: 5 });
    // As a terminal sends it, to all that the command has started, and npm once more to the command.
    process.kill(-child.pid!, 'SIGINT'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2); child.kill('SIGINT');
    expect([await ended, said, named(aside, 'gimpshop-ask')]).toEqual([[1, null], 'Stopped. What was made so far is kept: the same command goes on, and nothing is made twice.\n', undefined]);
  } finally { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* All of it has ended. */ } }
}, 180_000);

it('gives the plan’s command no key, and no account that pays for each request', async () => {
  for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS', 'OPENAI_API_KEY']) vi.stubEnv(name, KEY);
  vi.stubEnv('CLAUDE_CODE_USE_BEDROCK', '1');
  vi.stubEnv('CLAUDE_CODE_USER_EMAIL', 'somebody@example.com');
  fakeClaude({ is_error: false, result: 'fine' });
  expect(takeKey()).toBe(KEY);
  expect(await planAsker(desk).ask(question('small'), never)).toMatchObject({ text: 'fine', usd: 0 });
  const seen = readFileSync(join(desk, 'env.txt'), 'utf8');
  expect(seen).toContain('PATH=');
  expect(seen).not.toMatch(/sk-ant|API_KEY|ANTHROPIC|CLAUDE_CODE_USE_|@example/u);
  // It would tell the model of the folder it runs in, and of what the person's Claude noted there.
  expect([seen.includes('CLAUDE_CODE_DISABLE_AUTO_MEMORY=1'), /^PWD=.*$/mu.exec(seen)?.[0].includes(process.cwd())]).toEqual([true, false]);
});

it('has a Python program written by Opus on the plan, by Sonnet with a key, and looked at by Haiku', async () => {
  fakeClaude({ is_error: false, result: 'fine' });
  writeFileSync(join(desk, 'claude'), readFileSync(join(desk, 'claude'), 'utf8').replace('cat > /dev/null', `cat > /dev/null\necho "$@" >> "${desk}/asked.txt"`));
  const send = vi.fn<KeyDeps['fetch']>(() => Promise.resolve(answer({ input_tokens: 1, output_tokens: 1 }))), key = keyAsker(KEY, 1, depsWith(send), desk), by: unknown[] = [];
  for (const ask of [askedOver(planAsker(desk, 'plan'), 'lead'), askedOver(key, 'large')]) for (const to of ['writer', 'eye'] as const) { const answered = await ask({ about: to === 'eye' ? 'look' : 'program', page: 'a page', said: ['a word'], to }, never); by.push([answered.by, answered.model]); }
  // What is written again hangs on who wrote (pydesk/oneGo.ts), and the record says which model it was.
  expect(by).toEqual([['lead', 'claude-opus-5-6'], ['small', 'claude-haiku-5-5'], ['large', 'claude-sonnet-5-6'], ['small', 'claude-haiku-5-5']]);
  expect(readFileSync(join(desk, 'asked.txt'), 'utf8').match(/claude-[a-z]+-[\d-]+/gu)).toEqual(['claude-opus-5-6', 'claude-haiku-5-5']);
  expect(send.mock.calls.map(([, init]) => (JSON.parse(init!.body as string) as { model: string }).model)).toEqual(['claude-sonnet-5-6', 'claude-haiku-5-5']);
  await expect(key.ask(question('lead'), never)).rejects.toThrow(/only asked on a Claude plan/u);
});

it('stays with a plan that is used up or signed out: it asks once, sends nothing by key, and names the key with its price', async () => {
  const send = vi.spyOn(globalThis, 'fetch');
  for (const [result, trouble] of [['You’ve hit your limit · resets 3pm', 'plan-used-up'], ['Not logged in · Please run /login', 'not-signed-in']] as const) {
    fakeClaude({ is_error: true, terminal_reason: 'api_error', result });
    const plan = planAsker(desk);
    await expect(plan.ask(question('large'), never)).rejects.toThrow();
    rmSync(join(desk, 'env.txt'));
    await expect(plan.ask(question('small'), never)).rejects.toThrow();
    expect(() => readFileSync(join(desk, 'env.txt'))).toThrow();
    expect(plan.trouble()).toBe(trouble);
    expect(troubleText(trouble, price)).toMatch(/--with key.*held to 45 cents/u);
  }
  expect(send).not.toHaveBeenCalled();
});

it('goes on asking the usual model when the plan has no more of the strongest, and never asks that one by key', async () => {
  const plan = planAsker(desk, 'plan'), send = vi.fn<KeyDeps['fetch']>();
  fakeClaude({ is_error: true, terminal_reason: 'api_error', result: 'You’ve hit your limit · resets 3pm' });
  await expect(plan.ask(question('lead'), never)).rejects.toMatchObject({ why: 'plan-used-up' });
  expect(plan.trouble()).toBeNull();
  fakeClaude({ is_error: false, result: 'fine' });
  expect(await plan.ask(question('large'), never)).toMatchObject({ text: 'fine' });
  await expect(keyAsker(KEY, 1, depsWith(send), desk).ask(question('lead'), never)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});

it('is held to what was said, whoever asks: one purse for the writer and for the looks', async () => {
  // Each answer costs all that was set aside for it.
  const sent: number[] = [], send = vi.fn<KeyDeps['fetch']>((to, init) => { if (String(to).endsWith('/count_tokens')) return Promise.resolve(new Response('{}', { status: 404 })); const { max_tokens: out, model } = JSON.parse(init!.body as string) as { max_tokens: number; model: string }; sent.push(out * (model.includes('sonnet') ? 10 : 0.5) / 1e6); return Promise.resolve(answer({ output_tokens: out })); });
  const byKey = keyAsker(KEY, 0.2, depsWith(send), desk);
  const all = await Promise.allSettled(Array.from({ length: 40 }, (_, n) => byKey.ask(question(n % 4 ? 'small' : 'large'), never)));
  expect(sent.reduce((sum, usd) => sum + usd, 0)).toBeLessThanOrEqual(0.2);
  expect(sent.length).toBeGreaterThan(1);
  expect(all.some(({ status }) => status === 'rejected')).toBe(true);
  expect(byKey.trouble()).toBe('limit');
});

it('stops at a refused key, and nothing it says or throws holds the key', async () => {
  const send = vi.fn<KeyDeps['fetch']>(() => Promise.resolve(new Response(`no: ${KEY}`, { status: 401 }))), byKey = keyAsker(KEY, 1, depsWith(send), desk);
  const error = await byKey.ask(question('large'), never).catch((one: unknown) => one);
  await expect(byKey.ask(question('small'), never)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  expect(byKey.trouble()).toBe('key-refused');
  expect([String(error), JSON.stringify(error), byKey.cost(), troubleText('key-refused', price)].join(' ')).not.toContain(KEY);
  expect(withoutKeys(`a ${KEY} b`)).toBe('a [key] b');
  expect(withoutKeys(`a ${GOOGLE_KEY} b`)).toBe('a [key] b');
  expect(forModel(`print(${GOOGLE_KEY})`, { answers: [], folders: [], texts: [], wish: '' })).not.toContain(GOOGLE_KEY);
});

it('takes GEMINI_API_KEY or GOOGLE_API_KEY out of the environment and refuses a Google key on the command line', () => {
  vi.stubEnv('GEMINI_API_KEY', '  ');
  vi.stubEnv('GOOGLE_API_KEY', GOOGLE_KEY);
  expect(takeKeys()).toEqual({ claude: null, google: GOOGLE_KEY });
  expect([process.env.GEMINI_API_KEY, process.env.GOOGLE_API_KEY]).toEqual([undefined, undefined]);
  let said = '';
  try { askedIn(['python', '--in', 'a', '--out', 'b', '--say', GOOGLE_KEY]); } catch (error) { said = String(error); }
  expect(said).toMatch(/key does not belong in a command/u);
  expect(said).not.toContain(GOOGLE_KEY);
});

it('refuses a key in the command without repeating it, after every first word', () => {
  const typed: string[][] = [['--key', KEY], [`--key=${KEY}`], ['--key', 'another-secret'], ['another-secret'], ['--with', KEY], ['--with', 'another-secret'], ['--most', 'another-secret'], ['--set', 'another-secret']].map((more) => [...TYPED, ...more]);
  for (const word of ['python', 'look', 'line', 'guide', 'recipes', 'show', 'run', 'review', 'cards', 'failed', 'mend', 'keep', 'another-secret']) typed.push([word, 'another-secret', 'another-secret', '--in', 'a', '--out', 'b', '--another-secret'], [word, KEY], [word, '--set', `color=${KEY}`]);
  for (const one of typed) {
    let said = '';
    try { askedIn(one); } catch (error) { said = String(error); }
    expect([one, said === '']).toEqual([one, false]);
    expect(said).not.toMatch(/sk-ant-test|another-secret/u);
  }
  expect(askedIn(TYPED)).toMatchObject({ is: 'wish', way: null, yes: false, mostUsd: null });
  expect(askedIn([...TYPED, '--with', 'key', '--yes', '--most', '0.5'])).toMatchObject({ way: 'key', yes: true, mostUsd: 0.5 });
  // A recipe run takes nothing that sends or spends.
  for (const paid of [['--mend'], ['--yes'], ['--most', '1'], ['--with', 'key']]) expect(() => askedIn(['run', 'white', '--in', 'a', '--out', 'b', ...paid])).toThrow(/asks nobody/u);
  expect(askedIn(['run', 'white', '--in', 'a', '--out', 'b', '--set', 'color=#f5f1ea', '--set', 'size=4:5'])).toMatchObject({ is: 'run', name: 'white', sets: [['color', '#f5f1ea'], ['size', '4:5']] });
});

it('takes the front of the lines behind each word that writes or runs one, and no other front than those there are', () => {
  const line = ['line', 'photo', '--in', 'a', '--out', 'b'], run = ['run', 'white', '--in', 'a', '--out', 'b'], frontOf = (...typed: string[]): unknown => (askedIn(typed) as { readonly front?: unknown }).front;
  expect([frontOf(...line), frontOf(...TYPED), frontOf(...run), frontOf('guide')]).toEqual([3, 3, null, 3]);
  for (const typed of [line, TYPED, run, ['guide']]) {
    expect([frontOf(...typed, '--front', '3'), frontOf(...typed, '--front', '4')]).toEqual([3, 4]);
    for (const wrong of ['5', '4.0', '']) expect(() => askedIn([...typed, '--front', wrong])).toThrow(/3 or 4/u);
  }
});

it('asks the strongest model over the command only where a plan pays, and says what a run cost', async () => {
  fakeClaude({ is_error: false, result: 'fine' });
  for (const [paidBy, cost] of [['plan', /used your Claude plan\. Past its limit that costs money/u], ['billed', /billed to the account/u], [null, /If that is billed by use, it cost money/u]] as const) {
    const asker = planAsker(desk, paidBy);
    await (paidBy === 'plan' ? expect(asker.ask(question('lead'), never)).resolves.toMatchObject({ text: 'fine' }) : expect(asker.ask(question('lead'), never)).rejects.toThrow(/only asked on a Claude plan/u));
    await asker.ask(question('large'), never);
    expect(asker.cost()).toMatch(cost);
  }
});

it('says that it cost no money only where that is certain; a question without an answer may have cost something, and where to see it', async () => {
  const after = async (paidBy: 'plan' | 'billed' | null, signal = never): Promise<string> => { const asker = planAsker(desk, paidBy); await expect(asker.ask(question('large'), signal)).rejects.toThrow(); return asker.cost(); };
  expect(planAsker(desk, 'billed').cost()).toBe('It cost no money.');
  // No such command, signed out, or refused: nobody has worked on it.
  expect(await after('billed')).toBe('It cost no money.');
  for (const result of ['Not logged in · Please run /login', 'You’ve hit your limit · resets 3pm']) { fakeClaude({ is_error: true, terminal_reason: 'api_error', result }); expect(await after('billed'), result).toBe('It cost no money.'); }
  fakeClaude({ is_error: true, terminal_reason: 'api_error', result: 'The line broke.' });
  for (const [paidBy, told] of [['billed', /may still have cost something\. See it in the Claude Console under Usage/u], [null, /If .* is billed by use, it may still have cost something\. See it in the Claude Console/u], ['plan', /may still have used your Claude plan.*claude\.ai, in Settings under Usage/u]] as const) expect(await after(paidBy)).toMatch(told);
  // Stopped while it was still being worked on, as after too long a wait.
  writeFileSync(join(desk, 'claude'), '#!/bin/sh\nsleep 20\n');
  expect(await after('billed', AbortSignal.timeout(300))).toMatch(/may still have cost something/u);
});

it('says what a question may have cost that was broken off on its way, so that the record of a run can count it', async () => {
  const stop = new AbortController(), send = vi.fn<KeyDeps['fetch']>((_, given) => new Promise((_done, fail) => { given!.signal!.addEventListener('abort', () => { fail(new Error('Ended.')); }, { once: true }); stop.abort(); })), byKey = keyAsker(KEY, 1, depsWith(send), desk);
  const error = await byKey.ask(question('small'), stop.signal).then(() => null, (one: unknown) => one as Error & { readonly usd?: number });
  expect([error!.name, send.mock.calls.length]).toEqual(['AbortError', 1]);
  expect(error!.usd).toBeGreaterThan(0);
  expect(error!.usd).toBe(byKey.usd());
});

it('prefers the stopped message over a Sentence when aborted, and reports disk-full errors plainly', () => {
  const macFull = new Sentence('This Mac had no room to do the work. Close other apps, then run it again.');
  expect(cliFailureLine(macFull, true, 'Stopped.')).toBe('Stopped.');
  expect(cliFailureLine(macFull, false, 'Stopped.')).toBe(macFull.message);
  const dryRun = new Sentence('Stopped. Nothing was written.');
  expect(cliFailureLine(dryRun, true, 'Stopped. What was made so far is kept.')).toBe(dryRun.message);

  const enospc = Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  const wrapped = new Error('write failed', { cause: enospc });
  expect(cliFailureLine(enospc, false, 'Stopped.')).toBe(DISK_FULL_SENTENCE);
  expect(cliFailureLine(wrapped, false, 'Stopped.')).toBe(DISK_FULL_SENTENCE);
  expect(cliFailureLine(new Sentence('It ended before a result was there. Run it again.', { cause: enospc }), false, 'Stopped.')).toBe(DISK_FULL_SENTENCE);
  expect(cliFailureLine(enospc, true, 'Stopped.')).toBe('Stopped.');
  expect(cliFailureLine(new Error('boom'), false, 'Stopped.')).toBe('Something went wrong that this command did not expect. Run it again.');
});

it('rethrows ENOSPC from macTools.cutout without marking the cutter missing, and marks missing otherwise', async () => {
  const photo: Pixels = { width: 1, height: 1, data: new Uint8ClampedArray(4) };
  const enospc = Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  const diskFullCutter: Cutter = { cover: () => Promise.reject(enospc), close: () => undefined };
  const diskFullTools = macTools(desk, undefined, diskFullCutter);
  try {
    await expect(diskFullTools.cutout(photo, never)).rejects.toBe(enospc);
    expect(diskFullTools.lacksCutter()).toBe(false);
  } finally { diskFullTools.close(); }

  const missingCutter: Cutter = { cover: () => Promise.reject(new Error('The cut-out model is not on this Mac.')), close: () => undefined };
  const missingTools = macTools(desk, undefined, missingCutter);
  try {
    const caught = await missingTools.cutout(photo, never).catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(NoAnswer);
    expect((caught as Error).message).toBe('The cut-out model is not on this Mac.');
    expect(missingTools.lacksCutter()).toBe(true);
  } finally { missingTools.close(); }
});
