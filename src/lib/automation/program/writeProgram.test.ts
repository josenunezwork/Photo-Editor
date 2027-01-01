import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { KEY_WRITER } from '@/lib/automation/askWay/askByKey';
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import type { PlatformAiSection } from '@/lib/platform/host/platformHost';

import { promptFor } from './programTask';
import { askConnected, consentToWrite, nextOf, programWriters, writeProgram, type ProgramWriter } from './writeProgram';

const writer: ProgramWriter = { id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered', paidBy: 'plan' };
const sent: string[] = [];
const aiThatSays = (...replies: string[]) => ({
  run: vi.fn(async ({ prompt }: { prompt: string }) => { sent.push(prompt); return Promise.resolve({ ok: true, value: { text: replies[sent.length - 1] ?? replies.at(-1)! } }); }),
  cancel: vi.fn(async () => Promise.resolve({ ok: true, value: undefined })),
}) as unknown as PlatformAiSection;
const click = (isActive: boolean) => { vi.stubGlobal('navigator', { userActivation: { isActive } }); };
const answered: ProgramBoxOutcome = { results: [], printed: '', answer: { did: 'done', say: 'Done.', value: null } };
const wish = (ai: PlatformAiSection, run: (program: string) => Promise<ProgramBoxOutcome>, look: 'never' | 'always' = 'never', by = writer) => writeProgram({
  ask: askConnected(ai, consentToWrite(by, 'photo')), look, lookAt: ({ answer }) => Promise.resolve({ words: `It came out: ${String(answer?.say)}`, pictures: [] }), page: 'PAGE',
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

it('shows some of many large when its writer asks for their numbers, and takes that from the programs it has left', async () => {
  const lookLarge = vi.fn(() => Promise.resolve({ words: '', pictures: [{ jpeg: new Uint8Array(), width: 9, height: 9 }] })), run = vi.fn(() => Promise.resolve(answered)), given = [{ jpeg: new Uint8Array(), width: 1, height: 1 }];
  const ask = (...replies: string[]) => writeProgram({
    ask: askConnected(aiThatSays(...replies), consentToWrite(writer, 'photo', 'always')), look: 'always', lookAt: () => Promise.resolve({ words: 'Many.', pictures: [] }), lookLarge, page: 'PAGE',
    task: { words: 'All of them', about: 'a.psd', pictures: 1 }, pictures: given, run, onStep: () => undefined, signal: new AbortController().signal,
  });
  await expect(ask(block('one()'), 'LARGE 3, 17', 'KEEP')).resolves.toMatchObject({ program: 'one()' });
  expect(lookLarge.mock.calls).toEqual([[answered, [3, 17]]]);
  expect([run.mock.calls.length, sent.length]).toEqual([1, 3]);
  expect(sent[2]).toContain('You asked to see 3, 17 large');
  sent.length = 0;
  await expect(ask(block('one()'), 'LARGE 3')).resolves.toMatchObject({ program: 'one()' });
  expect(sent).toHaveLength(4);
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

it('lets a writer whose program only lacked its answer say one sentence, and writes nothing twice', async () => {
  const made: ProgramBoxOutcome = { answer: null, printed: '', results: [{ kind: 'picture', name: 'a-blue.jpg', width: 1, height: 1, bytes: new Uint8Array(4) } as never] };
  const run = vi.fn((program: string) => Promise.resolve(program.includes('answer(') ? { ...made, answer: answered.answer } : made));
  await expect(wish(aiThatSays(block('save()'), 'DONE It is blue, isn\u2019t it "now"?'), run)).resolves.toMatchObject({ outcome: { answer: { did: 'done' } } });
  expect(sent[1]).toContain('the word DONE');
  expect(run.mock.calls[1]![0]).toBe('save()\nanswer({say: "It is blue, isn\u2019t it \\"now\\"?", did: \'done\'});');
  // What made more than it was given has pictures for its own look among them, and one that stopped has nothing to keep.
  sent.length = 0;
  const two = vi.fn((program: string) => Promise.resolve(program === 'two()' ? answered : { ...made, results: [...made.results, ...made.results] }));
  await expect(wish(aiThatSays(block('save()'), 'DONE It is blue.', block('two()')), two)).resolves.toMatchObject({ program: 'two()' });
  expect(sent[1]).not.toContain('the word DONE');
});

it('gives the claude command the page before all else, the same one after a mistake', async () => {
  const systems: string[] = [], run = vi.fn((_: { system?: string; prompt: string }) => Promise.resolve({ ok: true, value: { text: 'KEEP' } })), ask = askConnected({ run, cancel: vi.fn() } as unknown as PlatformAiSection, consentToWrite(writer, 'photo'));
  const page = '`savePicture(`\n\n## Layers\n`copy()`', task = { words: 'Say # Your task', about: 'a.jpg: photo', pictures: 0 };
  for (const earlier of [[], [{ program: 'one()', happened: 'It stopped: No.', pictures: [] }]]) await ask(promptFor(page, task, earlier, 2), [], new AbortController().signal);
  for (const [{ prompt, system }] of run.mock.calls) { systems.push(system!); expect(prompt.startsWith('# Your task')).toBe(true); }
  expect(systems[0]).toMatch(/shop\.\n\n`savePicture\(`$/u);
  expect(systems[1]).toBe(systems[0]);
  expect(run.mock.calls[1]![0].prompt).toContain('There are these commands, too:\n## Layers\n`copy()`');
});

it('runs a program once more when the box broke down, before its writer is asked', async () => {
  const run = vi.fn(() => Promise.resolve(answered)).mockRejectedValueOnce(new ProgramBoxError('crashed'));
  await expect(wish(aiThatSays(block('one()')), run)).resolves.toMatchObject({ program: 'one()' });
  expect([sent.length, run.mock.calls.length]).toEqual([1, 2]);
});

it('has the next model write the last program, and the first again where the plan has no next one', async () => {
  const written = async (hasNext: boolean, by = writer): Promise<[string, (string | undefined)[]]> => {
    const models: (string | undefined)[] = [], ai = { cancel: vi.fn(), run: ({ model }: { model?: string }) => { models.push(model); return Promise.resolve(model === models[0] || hasNext ? { ok: true, value: { text: block(`${models.length.toString()}()`) } } : { ok: false, code: 'failed' }); } } as unknown as PlatformAiSection;
    const { program } = await wish(ai, (program) => (program === '1()' || program === '2()' ? Promise.reject(new ProgramBoxError('program', 'No.', 1, '')) : Promise.resolve(answered)), 'never', by);
    return [program, models];
  };
  const [first, next] = ['claude-sonnet-5-6', 'claude-opus-5-6'];
  expect(await written(true)).toEqual(['3()', [first, first, next]]);
  expect(await written(false)).toEqual(['4()', [first, first, next, first]]);
  // An account that is billed by use, or one the app cannot tell, has no next one.
  for (const paidBy of ['billed', undefined] as const) expect(await written(true, { ...writer, ...(paidBy ? { paidBy } : { paidBy: undefined }) } as ProgramWriter)).toEqual(['3()', [first, first, first]]);
});

it('lets only the chosen way write: nobody else steps in, and least of all the paid key', async () => {
  const ai = { list: () => Promise.resolve({ ok: true, value: { clis: [{ id: 'codex', version: '1' }, { id: 'claude', version: '1' }], local: [] } }) } as never;
  const who = async (chosen: 'plan' | 'key' | null, hasKey: boolean) => (await programWriters(ai, { state: () => Promise.resolve({ ok: true, value: { chosen, hasKey, hint: null } }) } as never)).map(({ id }) => id);
  expect([await who(null, true), await who('plan', true), await who('key', true), await who('key', false)]).toEqual([['claude', 'codex'], ['claude'], ['claude-key'], []]);
});

it('passes over a command that says nobody is signed in, asks it again before it does so, and keeps one that cannot say', async () => {
  const ai = { list: () => Promise.resolve({ ok: true, value: { clis: [{ id: 'claude', version: '1' }, { id: 'codex', version: '1' }], local: [{ id: 'ollama:one', label: 'one' }] } }) } as never;
  const reply = (claude: string, codex: string) => () => Promise.resolve({ ok: true, value: { clis: [{ id: 'claude', installed: true, signedIn: claude }, { id: 'codex', installed: true, signedIn: codex }] } });
  const who = async (list: unknown, refresh: unknown) => (await programWriters(ai, null, { list, refresh } as never)).map(({ id }) => id);
  expect(await who(reply('no', 'no'), reply('no', 'no'))).toEqual(['ollama:one']);
  expect(await who(reply('no', 'yes'), reply('yes', 'yes'))).toEqual(['claude', 'codex', 'ollama:one']);
  const again = vi.fn(reply('no', 'no'));
  expect(await who(reply('unknown', 'yes'), again)).toEqual(['claude', 'codex', 'ollama:one']);
  expect(again).not.toHaveBeenCalled();
  expect(await who(() => Promise.reject(new Error('gone')), again)).toEqual(['claude', 'codex', 'ollama:one']);
});

it('knows a next model only for a claude whose sign-in is a plan, asked anew each time; an older shell or another account has none', async () => {
  const ai = { list: () => Promise.resolve({ ok: true, value: { clis: [{ id: 'codex', version: '1' }, { id: 'claude', version: '1' }], local: [] } }) } as never, list = vi.fn();
  const next = async (reply: () => Promise<unknown>) => { list.mockImplementation(reply); return (await programWriters(ai, null, { list } as never)).map((one) => nextOf(one)?.name ?? null); };
  const paid = (paidBy?: string) => () => Promise.resolve({ ok: true, value: { clis: [{ id: 'claude', installed: true, signedIn: 'yes', ...(paidBy ? { paidBy } : {}) }] } });
  expect([await next(paid('plan')), await next(paid('billed')), await next(paid()), await next(() => Promise.resolve({ ok: false, code: 'bad-request' })), await next(() => Promise.reject(new Error('gone')))]).toEqual([['Claude Opus', null], [null, null], [null, null], [null, null], [null, null]]);
  expect(list.mock.calls.every(([asked]) => (asked as { signIns?: true }).signIns === true)).toBe(true);
  expect(nextOf(KEY_WRITER)).toBeUndefined();
});

it('says why codex was not asked when the person’s own notes would go along, and what they can do', async () => {
  const codex: ProgramWriter = { ...writer, id: 'codex', label: 'Codex' }, run = vi.fn(() => Promise.resolve(answered)), ai = { run: () => Promise.resolve({ ok: false, code: 'own-notes' }), cancel: () => Promise.resolve({ ok: true, value: null }) } as unknown as PlatformAiSection;
  await expect(wish(ai, run, 'never', codex)).rejects.toMatchObject({ code: 'failed', says: 'Codex was not asked, because your own AGENTS.md would be sent along; choose your Claude plan or an API key under Power in Preferences instead.' });
  expect(run).not.toHaveBeenCalled();
});
