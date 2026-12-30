import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import type { PlatformAiSection } from '@/lib/platform/host/platformHost';

import { askConnected, consentToWrite, writeProgram, type ProgramWriter } from './writeProgram';

const writer: ProgramWriter = { id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' };
const sent: string[] = [];
const aiThatSays = (...replies: string[]) => ({
  run: vi.fn(async ({ prompt }: { prompt: string }) => { sent.push(prompt); return Promise.resolve({ ok: true, value: { text: replies[sent.length - 1] ?? replies.at(-1)! } }); }),
  cancel: vi.fn(async () => Promise.resolve({ ok: true, value: undefined })),
}) as unknown as PlatformAiSection;
const click = (isActive: boolean) => { vi.stubGlobal('navigator', { userActivation: { isActive } }); };
const answered: ProgramBoxOutcome = { results: [], printed: '', answer: { did: 'done', say: 'Done.', value: null } };
const wish = (ai: PlatformAiSection, run: (program: string) => Promise<ProgramBoxOutcome>, look: 'never' | 'always' = 'never') => writeProgram({
  ask: askConnected(ai, consentToWrite(writer, 'photo')), look, lookAt: ({ answer }) => Promise.resolve({ words: `It came out: ${String(answer?.say)}`, pictures: [] }), page: 'PAGE',
  task: { words: 'Blue, please', about: 'a.jpg: photo', pictures: 0 }, pictures: [], run, onStep: () => undefined, signal: new AbortController().signal,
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

it('runs no answer that broke off in the middle, and tells its writer', async () => {
  const run = vi.fn(() => Promise.resolve(answered));
  await expect(wish(aiThatSays("```js\nconst a = await openFile('a.psd'); answer(", block('two()')), run)).resolves.toMatchObject({ program: 'two()' });
  expect(run.mock.calls).toEqual([['two()']]);
  expect(sent[1]).toContain('Nothing ran');
});

it('shows a writer its result where its gear says so, and gives the person only what it keeps', async () => {
  const says = (say: string) => Promise.resolve({ ...answered, answer: { ...answered.answer!, say } }), run = (program: string) => says(program);
  await expect(wish(aiThatSays(block('one()'), block('two()'), 'KEEP 1'), run, 'always')).resolves.toMatchObject({ program: 'one()' });
  expect(sent[1]).toContain('It came out: one()');
  sent.length = 0;
  const fails = vi.fn(run).mockImplementationOnce(run).mockRejectedValue(new ProgramBoxError('program', 'No.', 1, ''));
  await expect(wish(aiThatSays(block('one()')), fails, 'always')).rejects.toMatchObject({ code: 'not-kept' });
  expect(sent).toHaveLength(3);
  sent.length = 0;
  const later = vi.fn(run).mockImplementationOnce(run).mockImplementationOnce(run).mockRejectedValue(new ProgramBoxError('program', 'No.', 1, ''));
  await expect(wish(aiThatSays(block('one()'), block('two()'), block('three()')), later, 'always')).rejects.toMatchObject({ code: 'not-kept' });
  sent.length = 0;
  await expect(wish(aiThatSays(block('one()'), block('two()'), block('three()'), 'Hm.'), run, 'always')).resolves.toMatchObject({ program: 'three()', doubts: [expect.stringMatching(/did not say/u)] });
});

it('goes back once when our own code finds a sign, also where nobody looks, and keeps the first result when the mend fails', async () => {
  const says = (say: string) => Promise.resolve({ ...answered, answer: { ...answered.answer!, say } }), look = (words: string) => ({ lookAt: () => Promise.resolve({ words, pictures: [] }) });
  const ask = (...replies: string[]) => writeProgram({
    ask: askConnected(aiThatSays(...replies), consentToWrite(writer, 'photo')), look: 'never', ...look('new.psd, new\nCareful: of 3 layers new.psd has 1 left.'), page: 'PAGE', task: { words: 'Blue, please', about: 'a.psd', pictures: 0 }, pictures: [],
    run: program => (program === 'bad()' ? Promise.reject(new ProgramBoxError('program', 'No.', 1, '')) : says(program)), onStep: () => undefined, signal: new AbortController().signal,
  });
  await expect(ask(block('one()'), 'KEEP')).resolves.toMatchObject({ program: 'one()', doubts: [] });
  expect(sent[1]).toContain('Careful: of 3 layers');
  sent.length = 0;
  await expect(ask(block('one()'), block('two()'))).resolves.toMatchObject({ program: 'two()', doubts: ['Of 3 layers new.psd has 1 left.'] });
  expect(sent).toHaveLength(2);
  sent.length = 0;
  await expect(ask(block('bad()'), block('bad()'), block('one()'), block('bad()'))).resolves.toMatchObject({ program: 'one()', doubts: ['Of 3 layers new.psd has 1 left.'] });
  expect(sent).toHaveLength(4);
});

it('hears only its own answer while it is written, and nothing after Stop', async () => {
  const heard: string[] = [], stop = new AbortController();
  let tell: (piece: { runId: string; text: string }) => void = () => undefined, isDeaf = false;
  const ai = {
    onWrote: (listener: typeof tell) => { tell = listener; return () => { isDeaf = true; }; }, cancel: async () => Promise.resolve({ ok: true, value: null }),
    run: async ({ pieces, runId }: { runId: string; pieces?: true }) => { expect(pieces).toBe(true); tell({ runId, text: 'one' }); tell({ runId: 'another', text: 'two' }); stop.abort(); tell({ runId, text: 'three' }); return Promise.resolve({ ok: true, value: { text: 'one three' } }); },
  } as unknown as PlatformAiSection;
  await expect(askConnected(ai, consentToWrite(writer, 'photo'), piece => heard.push(piece))('words', [], stop.signal)).rejects.toMatchObject({ code: 'cancelled' });
  expect([heard, isDeaf]).toEqual([['one'], true]);
});

it('says so when our own look at a result did not work, instead of calling it sound', async () => {
  const { doubts } = await writeProgram({
    ask: askConnected(aiThatSays(block('one()')), consentToWrite(writer, 'photo')), look: 'never', lookAt: () => Promise.reject(new ProgramBoxError('memory')), page: 'PAGE', task: { words: 'Blue, please', about: 'a.psd', pictures: 0 }, pictures: [],
    run: () => Promise.resolve(answered), onStep: () => undefined, signal: new AbortController().signal,
  });
  expect(doubts).toEqual([expect.stringMatching(/could not be compared/u)]);
});

it('says that there is no internet: at once when the command knows it, and within 15 seconds when only this Mac does', async () => {
  const knows = { run: () => Promise.resolve({ ok: false, code: 'offline' }), cancel: () => Promise.resolve({ ok: true, value: undefined }) } as unknown as PlatformAiSection;
  await expect(askConnected(knows, consentToWrite(writer, 'photo'))('words', [], new AbortController().signal)).rejects.toMatchObject({ code: 'offline' });
  vi.useFakeTimers();
  try {
    let end: (reply: object) => void = () => undefined;
    const silent = { run: () => new Promise((done) => { end = done; }), cancel: () => { end({ ok: false, code: 'cancelled' }); return Promise.resolve({ ok: true, value: undefined }); } } as unknown as PlatformAiSection;
    vi.stubGlobal('navigator', { userActivation: { isActive: true }, onLine: false });
    const asked = askConnected(silent, consentToWrite({ ...writer, id: 'agy' }, 'photo'))('words', [], new AbortController().signal).catch((error: { code?: string }) => error.code);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await Promise.race([asked, Promise.resolve('still waiting')])).toBe('offline');
  } finally { vi.useRealTimers(); }
});

it('has the next model write the last program, and the first again where the plan has no next one', async () => {
  const written = async (hasNext: boolean): Promise<[string, (string | undefined)[]]> => {
    const models: (string | undefined)[] = [], ai = { cancel: vi.fn(), run: ({ model }: { model?: string }) => { models.push(model); return Promise.resolve(model === models[0] || hasNext ? { ok: true, value: { text: block(`${models.length.toString()}()`) } } : { ok: false, code: 'failed' }); } } as unknown as PlatformAiSection;
    const { program } = await wish(ai, (program) => (program === '1()' || program === '2()' ? Promise.reject(new ProgramBoxError('program', 'No.', 1, '')) : Promise.resolve(answered)));
    return [program, models];
  };
  const [first, next] = ['claude-sonnet-5-6', 'claude-opus-5-6'];
  expect(await written(true)).toEqual(['3()', [first, first, next]]);
  expect(await written(false)).toEqual(['4()', [first, first, next, first]]);
});
