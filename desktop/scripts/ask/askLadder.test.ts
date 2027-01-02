/** Who is asked on the ladder, and with whose money. No question leaves this Mac: the claude command, relay and Google stand-in are local. */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { usdFor } from '@/lib/automation/askWay/askWay';
import { GEMINI_HELIUM_MODEL } from '@/lib/automation/provider/providerDefaults';

import { Lanes, type KeyDeps } from '../../../scripts/claudeKey/claudeByKey';
import type { AgyHeliumOptions } from '../../../scripts/claudeKey/geminiByAgy';
import { googleUsdFor } from '../../../scripts/claudeKey/geminiByKey';
import { canTestDesk } from '../pydesk/lockedPython';
import { agyHeliumAsker, googleKeyAsker, keyAsker, planAsker } from './askAskers';
import { standIn } from './askHands.harness';
import { hasClaudeCommand } from './askHere';
import { holdsKey, RELAY_KEY, withoutKeys } from './askKey';
import { ladderOf } from './askLadder';
import { askPython } from './askPython';
import { askedIn, helpText, type Asked } from './askWords';

let desk = '';
beforeEach(() => { desk = mkdtempSync(join(tmpdir(), 'ask-ladder-')); vi.stubEnv('PATH', `${desk}${delimiter}${process.env.PATH ?? ''}`); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(desk, { recursive: true, force: true }); });

function startStderrCollector(): { readonly records: unknown[]; readonly onLine: (line: string) => void } {
  const records: unknown[] = [];
  const pending = new Map<string, string[]>();
  const onLine = (line: string) => {
    const match = /^__R:(\d+-\d+):(\d+):(\d+):([0-9a-f]*)$/.exec(line.trim());
    if (!match) return;
    const [, id, idxStr, totalStr, chunk] = match;
    const idx = Number(idxStr);
    const total = Number(totalStr);
    const parts = pending.get(id!) ?? new Array<string>(total).fill('');
    parts[idx] = chunk!;
    pending.set(id!, parts);
    if (parts.every(p => p.length > 0)) {
      pending.delete(id!);
      try { records.push(JSON.parse(Buffer.from(parts.join(''), 'hex').toString('utf8'))); } catch { /* ignore */ }
    }
  };
  return { records, onLine };
}

const STDERR_REPORT_HELPER = `let __rid = 0;
const report = (obj) => {
  const hex = Buffer.from(JSON.stringify(obj), 'utf8').toString('hex');
  const id = process.pid + '-' + (++__rid);
  const size = 180;
  const total = Math.max(1, Math.ceil(hex.length / size));
  for (let i = 0; i < total; i++) {
    process.stderr.write('__R:' + id + ':' + i + ':' + total + ':' + hex.slice(i * size, (i + 1) * size) + '\\n');
  }
  return { n: Number(process.env.LOGNAME || '0') };
};`;

function agyCallOptions(command: string, extra: Partial<AgyHeliumOptions> = {}): { readonly options: AgyHeliumOptions; readonly records: unknown[] } {
  const collector = startStderrCollector();
  let calls = 0;
  const options: AgyHeliumOptions = {
    command,
    ...extra,
    onStderrLine: collector.onLine,
    get env() {
      const n = calls++;
      return { ...process.env, LOGNAME: String(n) };
    },
  };
  return { options, records: collector.records };
}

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
  expect(helpText()).toMatch(/--ladder \[--start haiku\|helium\|opus\] \[--looker haiku\|helium\] \[--helium agy\]/u);
  for (const flag of ['--ladder', '--start', '--looker', '--helium agy']) expect(readFileSync(join(import.meta.dirname, '../../../docs/agents/ask-cli.md'), 'utf8')).toContain(flag);
});

it('takes --helium agy only beside --ladder or --start, never chooses agy by default, and warns before yes', async () => {
  expect([asPython('--ladder', '--helium', 'agy').ladder, asPython('--start', 'helium', '--helium', 'agy').ladder]).toEqual([
    { start: null, looker: null, helium: 'agy' },
    { start: 'helium', looker: null, helium: 'agy' },
  ]);
  expect(() => asPython('--helium', 'agy')).toThrow(/--helium goes with --ladder or --start/u);
  expect(() => asPython('--ladder', '--helium', 'key')).toThrow(/After --helium comes agy/u);
  expect(() => askedIn(['python', '--run', 'p.py', '--out', 'out', '--helium', 'agy'])).toThrow(/asks nobody/u);

  const none = (): never => { throw new Error('An asker was built.'); };
  // Never chosen by itself when a Google key is missing, even if agy is installed.
  const withoutFlag = ladderOf({ signIn: 'plan', start: null, looker: null, wish: 'A bit brighter' }, null, {
    askerFor: none, googleAsker: none, hasGoogleKey: () => false, hasAgyCommand: () => true, agyAsker: none, relayAsker: none, wayTrouble: () => null,
  });
  expect([withoutFlag.trouble, withoutFlag.to, withoutFlag.cost(0.05)]).toEqual([
    null, 'Claude', expect.stringMatching(/Without a Google API key.*Helium.*left out/u),
  ]);
  expect(withoutFlag.cost(0.05)).not.toMatch(/\bagy\b/u);

  // Missing agy command with --helium agy stops before yes with a plain sentence.
  const missingAgy = ladderOf({ signIn: 'plan', start: 'helium', looker: null, helium: 'agy', wish: 'A bit brighter' }, null, {
    askerFor: none, googleAsker: none, hasGoogleKey: () => false, hasAgyCommand: () => false, agyAsker: none, relayAsker: none, wayTrouble: () => null,
  });
  expect(missingAgy.trouble).toMatch(/agy command is not on this Mac.*No other model takes its place/u);

  // Missing sandbox-exec refuses before yes with a plain sentence.
  const missingSandbox = ladderOf({ signIn: 'plan', start: 'helium', looker: null, helium: 'agy', wish: 'A bit brighter' }, null, {
    askerFor: none, googleAsker: none, hasGoogleKey: () => false, hasAgyCommand: () => true, hasAgySandbox: () => false, agyAsker: none, relayAsker: none, wayTrouble: () => null,
  });
  expect(missingSandbox.trouble).toMatch(/sandbox-exec is not on this Mac.*No other model takes its place/u);

  // hasClaudeCommand takes executable files only and ignores directories named claude.
  const binDir = join(desk, 'claude-dir-test');
  mkdirSync(join(binDir, 'claude'), { recursive: true });
  expect(hasClaudeCommand({ PATH: binDir })).toBe(false);
  const binFileDir = join(desk, 'claude-file-test');
  mkdirSync(binFileDir, { recursive: true });
  writeFileSync(join(binFileDir, 'claude'), '#!/bin/sh\necho ok\n', { mode: 0o755 });
  chmodSync(join(binFileDir, 'claude'), 0o755);
  expect(hasClaudeCommand({ PATH: `${binDir}${delimiter}${binFileDir}` })).toBe(true);

  // Consent sentence names Gemini plan, agy, Google, the default-deny macOS lock (no writes, no Keychains/conversations/settings, read-only sign-in files), outbound network, and the remaining tool risk before yes.
  const withAgy = ladderOf({ signIn: 'plan', start: 'helium', looker: null, helium: 'agy', wish: 'A bit brighter' }, null, {
    askerFor: none, googleAsker: none, hasGoogleKey: () => false, hasAgyCommand: () => true, agyAsker: none, relayAsker: none, wayTrouble: () => null,
  });
  expect([withAgy.trouble, withAgy.to]).toEqual([null, 'Claude and Google']);
  expect(withAgy.cost(0.05)).toMatch(/Helium is asked over your Gemini plan with the agy command; it goes to Google\. macOS locks agy with default-deny: no disk writes, listening on this Mac alone, no starting other programs, and no reading of your home folder, past conversations, settings, Keychains.*read-only sign-in files\. Even so, it has outbound network access and its built-in tools cannot be switched off for certain, so use it only for pictures and files that you trust\./u);

  // Saying "n" at the terminal sends nothing and never starts agy.
  let builtAgy = false;
  const askedPrompt: string[] = [];
  const { hands, here } = standIn({
    photos: 1, hasGoogleKey: () => false, hasAgyCommand: () => true,
    terminal: { ask: (q) => { askedPrompt.push(q); return Promise.resolve('n'); } },
    agyAsker: () => { builtAgy = true; return none(); },
  });
  try {
    await expect(askPython({ ...asPython('--start', 'helium', '--helium', 'agy'), relay: null, yes: false }, hands)).rejects.toThrow(/Nothing was sent/u);
    expect(builtAgy).toBe(false);
    expect(askedPrompt[0]).toMatch(/Helium is asked over your Gemini plan with the agy command; it goes to Google/u);
  } finally { rmSync(here, { recursive: true, force: true }); }
});

it.runIf(canTestDesk())('runs Helium over stand-in agy on the ladder, records plan and tokens with zero Google key spend, and never asks Opus', { timeout: 90_000 }, async () => {
  const agyScript = join(desk, 'agy');
  const { options: agyOptions, records: agyRecords } = agyCallOptions(agyScript);
  writeFileSync(join(desk, 'claude'), `#!/bin/sh\necho "$@" >> "${desk}/claude-asked.txt"\n`);
  chmodSync(join(desk, 'claude'), 0o755);
  writeFileSync(agyScript, `#!/usr/bin/env node
'use strict';
const readline = require('node:readline');
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
${STDERR_REPORT_HELPER}
const sid = 'agy-' + process.pid + '-' + Math.random().toString(36).slice(2);
let systemAppend = '';
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
  else if (msg.method === 'session/new') {
    systemAppend = msg.params._meta?.antigravity?.systemPrompt?.append ?? '';
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: sid, models: { currentModelId: 'gemini-4-neon-high', availableModels: [{ modelId: 'gemini-helium-low' }] }, configOptions: [{ id: 'model', currentValue: 'gemini-4-neon' }, { id: 'thought_level', currentValue: 'high', options: [{ value: 'low' }, { value: 'high' }] }] } });
  } else if (msg.method === 'session/set_model') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'config_option_update', configOptions: [{ id: 'model', currentValue: 'gemini-helium' }, { id: 'thought_level', currentValue: 'low', options: [{ value: 'low' }] }] } } });
  } else if (msg.method === 'session/set_config_option') {
    send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [{ id: 'model', currentValue: 'gemini-helium' }, { id: 'thought_level', currentValue: 'low' }] } });
  } else if (msg.method === 'session/prompt') {
    const isEye = systemAppend.startsWith('You check');
    const { n: prior } = report({ cwd: process.cwd(), sid, isEye, words: msg.params.prompt.filter(p => p.type === 'text').map(p => p.text).join('\\n') });
    const text = isEye ? (prior < 2 ? ${JSON.stringify(DOUBT)} : ${JSON.stringify(FINE)}) : ${JSON.stringify(block(160))};
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage: { inputTokens: 800, outputTokens: 120, cachedReadTokens: 0, cachedWriteTokens: 0, thoughtTokens: 40, totalTokens: 920 } } });
  }
});
`, { mode: 0o755 });
  chmodSync(agyScript, 0o755);

  const askedClaude: string[] = [], sent: number[] = [];
  const claudeDeps: KeyDeps = { address: 'http://127.0.0.1:9', fetch: costly(askedClaude, sent, 1000), lanes: new Lanes(), wait: () => Promise.resolve() };
  const { hands, here, rows, said } = standIn({
    photos: 1, hasGoogleKey: () => false, hasAgyCommand: () => true,
    askerFor: (way, _most, at, paidBy, effort) => { if (way === 'key') throw new Error('Key was asked.'); return planAsker(at, paidBy, effort); },
    relayAsker: (_to, most, at, effort, purse) => keyAsker(RELAY_KEY, most, claudeDeps, at, effort, purse),
    googleAsker: () => { throw new Error('Google API key asker must not be built for --helium agy.'); },
    agyAsker: (at) => agyHeliumAsker(at, agyOptions),
  });
  try {
    await askPython({ ...asPython('--start', 'haiku', '--helium', 'agy'), mostUsd: 0.05 }, hands);
    expect(existsSync(join(desk, 'claude-asked.txt'))).toBe(false);
    expect(said[0]).toMatch(/Helium is asked over your Gemini plan with the agy command; it goes to Google/u);
    expect(said.some(line => line.includes('Helium used your Gemini plan through the agy command.'))).toBe(true);
    const { ladder } = rows.at(-1) as { ladder: string };
    const rec = JSON.parse(readFileSync(ladder, 'utf8')) as {
      helium?: string;
      steps: { model: string; way?: string; cents: { writer: number; looks: number }; tokens?: { in: number; out: number; thoughts?: number } }[];
    };
    expect(rec.helium).toBe('plan');
    expect(rec.steps.map(s => s.model)).toEqual(['haiku', 'helium']);
    expect(rec.steps[1]).toMatchObject({ way: 'plan', cents: { writer: 0, looks: 0 }, tokens: { in: 2400, out: 360, thoughts: 120 } });
    const calls = agyRecords as { cwd: string; sid: string; words: string }[];
    expect(calls.length).toBeGreaterThanOrEqual(5);
    expect(new Set(calls.map(c => c.cwd)).size).toBe(calls.length);
    expect(new Set(calls.map(c => c.sid)).size).toBe(calls.length);
    for (const c of calls) expect(c.words).not.toContain(here);
  } finally { rmSync(here, { recursive: true, force: true }); }
});

it.runIf(canTestDesk())('stops the ladder in one sentence on a tool sign from agy without retrying or asking Opus, and stops cleanly on wrong model, no model, quota, auth, or timeout', { timeout: 90_000 }, async () => {
  writeFileSync(join(desk, 'claude'), `#!/bin/sh\necho "$@" >> "${desk}/claude-asked.txt"\n`);
  chmodSync(join(desk, 'claude'), 0o755);

  const writeAgy = (name: string, onPrompt: string, onSetModel = `send({ jsonrpc: '2.0', id: msg.id, result: { modelId: 'gemini-helium-low' } });`, extra: Partial<AgyHeliumOptions> = {}) => {
    const file = join(desk, name);
    writeFileSync(file, `#!/usr/bin/env node
'use strict';
const readline = require('node:readline');
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
${STDERR_REPORT_HELPER}
let systemAppend = '';
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') { report({ init: 1 }); send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }); }
  else if (msg.method === 'session/new') { systemAppend = msg.params._meta?.antigravity?.systemPrompt?.append ?? ''; send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's1', configOptions: [] } }); }
  else if (msg.method === 'session/set_model') { ${onSetModel} }
  else if (msg.method === 'session/prompt') { ${onPrompt} }
});
`, { mode: 0o755 });
    chmodSync(file, 0o755);
    return agyCallOptions(file, extra);
  };

  // 1. Tool call as Helium writer -> stopped at once, not retried, Opus not asked, answer discarded.
  {
    const { options, records } = writeAgy(
      'agy-tool-writer',
      `send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ${JSON.stringify(block(160))} } } } }); send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 't1', name: 'run_command' } } }); setTimeout(() => {}, 10000);`,
    );
    const { hands, here, rows, said } = standIn({
      photos: 1, hasAgyCommand: () => true,
      askerFor: (_w, _m, at, p, e) => planAsker(at, p, e),
      agyAsker: (at) => agyHeliumAsker(at, options),
    });
    try {
      expect(await askPython({ ...asPython('--start', 'helium', '--helium', 'agy'), relay: null, mostUsd: 0.05 }, hands)).toEqual({ good: 0, check: 0, left: 1 });
      const { ladder } = rows.at(-1) as { ladder: string }, rec = JSON.parse(readFileSync(ladder, 'utf8')) as { lost: string | null; from: string | null; steps: { model: string; end: string; up: unknown }[] };
      expect(existsSync(join(desk, 'claude-asked.txt'))).toBe(false);
      expect(records).toHaveLength(1);
      expect([rec.lost, rec.from, rec.steps.map(s => [s.model, s.end, s.up])]).toEqual([
        'Helium tried to use a tool, so it was stopped and its answer was thrown away; no other model takes its place.',
        null,
        [['helium', 'lost', null]],
      ]);
      expect(said).toContain('Helium tried to use a tool, so it was stopped and its answer was thrown away; no other model takes its place.');
    } finally { rmSync(here, { recursive: true, force: true }); }
  }

  // 2. Permission request as Helium looker during Haiku -> stops, never goes on to Helium writer or Opus.
  {
    const { options } = writeAgy(
      'agy-tool-looker',
      `send({ jsonrpc: '2.0', id: 77, method: 'session/request_permission', params: { sessionId: 's1', options: [{ optionId: 'deny', kind: 'reject_once' }] } }); setTimeout(() => {}, 10000);`,
    );
    const askedClaude: string[] = [], sent: number[] = [];
    const haikuDeps: KeyDeps = { address: 'http://127.0.0.1:9', fetch: costly(askedClaude, sent, 1000), lanes: new Lanes(), wait: () => Promise.resolve() };
    const { hands, here, rows } = standIn({
      photos: 1, hasAgyCommand: () => true,
      askerFor: (_w, _m, at, p, e) => planAsker(at, p, e),
      relayAsker: (_to, most, at, effort, purse) => keyAsker(RELAY_KEY, most, haikuDeps, at, effort, purse),
      agyAsker: (at) => agyHeliumAsker(at, options),
    });
    try {
      await askPython({ ...asPython('--start', 'haiku', '--helium', 'agy'), mostUsd: 0.05 }, hands);
      const { ladder } = rows.at(-1) as { ladder: string }, rec = JSON.parse(readFileSync(ladder, 'utf8')) as { lost: string | null; steps: { model: string; up: unknown }[] };
      expect(existsSync(join(desk, 'claude-asked.txt'))).toBe(false);
      expect([rec.lost, rec.steps.map(s => [s.model, s.up])]).toEqual([
        'Helium tried to use a tool, so it was stopped and its answer was thrown away; no other model takes its place.',
        [['haiku', null]],
      ]);
    } finally { rmSync(here, { recursive: true, force: true }); }
  }

  // 3. Wrong model, no model, quota, auth, timeout -> plain sentences, no Opus fallback.
  const failures: readonly [string, string, string, RegExp, number | undefined][] = [
    ['wrong-model', `send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } }); send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', model: 'gemini-4-carbon-low' } });`, `send({ jsonrpc: '2.0', id: msg.id, result: {} });`, /agy answered with gemini-4-carbon-low instead of gemini-helium-low.*No other model takes its place/u, undefined],
    ['no-model', `send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } }); send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });`, `send({ jsonrpc: '2.0', id: msg.id, result: {} });`, /agy did not say which model answered.*No other model takes its place/u, undefined],
    ['quota', `send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'usage limit exceeded' } });`, `send({ jsonrpc: '2.0', id: msg.id, result: { modelId: 'gemini-helium-low' } });`, /your Gemini plan is used up for now\. No other model takes its place/u, undefined],
    ['auth', `send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'not logged in' } });`, `send({ jsonrpc: '2.0', id: msg.id, result: { modelId: 'gemini-helium-low' } });`, /the agy command is not signed in\. No other model takes its place/u, undefined],
    ['timeout', `setTimeout(() => {}, 10000);`, `send({ jsonrpc: '2.0', id: msg.id, result: { modelId: 'gemini-helium-low' } });`, /no answer came in time\. No other model takes its place/u, 900],
  ];
  for (const [label, onPrompt, onSetModel, pattern, inactivityTimeoutMs] of failures) {
    const { options } = writeAgy(`agy-fail-${label}`, onPrompt, onSetModel, inactivityTimeoutMs ? { inactivityTimeoutMs, timeoutMs: 8_000 } : {});
    const { hands, here, rows } = standIn({
      photos: 1, hasAgyCommand: () => true,
      askerFor: (_w, _m, at, p, e) => planAsker(at, p, e),
      agyAsker: (at) => agyHeliumAsker(at, options),
    });
    try {
      expect(await askPython({ ...asPython('--start', 'helium', '--helium', 'agy'), relay: null, mostUsd: 0.05 }, hands), label).toEqual({ good: 0, check: 0, left: 1 });
      const { ladder } = rows.at(-1) as { ladder: string }, rec = JSON.parse(readFileSync(ladder, 'utf8')) as { lost: string | null };
      expect(existsSync(join(desk, 'claude-asked.txt')), label).toBe(false);
      expect(rec.lost, label).toMatch(pattern);
    } finally { rmSync(here, { recursive: true, force: true }); }
  }
});

it.runIf(canTestDesk())('discards every agy result and note across the whole wish on tool-attempted (choose, redo, parallel look race), keeps Haiku alone, and surfaces other comparison troubles', { timeout: 120_000 }, async () => {
  const UNASKED_LIGHT = '{"answers": [{"q": "wish", "see": "ok", "grade": "fine"}, {"q": "words", "see": "ok", "grade": "fine"}, {"q": "same", "see": "Background slightly warmer.", "grade": "back", "unasked": true}]}';
  const INJECTED_DOUBT = '{"answers": [{"q": "wish", "see": "ok", "grade": "fine"}, {"q": "words", "see": "ok", "grade": "fine"}, {"q": "light", "see": "INJECTED_DOUBT_FROM_LOOK_1", "grade": "back"}]}';
  const unchangedBlock = `\`\`\`python\nimg = cg.open('mug.jpg').copy()\ncg.finish(img, 'Unchanged.')\n\`\`\``;
  const haikuDeps: KeyDeps = {
    address: 'http://127.0.0.1:9', lanes: new Lanes(), wait: () => Promise.resolve(),
    fetch: () => Promise.resolve(new Response([
      { type: 'message_start', message: { usage: { input_tokens: 100, output_tokens: 100 } } },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: block(200) } },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: {} },
      { type: 'message_stop' },
    ].map(e => `data: ${JSON.stringify(e)}\n\n`).join(''))),
  };

  const makeAgy = (name: string, onPrompt: string) => {
    const file = join(desk, name);
    writeFileSync(file, `#!/usr/bin/env node
'use strict';
const readline = require('node:readline');
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
${STDERR_REPORT_HELPER}
let systemAppend = '';
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') { report({ init: 1 }); send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }); }
  else if (msg.method === 'session/new') { systemAppend = msg.params._meta?.antigravity?.systemPrompt?.append ?? ''; send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's1', configOptions: [] } }); }
  else if (msg.method === 'session/set_model') send({ jsonrpc: '2.0', id: msg.id, result: { modelId: 'gemini-helium-low' } });
  else if (msg.method === 'session/prompt') { ${onPrompt} }
});
`, { mode: 0o755 });
    chmodSync(file, 0o755);
    return agyCallOptions(file);
  };

  // 1. choose() tool-attempted: discards Helium's result and all agy eye doubts, keeps Haiku alone, and tells the person.
  {
    const { options } = makeAgy('agy-choose-tool', `
      const txt = msg.params.prompt.filter(p => p.type === 'text').map(p => p.text).join('\\n');
      const isCompare = txt.includes('RESULT 1') && txt.includes('RESULT 2');
      const isEye = systemAppend.startsWith('You check');
      const n = Number(process.env.LOGNAME || '0');
      if (isCompare) {
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 'c-choose', name: 'run_command' } } });
        setTimeout(() => {}, 10000);
        return;
      }
      const text = isEye ? (n < 2 ? ${JSON.stringify(DOUBT)} : ${JSON.stringify(UNASKED_LIGHT)}) : ${JSON.stringify(block(160))};
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
    `);
    const { hands, here, rows, said } = standIn({
      photos: 1, hasAgyCommand: () => true,
      askerFor: (_w, _m, at, p, e) => planAsker(at, p, e),
      relayAsker: (_to, most, at, effort, purse) => keyAsker(RELAY_KEY, most, haikuDeps, at, effort, purse),
      agyAsker: (at) => agyHeliumAsker(at, options),
    });
    try {
      await askPython({ ...asPython('--start', 'haiku', '--helium', 'agy'), mostUsd: 0.05 }, hands);
      const row = rows.at(-1) as { ladder: string; doubts: string[] };
      const rec = JSON.parse(readFileSync(row.ladder, 'utf8')) as { lost: string | null; from: string | null; steps: { model: string; files: string[]; doubts: string[] }[] };
      expect(rec.lost).toBe('Helium tried to use a tool, so it was stopped and its answer was thrown away; no other model takes its place.');
      expect(rec.from).toBe('haiku');
      expect(rec.steps.find(s => s.model === 'helium')?.files).toEqual([]);
      expect(row.doubts.some(d => d.includes('It is too pale.'))).toBe(false);
      expect(row.doubts.some(d => d.includes('Background slightly warmer.'))).toBe(false);
      expect(said.some(l => /tried to use a tool/i.test(l))).toBe(true);
    } finally { rmSync(here, { recursive: true, force: true }); }
  }

  // 2. choose() other lasting trouble (plan-used-up) is NOT swallowed: recorded in ladder.lost and told to the person.
  {
    const { options } = makeAgy('agy-choose-quota', `
      const txt = msg.params.prompt.filter(p => p.type === 'text').map(p => p.text).join('\\n');
      const isCompare = txt.includes('RESULT 1') && txt.includes('RESULT 2');
      const isEye = systemAppend.startsWith('You check');
      const n = Number(process.env.LOGNAME || '0');
      if (isCompare) {
        send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'RESOURCE_EXHAUSTED: usage limit reached' } });
        return;
      }
      const text = isEye ? (n < 2 ? ${JSON.stringify(DOUBT)} : ${JSON.stringify(UNASKED_LIGHT)}) : ${JSON.stringify(block(160))};
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
    `);
    const { hands, here, rows, said } = standIn({
      photos: 1, hasAgyCommand: () => true,
      askerFor: (_w, _m, at, p, e) => planAsker(at, p, e),
      relayAsker: (_to, most, at, effort, purse) => keyAsker(RELAY_KEY, most, haikuDeps, at, effort, purse),
      agyAsker: (at) => agyHeliumAsker(at, options),
    });
    try {
      await askPython({ ...asPython('--start', 'haiku', '--helium', 'agy'), mostUsd: 0.05 }, hands);
      const { ladder } = rows.at(-1) as { ladder: string };
      const rec = JSON.parse(readFileSync(ladder, 'utf8')) as { lost: string | null };
      expect(rec.lost).toMatch(/your Gemini plan is used up for now\. No other model takes its place/u);
      expect(said.some(l => /your Gemini plan is used up for now/u.test(l))).toBe(true);
    } finally { rmSync(here, { recursive: true, force: true }); }
  }

  // 3. Helium redo turn-2 tool-attempted discards turn-1 best and saves nothing.
  {
    const { options } = makeAgy('agy-redo-tool', `
      const n = Number(process.env.LOGNAME || '0');
      if (n === 0) {
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ${JSON.stringify(unchangedBlock)} } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      } else {
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 'redo-tool', name: 'run_command' } } });
        setTimeout(() => {}, 10000);
      }
    `);
    const { hands, here, rows, said } = standIn({
      photos: 1, hasAgyCommand: () => true,
      askerFor: (_w, _m, at, p, e) => planAsker(at, p, e),
      agyAsker: (at) => agyHeliumAsker(at, options),
    });
    try {
      const counts = await askPython({ ...asPython('--start', 'helium', '--helium', 'agy'), relay: null, mostUsd: 0.05 }, hands);
      const { ladder } = rows.at(-1) as { ladder: string };
      const rec = JSON.parse(readFileSync(ladder, 'utf8')) as { lost: string | null; from: string | null; end: string };
      expect(counts).toEqual({ good: 0, check: 0, left: 1 });
      expect(rec.from).toBeNull();
      expect(rec.end).toBe('refused');
      expect(rec.lost).toMatch(/tried to use a tool/u);
      expect(said.filter(l => l.startsWith('Saved:'))).toEqual([]);
    } finally { rmSync(here, { recursive: true, force: true }); }
  }

  // 4. Parallel look() race: Look #1 returns doubt fast, Look #2 emits tool_call -> Look #1 text discarded, Haiku stays.
  {
    const { options } = makeAgy('agy-look-race', `
      const n = Number(process.env.LOGNAME || '0');
      if (n === 0) {
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ${JSON.stringify(INJECTED_DOUBT)} } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      } else {
        setTimeout(() => {
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 'look2-tool' } } });
        }, 120);
        setTimeout(() => {}, 10000);
      }
    `);
    const { hands, here, rows } = standIn({
      photos: 1, hasAgyCommand: () => true,
      askerFor: (_w, _m, at, p, e) => planAsker(at, p, e),
      relayAsker: (_to, most, at, effort, purse) => keyAsker(RELAY_KEY, most, haikuDeps, at, effort, purse),
      agyAsker: (at) => agyHeliumAsker(at, options),
    });
    try {
      await askPython({ ...asPython('--start', 'haiku', '--helium', 'agy'), mostUsd: 0.05 }, hands);
      const row = rows.at(-1) as { ladder: string; doubts: string[] };
      const rec = JSON.parse(readFileSync(row.ladder, 'utf8')) as { lost: string | null; from: string | null };
      expect(rec.from).toBe('haiku');
      expect(rec.lost).toMatch(/tried to use a tool/u);
      expect(row.doubts.some(d => d.includes('INJECTED_DOUBT_FROM_LOOK_1'))).toBe(false);
    } finally { rmSync(here, { recursive: true, force: true }); }
  }

  // 5. agyHeliumAsker maps stopReason: 'tool_use' and non-JSON stdout to lasting 'tool-attempted' and never retries.
  {
    const { options, records } = makeAgy('agy-stop-tool-use', `
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'tool_use' } });
    `);
    const asker = agyHeliumAsker(desk, options);
    const sig = new AbortController().signal;
    await expect(asker.ask({ for: 'desk', model: 'large', page: '', words: 'first', pictures: [] }, sig)).rejects.toThrow(/tried to use a tool/u);
    await expect(asker.ask({ for: 'desk', model: 'large', page: '', words: 'second', pictures: [] }, sig)).rejects.toThrow(/tried to use a tool/u);
    expect(asker.trouble()).toBe('tool-attempted');
    expect(records).toHaveLength(1);
  }

  // 6. Causal taint across downstream Opus step and more[] notes: Haiku makes Result 1 -> agy looker doubts -> Helium refuses without code -> Opus runs after Helium -> agy looker emits tool_call -> Opus result & Helium more[] note are discarded, only Haiku stands.
  {
    const claudeBin = join(desk, 'claude-causal-1');
    mkdirSync(claudeBin, { recursive: true });
    writeFileSync(join(claudeBin, 'opus-answer.json'), `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: block(120), total_cost_usd: 0.02 })}\n`);
    writeFileSync(join(claudeBin, 'claude'), `#!/bin/sh\ncat > /dev/null\ncat "${claudeBin}/opus-answer.json"\n`, { mode: 0o755 });
    chmodSync(join(claudeBin, 'claude'), 0o755);
    const prevPath = process.env.PATH ?? '';
    vi.stubEnv('PATH', `${claudeBin}${delimiter}${prevPath}`);
    try {
      const { options } = makeAgy('agy-causal-opus', `
        const isEye = systemAppend.startsWith('You check');
        const n = Number(process.env.LOGNAME || '0');
        if (isEye && n < 2) {
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ${JSON.stringify(DOUBT)} } } } });
          send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
        } else if (!isEye) {
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'I refuse without code.' } } } });
          send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
        } else {
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 'opus-look-tool', name: 'run_command' } } });
          setTimeout(() => {}, 10000);
        }
      `);
      const { hands, here, rows } = standIn({
        photos: 1, hasAgyCommand: () => true,
        askerFor: (_w, _m, at, p, e) => planAsker(at, p, e),
        relayAsker: (_to, most, at, effort, purse) => keyAsker(RELAY_KEY, most, haikuDeps, at, effort, purse),
        agyAsker: (at) => agyHeliumAsker(at, options),
      });
      try {
        await askPython({ ...asPython('--start', 'haiku', '--helium', 'agy'), mostUsd: 0.05 }, hands);
        const row = rows.at(-1) as { ladder: string; doubts: string[] };
        const rec = JSON.parse(readFileSync(row.ladder, 'utf8')) as { from: string | null; lost: string | null; steps: { model: string; end: string; files: string[] }[] };
        expect(rec.from).toBe('haiku');
        expect(rec.lost).toMatch(/tried to use a tool/u);
        expect(rec.steps.find(s => s.model === 'helium')).toMatchObject({ end: 'lost', files: [] });
        expect(rec.steps.find(s => s.model === 'opus')).toMatchObject({ end: 'lost', files: [] });
        expect(row.doubts.some(d => d.includes('Helium was asked after that'))).toBe(false);
      } finally { rmSync(here, { recursive: true, force: true }); }
    } finally { vi.stubEnv('PATH', prevPath); }
  }

  // 7. Causal taint inside oneGo when agy looker drives a kept Opus redo and then emits tool_call on redo #2 -> Opus redo discarded and go.json redos scrubbed.
  {
    const claudeBin = join(desk, 'claude-causal-2');
    mkdirSync(claudeBin, { recursive: true });
    const countFile = join(desk, 'opus-redo-count.txt');
    const flatBlock = (by: number, label: string) => `\`\`\`python\nimg = cg.open('mug.jpg').copy()\nimg[:90, :, :3] = ${by}\ncg.finish(img, '${label}')\n\`\`\``;
    const patternedBlock = `\`\`\`python\nimg = cg.open('mug.jpg').copy()\nimg[:90:2, ::2, :3] = 40\nimg[1:90:2, 1::2, :3] = 240\ncg.finish(img, 'OPUS_REDO1_OBEYED_AGY')\n\`\`\``;
    writeFileSync(join(claudeBin, 'claude'), `#!/usr/bin/env node
const fs = require('node:fs');
fs.readFileSync(0, 'utf8');
const n = fs.existsSync(${JSON.stringify(countFile)}) ? Number(fs.readFileSync(${JSON.stringify(countFile)}, 'utf8')) : 0;
fs.writeFileSync(${JSON.stringify(countFile)}, String(n + 1));
const code = n === 0
  ? ${JSON.stringify(flatBlock(200, 'OPUS_CLEAN_TURN1'))}
  : n === 1
    ? ${JSON.stringify(patternedBlock)}
    : ${JSON.stringify(flatBlock(10, 'OPUS_REDO2'))};
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: code, total_cost_usd: 0.02 }));
`, { mode: 0o755 });
    chmodSync(join(claudeBin, 'claude'), 0o755);
    const prevPath = process.env.PATH ?? '';
    vi.stubEnv('PATH', `${claudeBin}${delimiter}${prevPath}`);
    try {
      const LOOK_1 = '{"answers": [{"q": "wish", "see": "ok", "grade": "fine"}, {"q": "words", "see": "ok", "grade": "fine"}, {"q": "light", "see": "TAINTED_AGY_DIRECTIVE_1", "grade": "back", "stage": 1}, {"q": "edge", "see": "TAINTED_AGY_DIRECTIVE_2", "grade": "back", "stage": 1}]}';
      const LOOK_2 = '{"answers": [{"q": "wish", "see": "ok", "grade": "fine"}, {"q": "words", "see": "ok", "grade": "fine"}, {"q": "edge", "see": "TAINTED_AGY_DIRECTIVE_2", "grade": "back", "stage": 1}]}';
      const { options } = makeAgy('agy-causal-redo', `
        const txt = msg.params.prompt.filter(p => p.type === 'text').map(p => p.text).join('\\n');
        const imgs = msg.params.prompt.filter(p => p.type === 'image').map(p => p.data);
        const isCompare = txt.includes('The fault:');
        const n = Number(process.env.LOGNAME || '0');
        let text;
        if (n < 2) {
          text = ${JSON.stringify(LOOK_1)};
        } else if (isCompare && n < 6) {
          // Patterned Redo #1 compresses larger than flat Turn #1, so both compare orders deterministically pick Redo #1.
          const pick = imgs[0].length > imgs[1].length ? 1 : 2;
          text = JSON.stringify({ place: pick, whole: pick });
        } else if (n < 6) {
          text = ${JSON.stringify(LOOK_2)};
        } else {
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 'redo2-tool', name: 'run_command' } } });
          setTimeout(() => {}, 10000);
          return;
        }
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      `);
      const { hands, here, rows, said } = standIn({
        photos: 1, hasAgyCommand: () => true,
        askerFor: (_w, _m, at, p, e) => planAsker(at, p, e),
        agyAsker: (at) => agyHeliumAsker(at, options),
      });
      try {
        const counts = await askPython({ ...asPython('--start', 'opus', '--looker', 'helium', '--helium', 'agy'), relay: null, mostUsd: 0.05 }, hands);
        const row = rows.at(-1) as { ladder: string; note: string; doubts: string[]; record: string };
        const rec = JSON.parse(readFileSync(row.ladder, 'utf8')) as { from: string | null; lost: string | null };
        const goRec = JSON.parse(readFileSync(join(row.record, 'go.json'), 'utf8')) as { redos: unknown[]; findings: unknown[] };
        expect(counts).toEqual({ good: 0, check: 0, left: 1 });
        expect(rec.from).toBeNull();
        expect(rec.lost).toMatch(/tried to use a tool/u);
        expect(row.note).not.toContain('OPUS_REDO1_OBEYED_AGY');
        expect(said.filter(l => l.startsWith('Saved:'))).toEqual([]);
        expect(goRec.redos).toEqual([]);
        expect(row.doubts.some(d => d.includes('TAINTED_AGY_DIRECTIVE'))).toBe(false);
      } finally { rmSync(here, { recursive: true, force: true }); }
    } finally { vi.stubEnv('PATH', prevPath); }
  }
});

it.runIf(canTestDesk())('starts at Helium instead of Opus when Haiku cannot classify a wish, and stops if Haiku’s key fails', { timeout: 90_000 }, async () => {
  writeFileSync(join(desk, 'answer.json'), `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: block(120), total_cost_usd: 0.04 })}\n`);
  writeFileSync(join(desk, 'claude'), `#!/bin/sh\ncat > /dev/null\necho "$@" >> "${desk}/asked.txt"\ncat "${desk}/answer.json"\n`);
  chmodSync(join(desk, 'claude'), 0o755);

  // 1. Haiku answers neither "easy" nor "hard" -> Helium runs next, Opus is not called.
  const askedGoogle: string[] = [], sent: number[] = [];
  const unsureHaiku: KeyDeps = {
    address: 'http://127.0.0.1:9', lanes: new Lanes(), wait: () => Promise.resolve(),
    fetch: () => {
      const events = [
        { type: 'message_start', message: { usage: { input_tokens: 100, output_tokens: 5 } } },
        { type: 'content_block_delta', delta: { type: 'text_delta', text: 'maybe' } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: {} },
        { type: 'message_stop' },
      ];
      return Promise.resolve(new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')));
    },
  };
  const okGoogle: KeyDeps = {
    address: 'http://127.0.0.1:9', lanes: new Lanes(), wait: () => Promise.resolve(),
    fetch: fakeGoogle(askedGoogle, sent, (body) => {
      const isEye = String(((body.systemInstruction as { parts: { text: string }[] } | undefined)?.parts[0]?.text) ?? '').startsWith('You check');
      return { text: isEye ? FINE : block(160), out: 120 };
    }),
  };
  const runUnsure = standIn({
    photos: 1, hasGoogleKey: () => true,
    askerFor: (w, m, at, p, e, purse) => (w === 'key' ? keyAsker('sk-ant-test-0000', m, unsureHaiku, at, e, purse) : planAsker(at, p, e)),
    googleAsker: (m, at, purse) => googleKeyAsker(GOOGLE_KEY, m, okGoogle, at, purse),
  });
  try {
    await askPython({ ...asPython('--ladder'), relay: null, mostUsd: 0.05 }, runUnsure.hands);
    const { ladder } = runUnsure.rows.at(-1) as { ladder: string };
    const rec = JSON.parse(readFileSync(ladder, 'utf8')) as { start: { model: string; by: string }; steps: { model: string; end: string }[]; from: string | null };
    expect(rec.start).toMatchObject({ model: 'helium', by: 'unsure' });
    // The yes was given to a sentence that names this case.
    expect(runUnsure.said.join('\n')).toMatch(/Haiku cannot say, Helium is asked first.*Google/u);
    expect(rec.steps.map(({ model, end }) => `${model}:${end}`)).toEqual(['helium:done']);
    expect(rec.from).toBe('helium');
    expect(existsSync(join(desk, 'asked.txt'))).toBe(false);
  } finally { rmSync(runUnsure.here, { recursive: true, force: true }); }

  // 2. Haiku fails hardOrEasy with 401 key-refused -> stops with Haiku's lost reason, calling neither Helium nor Opus.
  let googleCalledAfter401 = 0;
  const refusedHaiku: KeyDeps = { address: 'http://127.0.0.1:9', lanes: new Lanes(), wait: () => Promise.resolve(), fetch: () => Promise.resolve(new Response('unauth', { status: 401 })) };
  const countedGoogle: KeyDeps = { address: 'http://127.0.0.1:9', lanes: new Lanes(), wait: () => Promise.resolve(), fetch: () => { googleCalledAfter401 += 1; return Promise.resolve(new Response('unexpected', { status: 500 })); } };
  const runRefused = standIn({
    photos: 1, hasGoogleKey: () => true,
    askerFor: (w, m, at, p, e, purse) => (w === 'key' ? keyAsker('sk-ant-test-0000', m, refusedHaiku, at, e, purse) : planAsker(at, p, e)),
    googleAsker: (m, at, purse) => googleKeyAsker(GOOGLE_KEY, m, countedGoogle, at, purse),
  });
  try {
    expect(await askPython({ ...asPython('--ladder'), relay: null, mostUsd: 0.05 }, runRefused.hands)).toEqual({ good: 0, check: 0, left: 1 });
    const row = runRefused.rows.at(-1) as { end: string; note: string; ladder: string };
    const rec = JSON.parse(readFileSync(row.ladder, 'utf8')) as { steps: unknown[]; lost: string | null; from: string | null };
    expect(row.end).toBe('refused');
    expect(row.note).toMatch(/Haiku could not be asked: the API key was not accepted\. No other model takes its place\./u);
    expect(rec.steps).toEqual([]);
    expect(rec.from).toBeNull();
    expect(googleCalledAfter401).toBe(0);
    expect(existsSync(join(desk, 'asked.txt'))).toBe(false);
  } finally { rmSync(runRefused.here, { recursive: true, force: true }); }
});

it('knows a key of Claude and both kinds of Google’s, and takes no plain words for one', () => {
  const keys = ['sk-ant-test-0000', GOOGLE_KEY, `AQ.${'Ab0_'.repeat(8)}`];
  expect(keys.map(holdsKey)).toEqual([true, true, true]);
  expect(keys.map((key) => withoutKeys(`before ${key} after`))).toEqual(Array(3).fill('before [key] after'));
  expect(holdsKey('FAQ.about-our-long-lasting-lamps make the AQ. bigger')).toBe(false);
});
