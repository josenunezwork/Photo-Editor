/** Who is asked on the ladder, and with whose money. No question leaves this Mac: the claude command, relay and Google stand-in are local. */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { usdFor } from '@/lib/automation/askWay/askWay';
import { GEMINI_HELIUM_MODEL } from '@/lib/automation/provider/providerDefaults';

import { Lanes, type KeyDeps } from '../../../scripts/claudeKey/claudeByKey';
import { googleUsdFor } from '../../../scripts/claudeKey/geminiByKey';
import { canTestDesk } from '../pydesk/lockedPython';
import { googleKeyAsker, keyAsker, planAsker } from './askAskers';
import { standIn } from './askHands.harness';
import { holdsKey, RELAY_KEY, withoutKeys } from './askKey';
import { ladderOf } from './askLadder';
import { askPython } from './askPython';
import { askedIn, helpText, type Asked } from './askWords';

let desk = '';
beforeEach(() => { desk = mkdtempSync(join(tmpdir(), 'ask-ladder-')); vi.stubEnv('PATH', `${desk}${delimiter}${process.env.PATH ?? ''}`); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(desk, { recursive: true, force: true }); });

const GOOGLE_KEY = 'AIzaSyTestLadderKey00000000000000000000';
const TYPED = ['python', '--in', 'photos', '--out', 'out', '--say', 'A bit brighter', '--relay', 'http://127.0.0.1:9', '--yes', '--most', '0.02'];
const asPython = (...more: string[]): Extract<Asked, { is: 'python' }> => askedIn([...TYPED, ...more]) as Extract<Asked, { is: 'python' }>;
const block = (by: number): string => `\`\`\`python\nimg = cg.open('mug.jpg').copy()\nimg[:90, :, :3] = ${by}\ncg.finish(img, 'Brighter.')\n\`\`\``, DOUBT = '{"answers": [{"q": "light", "see": "It is too pale.", "grade": "back"}]}', FINE = '{"answers": [{"q": "wish", "see": "ok", "grade": "fine"}, {"q": "words", "see": "ok", "grade": "fine"}]}';
/** Each Haiku answer counts as if it had used all that it might (or capped output). */
const costly = (asked: string[], sent: number[], outCap = Infinity): KeyDeps['fetch'] => (_to, init) => {
  const { max_tokens: out, model, system } = JSON.parse(init!.body as string) as { max_tokens: number; model: 'claude-haiku-5-5'; system: { text: string }[] }, used = Math.min(out, outCap), usage = { input_tokens: 1000, output_tokens: used };
  asked.push(model); sent.push(usdFor(model, { fresh: 1000, out: used, read: 0, written: 0 }));
  const events = [{ type: 'message_start', message: { usage } }, { type: 'content_block_delta', delta: { type: 'text_delta', text: system[0]!.text.startsWith('You check') ? DOUBT : block(200) } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: {} }, { type: 'message_stop' }];
  return Promise.resolve(new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')));
};
/** A stand-in for Google's generateContent endpoint. */
const fakeGoogle = (asked: string[], sent: number[], reply: (body: Record<string, unknown>, out: number) => { text: string; out: number }): KeyDeps['fetch'] => (url, init) => {
  const body = JSON.parse(init!.body as string) as Record<string, unknown>, maxOut = (body.generationConfig as { maxOutputTokens: number }).maxOutputTokens;
  asked.push(String(url));
  const { out, text } = reply(body, maxOut);
  sent.push(googleUsdFor(GEMINI_HELIUM_MODEL, { prompt: 1000, cached: 0, out, thoughts: 50 }));
  return Promise.resolve(Response.json({
    candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: out, thoughtsTokenCount: 50, totalTokenCount: 1050 + out },
  }));
};

it('is off unless it is named, takes no other way beside it, rejects sonnet with a plain sentence, and begins where it is told to', () => {
  expect([asPython().ladder, asPython('--ladder').ladder, asPython('--start', 'helium', '--looker', 'haiku').ladder]).toEqual([null, { start: null, looker: null }, { start: 'helium', looker: 'haiku' }]);
  expect(() => asPython('--start', 'sonnet')).toThrow(/Helium took Sonnet’s place.*--start helium/u);
  expect(() => asPython('--ladder', '--looker', 'sonnet')).toThrow(/Helium took Sonnet’s place.*--looker helium/u);
  for (const wrong of [['--looker', 'haiku'], ['--ladder', '--with', 'key'], ['--start', 'gpt'], ['--ladder', '--looker', 'opus']]) expect(() => asPython(...wrong)).toThrow();
});

it('says before anything is sent which way is missing, names Google when Helium can run, and never offers another model in its place', () => {
  const none = (): never => { throw new Error('An asker was built.'); };
  const open = ({ hasGoogle = true, lacks = null, looker = null, relay = null, start = null }: { hasGoogle?: boolean; lacks?: 'plan' | 'key' | null; looker?: 'haiku' | 'helium' | null; relay?: string | null; start?: 'haiku' | 'helium' | 'opus' | null } = {}) =>
    ladderOf({ signIn: 'plan', start, looker, wish: 'A bit brighter' }, relay, { askerFor: none, googleAsker: none, hasGoogleKey: () => hasGoogle, relayAsker: none, wayTrouble: (way) => (way === lacks ? 'no' : null) });
  expect(open({ lacks: 'plan', relay: 'http://127.0.0.1:9' }).trouble).toMatch(/claude command is not on this Mac/u);
  expect(open({ lacks: 'key' }).trouble).toMatch(/Haiku with your API key/u);
  expect(open({ lacks: 'key', start: 'helium', looker: 'haiku' }).trouble).toMatch(/Haiku with your API key/u);
  expect([open({ lacks: 'key', relay: 'http://127.0.0.1:9' }).trouble, open({ lacks: 'key', start: 'helium' }).trouble]).toEqual([null, null]);
  // Without a Google key: --start helium and --looker helium refuse; --ladder works with Haiku and Opus and omits Google as receiver.
  expect(open({ hasGoogle: false, start: 'helium' }).trouble).toMatch(/Google API key/u);
  expect(open({ hasGoogle: false, looker: 'helium' }).trouble).toMatch(/Google API key/u);
  const noGoogle = open({ hasGoogle: false });
  expect([noGoogle.trouble, noGoogle.to, noGoogle.cost(0.05)]).toEqual([null, 'Claude', expect.stringMatching(/Without a Google API key.*Helium.*left out.*no other model takes its place/u)]);
  // With a Google key: Google is named as a receiver alongside Claude.
  const withGoogle = open({ hasGoogle: true });
  expect([withGoogle.trouble, withGoogle.to]).toEqual([null, 'Claude and Google']);
  // --start opus --looker haiku never asks Google, so Google is not named.
  expect(open({ hasGoogle: true, start: 'opus', looker: 'haiku' }).to).toBe('Claude');
});

it.runIf(canTestDesk())('holds Haiku and Helium together to the one ceiling, names Google before yes, and records tokens and cents', { timeout: 90_000 }, async () => {
  writeFileSync(join(desk, 'answer.json'), `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: block(120), total_cost_usd: 0.04 })}\n`);
  writeFileSync(join(desk, 'claude'), `#!/bin/sh\ncat > /dev/null\necho "$@" >> "${desk}/asked.txt"\ncat "${desk}/answer.json"\n`);
  chmodSync(join(desk, 'claude'), 0o755);
  const askedClaude: string[] = [], askedGoogle: string[] = [], sent: number[] = [], built: number[] = [];
  let googleLooks = 0;
  const claudeDeps: KeyDeps = { address: 'http://127.0.0.1:9', fetch: costly(askedClaude, sent, 1000), lanes: new Lanes(), wait: () => Promise.resolve() };
  const googleDeps: KeyDeps = { address: 'http://127.0.0.1:9', fetch: fakeGoogle(askedGoogle, sent, (body) => {
    const isEye = String(((body.systemInstruction as { parts: { text: string }[] } | undefined)?.parts[0]?.text) ?? '').startsWith('You check');
    if (isEye) { googleLooks += 1; return { text: googleLooks <= 2 ? DOUBT : FINE, out: 200 }; }
    return { text: block(160), out: 200 };
  }), lanes: new Lanes(), wait: () => Promise.resolve() };
  const { hands, here, rows, said } = standIn({
    photos: 1, hasGoogleKey: () => true,
    askerFor: (way, _most, at, paidBy, effort) => { if (way === 'key') throw new Error('The key was asked for.'); return planAsker(at, paidBy, effort); },
    relayAsker: (_to, most, at, effort, purse) => { built.push(most); return keyAsker(RELAY_KEY, most, claudeDeps, at, effort, purse); },
    googleAsker: (most, at, purse) => googleKeyAsker(GOOGLE_KEY, most, googleDeps, at, purse),
  });
  mkdirSync(join(here, 'out'), { recursive: true });
  writeFileSync(join(here, 'photos/jar.jpg'), 'bad');
  try {
    await askPython({ ...asPython('--start', 'haiku'), mostUsd: 0.05 }, hands);
    // Once, and not for each model that took the wish.
    expect(said.filter((line) => line.startsWith('jar.jpg cannot be read'))).toHaveLength(1);
    expect(built).toEqual([0.05]);
    expect(sent.reduce((sum, usd) => sum + usd, 0)).toBeLessThanOrEqual(0.05);
    expect([...new Set(askedClaude)]).toEqual(['claude-haiku-5-5']);
    expect(askedGoogle.length).toBeGreaterThanOrEqual(3);
    expect([...new Set(askedGoogle)]).toEqual([`http://127.0.0.1:9/v1/models/${GEMINI_HELIUM_MODEL}:generateContent`]);
    expect(existsSync(join(desk, 'asked.txt'))).toBe(false);
    expect(said[0]).toMatch(/This goes to the relay at http:\/\/127\.0\.0\.1:9, Claude and Google:/u);
    expect(said.join('\n')).toMatch(/held together to 5 cents for all steps/u);
    const { ladder } = rows.at(-1) as { ladder: string }, rec = JSON.parse(readFileSync(ladder, 'utf8')) as { cents: number; tokens?: { in: number; out: number }; steps: { model: string; tokens?: { in: number; out: number; thoughts?: number } }[] };
    expect(rec.steps.map(({ model }) => model)).toEqual(['haiku', 'helium']);
    expect(rec.cents).toBeLessThanOrEqual(5);
    expect(rec.tokens!.in).toBeGreaterThan(0);
    expect(rec.steps[1]!.tokens).toEqual({ in: 3000, out: 750, thoughts: 150 });
  } finally { rmSync(here, { recursive: true, force: true }); }
});

it.runIf(canTestDesk())('without a Google key runs haiku then opus, skips helium, and says once that the step between was left out', { timeout: 90_000 }, async () => {
  writeFileSync(join(desk, 'answer.json'), `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: block(120), total_cost_usd: 0.04 })}\n`);
  writeFileSync(join(desk, 'claude'), `#!/bin/sh\ncat > /dev/null\necho "$@" >> "${desk}/asked.txt"\ncat "${desk}/answer.json"\n`);
  chmodSync(join(desk, 'claude'), 0o755);
  const askedClaude: string[] = [], sent: number[] = [];
  const claudeDeps: KeyDeps = { address: 'http://127.0.0.1:9', fetch: costly(askedClaude, sent, 1000), lanes: new Lanes(), wait: () => Promise.resolve() };
  const { hands, here, rows, said } = standIn({
    photos: 1, hasGoogleKey: () => false,
    askerFor: (way, _most, at, paidBy, effort) => { if (way === 'key') throw new Error('The key was asked for.'); return planAsker(at, paidBy, effort); },
    relayAsker: (_to, most, at, effort, purse) => keyAsker(RELAY_KEY, most, claudeDeps, at, effort, purse),
    googleAsker: () => { throw new Error('Google should not be built without a key.'); },
  });
  try {
    await askPython({ ...asPython('--start', 'haiku'), mostUsd: 0.05 }, hands);
    const { ladder } = rows.at(-1) as { ladder: string }, rec = JSON.parse(readFileSync(ladder, 'utf8')) as { steps: { model: string }[]; lost: string | null };
    expect([rec.steps.map(({ model }) => model), rec.lost]).toEqual([['haiku', 'opus'], null]);
    expect(readFileSync(join(desk, 'asked.txt'), 'utf8')).toMatch(/claude-opus-5-6/u);
    expect(readFileSync(join(desk, 'asked.txt'), 'utf8')).not.toMatch(/sonnet/u);
    expect(said.filter((line) => /Helium.*left out/u.test(line))).toHaveLength(1);
    expect(said[0]).toMatch(/This goes to the relay at http:\/\/127\.0\.0\.1:9 and to Claude:/u);
  } finally { rmSync(here, { recursive: true, force: true }); }
});

it.runIf(canTestDesk())('turns a refused Google key into a plain reason on Helium without putting another model in its place', { timeout: 90_000 }, async () => {
  const refusedDeps: KeyDeps = { address: 'http://127.0.0.1:9', fetch: () => Promise.resolve(new Response(JSON.stringify({ error: { message: 'API key not valid.' } }), { status: 400 })), lanes: new Lanes(), wait: () => Promise.resolve() };
  const { hands, here, rows } = standIn({
    photos: 1, hasGoogleKey: () => true,
    askerFor: (_way, _most, at, paidBy, effort) => planAsker(at, paidBy, effort),
    googleAsker: (most, at, purse) => googleKeyAsker(GOOGLE_KEY, most, refusedDeps, at, purse),
  });
  try {
    expect(await askPython({ ...asPython('--start', 'helium'), relay: null, mostUsd: 0.05 }, hands)).toEqual({ good: 0, check: 0, left: 1 });
    expect(rows.at(-1)).toMatchObject({ end: 'refused', note: expect.stringMatching(/Helium could not be asked: the Google API key was not accepted\. No other model takes its place\./u) as unknown });
    expect(JSON.stringify(rows)).not.toContain(GOOGLE_KEY);
  } finally { rmSync(here, { recursive: true, force: true }); }
});

it.runIf(canTestDesk())('stops on a Google safety block as writer or looker without asking Opus, says so in one plain sentence, and keeps Haiku refusal behaviour', { timeout: 90_000 }, async () => {
  writeFileSync(join(desk, 'answer.json'), `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: block(120), total_cost_usd: 0.04 })}\n`);
  writeFileSync(join(desk, 'claude'), `#!/bin/sh\ncat > /dev/null\necho "$@" >> "${desk}/asked.txt"\ncat "${desk}/answer.json"\n`);
  chmodSync(join(desk, 'claude'), 0o755);

  // 1. Helium writer blocked for safety -> stops, does not ask Opus, records one plain sentence.
  const writerSafetyDeps: KeyDeps = {
    address: 'http://127.0.0.1:9', lanes: new Lanes(), wait: () => Promise.resolve(),
    fetch: () => Promise.resolve(Response.json({ promptFeedback: { blockReason: 'SAFETY' }, usageMetadata: { promptTokenCount: 500, totalTokenCount: 500 } })),
  };
  {
    const { hands, here, rows, said } = standIn({
      photos: 1, hasGoogleKey: () => true,
      askerFor: (_way, _most, at, paidBy, effort) => planAsker(at, paidBy, effort),
      googleAsker: (most, at, purse) => googleKeyAsker(GOOGLE_KEY, most, writerSafetyDeps, at, purse),
    });
    try {
      expect(await askPython({ ...asPython('--start', 'helium'), relay: null, mostUsd: 0.05 }, hands)).toEqual({ good: 0, check: 0, left: 1 });
      const { ladder } = rows.at(-1) as { ladder: string }, rec = JSON.parse(readFileSync(ladder, 'utf8')) as { lost: string | null; from: string | null; steps: { model: string; end: string; up: unknown }[] };
      expect(existsSync(join(desk, 'asked.txt'))).toBe(false);
      expect([rec.lost, rec.from, rec.steps.map(({ end, model, up }) => [model, end, up])]).toEqual(['Google stopped the answer for safety.', null, [['helium', 'lost', null]]]);
      expect(said).toContain('Google stopped the answer for safety.');
    } finally { rmSync(here, { recursive: true, force: true }); }
  }

  // 2. Helium looker blocked for safety (even when 1 of 2 parallel looks answers with a doubt) -> stops at Haiku, does not ask Helium writer or Opus.
  for (const mode of ['both', 'one'] as const) {
    const askedClaude: string[] = [], sent: number[] = [];
    let googleCalls = 0;
    const haikuDeps: KeyDeps = { address: 'http://127.0.0.1:9', fetch: costly(askedClaude, sent, 1000), lanes: new Lanes(), wait: () => Promise.resolve() };
    const lookerSafetyDeps: KeyDeps = {
      address: 'http://127.0.0.1:9', lanes: new Lanes(), wait: () => Promise.resolve(),
      fetch: (url) => {
        if (String(url).endsWith(':countTokens')) return Promise.resolve(Response.json({ totalTokens: 500 }));
        googleCalls += 1;
        if (mode === 'one' && googleCalls === 1) return Promise.resolve(Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: DOUBT }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 50, totalTokenCount: 550 } }));
        return Promise.resolve(Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: 'blocked' }] }, finishReason: 'SAFETY' }], usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 10, totalTokenCount: 510 } }));
      },
    };
    const { hands, here, rows, said } = standIn({
      photos: 1, hasGoogleKey: () => true,
      askerFor: (_way, _most, at, paidBy, effort) => planAsker(at, paidBy, effort),
      relayAsker: (_to, most, at, effort, purse) => keyAsker(RELAY_KEY, most, haikuDeps, at, effort, purse),
      googleAsker: (most, at, purse) => googleKeyAsker(GOOGLE_KEY, most, lookerSafetyDeps, at, purse),
    });
    try {
      await askPython({ ...asPython('--start', 'haiku'), mostUsd: 0.05 }, hands);
      const { ladder } = rows.at(-1) as { ladder: string }, rec = JSON.parse(readFileSync(ladder, 'utf8')) as { lost: string | null; from: string | null; steps: { model: string; up: unknown }[] };
      expect(existsSync(join(desk, 'asked.txt'))).toBe(false);
      expect([rec.lost, rec.from, rec.steps.map(({ model, up }) => [model, up])]).toEqual(['Google stopped the answer for safety.', 'haiku', [['haiku', null]]]);
      expect(said.some((line) => line.includes('Google stopped the answer for safety.'))).toBe(true);
    } finally { rmSync(here, { recursive: true, force: true }); }
  }

  // 3. Haiku API refusal (401 key-refused) still stops without asking Helium or Opus.
  {
    let googleCalls = 0;
    const refusedHaikuDeps: KeyDeps = { address: 'http://127.0.0.1:9', fetch: () => Promise.resolve(new Response('', { status: 401 })), lanes: new Lanes(), wait: () => Promise.resolve() };
    const noGoogleDeps: KeyDeps = { address: 'http://127.0.0.1:9', lanes: new Lanes(), wait: () => Promise.resolve(), fetch: () => { googleCalls += 1; return Promise.resolve(new Response('{}')); } };
    const { hands, here, rows } = standIn({
      photos: 1, hasGoogleKey: () => true,
      askerFor: (_way, _most, at, paidBy, effort) => planAsker(at, paidBy, effort),
      relayAsker: (_to, most, at, effort, purse) => keyAsker(RELAY_KEY, most, refusedHaikuDeps, at, effort, purse),
      googleAsker: (most, at, purse) => googleKeyAsker(GOOGLE_KEY, most, noGoogleDeps, at, purse),
    });
    try {
      expect(await askPython({ ...asPython('--start', 'haiku'), mostUsd: 0.05 }, hands)).toEqual({ good: 0, check: 0, left: 1 });
      const { ladder } = rows.at(-1) as { ladder: string }, rec = JSON.parse(readFileSync(ladder, 'utf8')) as { lost: string | null; steps: { model: string; end: string }[] };
      expect([existsSync(join(desk, 'asked.txt')), googleCalls, rec.steps.map(({ end, model }) => [model, end])]).toEqual([false, 0, [['haiku', 'lost']]]);
      expect(rec.lost).toMatch(/Haiku could not be asked: the API key was not accepted\. No other model takes its place\./u);
    } finally { rmSync(here, { recursive: true, force: true }); }
  }
});

it.runIf(canTestDesk())('asks nobody where the sign-in is not known to be a Claude plan, wherever it begins, and says why', async () => {
  // Whoever started it would leave a line.
  writeFileSync(join(desk, 'claude'), `#!/bin/sh\necho "$@" >> "${desk}/asked.txt"\n`);
  chmodSync(join(desk, 'claude'), 0o755);
  for (const paidBy of ['billed', null] as const) for (const begins of [['--ladder'], ['--start', 'haiku'], ['--start', 'helium'], ['--start', 'opus', '--looker', 'haiku']]) for (const isRelayed of [true, false]) for (const wayTrouble of [() => null, (way: string) => (way === 'key' ? 'no' : null)]) {
    const built: string[] = [], questions: string[] = [], { hands, here } = standIn({ photos: 1, hasGoogleKey: () => true, wayTrouble, paidBy: () => Promise.resolve(paidBy), terminal: { ask: (question) => { questions.push(question); return Promise.resolve('y'); } }, askerFor: (way, _most, at, paid, effort) => { built.push(way); return planAsker(at, paid, effort); }, relayAsker: () => { built.push('relay'); throw new Error('The relay was asked for.'); }, googleAsker: () => { built.push('google'); throw new Error('Google was asked for.'); } }), typed = asPython(...begins);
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
  const { hands, here, rows, said } = standIn({ photos: 1, hasGoogleKey: () => true, askerFor: (_way, _most, at, paidBy, effort) => planAsker(at, paidBy, effort) });
  try {
    expect(await askPython({ ...asPython('--start', 'opus'), relay: null }, hands)).toEqual({ good: 0, check: 0, left: 1 });
    expect(readFileSync(join(desk, 'asked.txt'), 'utf8')).toMatch(/claude-opus-5-6/u);
    expect(rows.at(-1)).toMatchObject({ end: 'refused', note: expect.stringMatching(/Opus could not be asked: the Claude plan is used up for now/u) as unknown });
    expect([said.some((line) => /Opus uses your Claude plan, and more of it\. If usage credits are switched on/u.test(line)), said.some((line) => /cost no money\. |costs no money/u.test(line))]).toEqual([true, false]);
  } finally { rmSync(here, { recursive: true, force: true }); }
});

it('asks Haiku about every wish where it can be asked, and has words decide only without a key', async () => {
  const asked: string[] = [], asker = { ask: (one: { readonly words: string }) => { asked.push(one.words); return Promise.reject(new Error('off')); }, trouble: () => null, usd: () => 0, cost: () => '', asks: 1 }, LONG = 'word '.repeat(20);
  const open = (wish: string, hasKey: boolean) => ladderOf({ signIn: 'plan', start: null, looker: 'helium', wish }, null, { askerFor: () => asker, googleAsker: () => asker, hasGoogleKey: () => true, relayAsker: () => asker, wayTrouble: (way) => (way === 'key' && !hasKey ? 'no' : null) });
  const opened = open(LONG, true);
  expect([opened.trouble, opened.cost(0.02)]).toEqual([null, expect.stringMatching(/^Haiku says whether the wish is easy or hard/u)]);
  opened.open(0.02, desk, () => () => Promise.reject(new Error('off')), { photos: 1, signal: new AbortController().signal });
  await Promise.resolve();
  expect(asked).toEqual([expect.stringContaining('1 photo. The wish: ')]);
  // No key: the long one begins at the top, which needs none, and the plain one would need Haiku.
  expect([open(LONG, false).trouble, open(LONG, false).cost(0.02), open('A bit brighter', false).trouble]).toEqual([null, expect.stringMatching(/^Opus begins/u), expect.stringMatching(/Haiku with your API key/u)]);
  expect(helpText()).toMatch(/--ladder \[--start haiku\|helium\|opus\] \[--looker haiku\|helium\]/u);
  for (const flag of ['--ladder', '--start', '--looker']) expect(readFileSync(join(import.meta.dirname, '../../../docs/agents/ask-cli.md'), 'utf8')).toContain(flag);
});

it('knows a key of Claude and both kinds of Google’s, and takes no plain words for one', () => {
  const keys = ['sk-ant-test-0000', GOOGLE_KEY, `AQ.${'Ab0_'.repeat(8)}`];
  expect(keys.map(holdsKey)).toEqual([true, true, true]);
  expect(keys.map((key) => withoutKeys(`before ${key} after`))).toEqual(Array(3).fill('before [key] after'));
  expect(holdsKey('FAQ.about-our-long-lasting-lamps make the AQ. bigger')).toBe(false);
});
