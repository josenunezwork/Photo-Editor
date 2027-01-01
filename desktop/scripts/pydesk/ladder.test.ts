/** The ladder with stand-ins for the models. The runs use the real Python in its lock; skipped, or failing, as pyDesk.test.ts is. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { NoAnswer } from '@/lib/automation/askChain/types';
import type { HardOrEasy } from '@/lib/automation/askDesk/hardOrEasy';

import type { DeskTools } from './deskToolsPort';
import { climbLadder, type LadderAsk, type LadderRecord, type Rung } from './ladder';
import { canTestDesk, deskEnv } from './lockedPython';
import type { Question } from './resultEye';

const easy = (is: HardOrEasy['is'], by: HardOrEasy['by'] = 'model'): Promise<HardOrEasy> => Promise.resolve({ is, by, usd: 0.0001, ms: 400 });
const block = (code: string): string => `\`\`\`python\n${code}\n\`\`\``;

describe.runIf(canTestDesk()).concurrent('a wish on the ladder', { timeout: 90_000 }, () => {
  let home = '';
  const FINE = '{"answers": [{"q": "wish", "see": "all there", "grade": "fine"}]}', seen = (more: object): string => JSON.stringify({ answers: [{ q: 'light', see: 'The red is pale.', grade: 'back', at: [10, 20, 40, 60], stage: 1, ...more }] });
  /** Each model paints with a red of its own, so that a program and a picture say whose they are. */
  const paints = (by: number, end = "cg.finish(img, 'It is red.')"): string => `img = cg.open('cup.png').copy()\nmask = cg.cutout(img, box=(0, 0, 60, 80)).mask\nimg[mask > 0.5, 1:3] = ${by}\n${end}`;
  beforeAll(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'ladder-')));
    execFileSync(join(deskEnv(), 'bin/python'), ['-I', '-c', `from PIL import Image; one = Image.new('RGB', (120, 80), (250, 250, 250)); one.paste((190, 200, 210), (60, 0, 120, 80)); one.paste((190, 200, 210), (0, 78, 60, 80)); one.save('${join(home, 'cup.png')}'); two = Image.new('RGB', (120, 80), (190, 200, 210)); two.paste((250, 250, 250), (30, 15, 90, 65)); two.save('${join(home, 'inside.png')}')`]);
  });
  afterAll(() => { rmSync(home, { recursive: true, force: true }); });

  type Answer = string | Error | ((signal: AbortSignal) => Promise<string>);
  interface Told { readonly by: Rung; readonly question: Question }
  /** The look had to search for it. */
  const LIGHTLY = seen({ q: 'first', see: 'A thin rim.', grade: 'small' }), empty = (photo: string): string => block(`img = cg.open('${photo}').copy()\nimg[:, :, :3] = 200\ncg.finish(img, 'Red.')`), EMPTY = empty('cup.png');
  /** The cup on a new ground, which shows through where a piece of it is gone. */
  const onGreen = (gone: string): string => `cg.goals(['the cup is unchanged, on a plain ground'])\nimg = cg.open('inside.png').copy()\nmask = cg.cutout(img).mask\nimg[mask < 0.5, :3] = (40, 90, 60)\nimg[${gone}, :3] = (40, 90, 60)\ncg.finish(img, 'On green.')`;
  const PROGRAMS: Readonly<Record<Rung, Answer>> = { haiku: block(paints(90)), sonnet: block(paints(60)), opus: block(paints(30)) };
  const climb = async ({ looks = () => FINE, lost = {}, programs = {}, crash, photo = 'cup.png', ...more }: { readonly photo?: string; readonly programs?: Partial<Record<Rung, Answer>>; readonly crash?: string; readonly looks?: (picturesOf: Rung) => Answer; readonly lost?: Partial<Record<Rung | 'eye', string>> } & Partial<Pick<LadderAsk, 'looker' | 'signal' | 'start'>>) => {
    const asked: Told[] = [], folder = mkdtempSync(join(home, 'request-')), counts = { cuts: 0, closed: 0 };
    let writing: Rung = 'haiku';
    const cup = photo === 'cup.png' ? [0, 0, 60, 78] : [30, 15, 90, 65];
    const tools: DeskTools = { name: 'counting', close: () => { counts.closed += 1; }, find: () => Promise.resolve({ value: { things: [] }, masks: [] }), cutout: ({ height, width }) => { counts.cuts += 1; return Promise.resolve({ value: { box: cup, sure: true, why: '' }, masks: [Uint8Array.from({ length: width * height }, (_, p) => (p % width >= cup[0]! && p % width < cup[2]! && p >= width * cup[1]! && p < width * cup[3]! ? 255 : 0))] }); } };
    const say = async (by: Rung, question: Question, given: Answer, signal: AbortSignal): Promise<{ text: string; usd: number }> => { asked.push({ by, question }); const answer = typeof given === 'function' ? await given(signal) : given; return typeof answer === 'string' ? Promise.resolve({ text: answer, usd: by === 'haiku' ? 0.01 : 0 }) : Promise.reject(answer); };
    const { end, folder: at, ladder } = await climbLadder({
      wish: photo === 'cup.png' ? 'A warmer left half' : 'The cup on a plain green ground', photos: [join(home, photo)], folder, tools, signal: new AbortController().signal, looker: 'sonnet', start: easy('easy'), ...more,
      writerOf: (model) => { writing = model; return { lost: () => lost[model] ?? null, ask: (question, signal) => say(model, question, question.about === 'crash' ? crash ?? '' : { ...PROGRAMS, ...programs }[model], signal) }; },
      lookerOf: (model) => ({ lost: () => lost.eye ?? null, ask: (question, signal) => say(model, question, looks(writing), signal) }),
    });
    expect(JSON.parse(readFileSync(join(folder, 'ladder.json'), 'utf8')) as LadderRecord).toEqual(ladder);
    expect(counts.closed).toBe(1);
    const first = (model: Rung): string => asked.filter(({ by, question }) => by === model && question.about === 'program').map(({ question: { said } }) => said.map((one) => (typeof one === 'string' ? one : `[${one.jpeg.slice(folder.length)}]`)).join('\n'))[0] ?? '';
    return { asked, at, counts, end, first, ladder, folder, ups: ladder.steps.map(({ end: ended, model, up }) => [model, ended, up?.why ?? null]) };
  };

  it('ends with the small model where nothing speaks against its work, and goes on from what it made where something does', async () => {
    const fine = await climb({});
    expect([fine.end.end, fine.ups, fine.ladder.start, fine.ladder.from, fine.ladder.cents]).toEqual(['done', [['haiku', 'done', null]], { model: 'haiku', why: 'easy', by: 'model', seconds: 0.4, cents: 0.01 }, 'haiku', 1.01]);
    const { counts, end, first, ladder, ups } = await climb({ looks: (of) => (of === 'haiku' ? seen({}) : FINE) });
    expect([end.end, ups, ladder.from]).toEqual(['done', [['haiku', 'in doubt', ['look']], ['sonnet', 'done', null]], 'sonnet']);
    const told = first('sonnet');
    expect(told).toContain('img[mask > 0.5, 1:3] = 90');
    expect(told).toMatch(/What Haiku made:\nResult 1, all of it:\n\[\/1-haiku\/eye\/views\/[^\]]+\.jpg\]/u);
    expect(told).toContain('The red is pale. (at (10, 20, 40, 60) of the result)');
    expect(told).toContain('The wish:\nA warmer left half');
    // One for the facts of the photo and one for the first program: the second one has them out of the store.
    expect(counts.cuts).toBe((await climb({})).counts.cuts);
  });

  it('goes up once for each kind of trouble, never down and never twice to one model', async () => {
    const crash = await climb({ programs: { haiku: block('missing') }, crash: block('missing_too') });
    expect([crash.ups, crash.asked.filter(({ question }) => question.about === 'crash').length]).toEqual([[['haiku', 'refused', ['crash']], ['sonnet', 'done', null]], 1]);
    expect(crash.first('sonnet')).toMatch(/python\nmissing_too\n[^]*name 'missing_too' is not defined/u);
    const mended = await climb({ programs: { haiku: block('missing') }, crash: block(paints(90)) });
    expect(mended.ups).toEqual([['haiku', 'done', null]]);
    const why = async (given: Parameters<typeof climb>[0]): Promise<unknown> => (await climb(given)).ups;
    const [code, unasked, small, nothing, cut] = await Promise.all([
      why({ programs: { haiku: block("cg.finish(cg.open('cup.png'))") } }), why({ looks: (of) => (of === 'haiku' ? seen({ unasked: true }) : FINE) }),
      why({ looks: (of) => (of === 'haiku' ? LIGHTLY : FINE) }), why({ programs: { haiku: 'I cannot.' } }), why({ programs: { haiku: new NoAnswer('cut off') } }),
    ]);
    const then = (...first: unknown[]): unknown => [['haiku', ...first], ['sonnet', 'done', null]];
    expect([code, unasked, small, nothing, cut]).toEqual([then('in doubt', ['code']), then('in doubt', ['unasked']), then('in doubt', ['small']), then('refused', ['nothing']), then('refused', ['nothing'])]);
  });

  it('has the top redo its own work, and hands over what there is where the top makes nothing', async () => {
    const all = await climb({ looks: () => seen({}) });
    expect([all.ups, all.end.end, all.ladder.from, all.ladder.steps.map(({ redos }) => redos > 0)]).toEqual([[['haiku', 'in doubt', ['look']], ['sonnet', 'in doubt', ['look']], ['opus', 'in doubt', null]], 'in doubt', 'opus', [false, false, false]]);
    const none = await climb({ looks: () => seen({}), programs: { opus: 'I cannot.' } });
    expect([none.end.end, none.ladder.from, none.at.endsWith('2-sonnet'), none.end.doubts.at(-1)]).toEqual(['in doubt', 'sonnet', true, expect.stringMatching(/^Opus was asked after that and made nothing\./u)]);
  });

  it('hands over the best result of all steps with its doubt, and not the last one', async () => {
    const { at, end, first, ladder, ups } = await climb({ looks: (of) => (of === 'haiku' ? LIGHTLY : FINE), programs: { sonnet: EMPTY, opus: 'I cannot.' } });
    expect([ups.map(([model, , why]) => [model, why]), ladder.from, at.endsWith('1-haiku'), end.end]).toEqual([[['haiku', ['small']], ['sonnet', ['code']], ['opus', null]], 'haiku', true, 'in doubt']);
    expect(end.doubts).toEqual(['A thin rim.', expect.stringMatching(/^Sonnet was asked after that, and its result was worse: .*empty/u), expect.stringMatching(/^Opus was asked after that and made nothing\./u)]);
    // The top was given both: the best there was, and the last that was tried.
    expect(first('opus')).toMatch(/1:3\] = 90[^]*What Haiku made:[^]*A thin rim\.[^]*:3\] = 200[^]*What Sonnet made:/u);
    const top = await climb({ looks: (of) => (of === 'opus' ? FINE : seen({})), programs: { opus: EMPTY } });
    expect([top.ladder.from, top.end.end]).toEqual(['sonnet', 'in doubt']);
  });

  it('never hands over an empty picture where a smaller model left a small hole, nor five doubts where a larger one left that hole', async () => {
    const HOLE = block(onGreen('30:40, 50:60')), THIRD = block(onGreen('15:33, 30:90')), WHOLE = block(onGreen('0:1, 0:1'));
    const blank = await climb({ photo: 'inside.png', looks: () => seen({}), programs: { haiku: HOLE, sonnet: empty('inside.png'), opus: 'I cannot.' } });
    expect([blank.ups.map(([, , why]) => why), blank.ladder.from]).toEqual([[['code', 'look'], ['code', 'look'], null], 'haiku']);
    const FIVE = JSON.stringify({ answers: ['wish', 'edge', 'light', 'stands', 'whole'].map((q) => ({ q, see: `Bad ${q}.`, grade: 'back' })) }), hole = await climb({ photo: 'inside.png', looks: (of) => (of === 'haiku' ? FIVE : FINE), programs: { haiku: WHOLE, sonnet: HOLE, opus: 'I cannot.' } });
    expect([hole.ups.map(([, , why]) => why), hole.ladder.from]).toEqual([[['look'], ['code'], null], 'sonnet']);
    // How much is gone is counted, and comes from the check to here.
    const third = await climb({ photo: 'inside.png', looks: (of) => (of === 'haiku' ? FIVE : FINE), programs: { haiku: WHOLE, sonnet: THIRD, opus: 'I cannot.' } });
    expect([third.ups.map(([, , why]) => why), third.ladder.from]).toEqual([[['look'], ['code'], null], 'haiku']);
  });

  it('does not go to the top for a light doubt, and tells it', async () => {
    for (const [look, why] of [[LIGHTLY, 'A thin rim.'], [seen({ unasked: true }), 'The red is pale.']] as const) {
      const { end, ladder } = await climb({ looks: () => look });
      expect([ladder.steps.map(({ model }) => model), ladder.from, end.end, end.doubts]).toEqual([['haiku', 'sonnet'], 'sonnet', 'in doubt', [why]]);
    }
  });

  it('gives the top all there is from below where the step between made nothing', async () => {
    const [none, cut, crash] = await Promise.all([{ programs: { sonnet: 'I cannot.' } }, { programs: { sonnet: new NoAnswer('cut off') } }, { programs: { sonnet: block('missing') }, crash: block('missing_too') }].map((more) => climb({ ...more, looks: (of) => (of === 'haiku' ? seen({}) : FINE) })));
    for (const { first, ladder } of [none!, cut!, crash!]) {
      expect(first('opus')).toMatch(/1:3\] = 90[^]*What Haiku made:\nResult 1, all of it:\n\[\/1-haiku\/eye\/views\/[^\]]+\.jpg\][^]*The red is pale\. \(at \(10, 20, 40, 60\) of the result\)[^]*Sonnet/u);
      expect([ladder.steps.length, ladder.from]).toEqual([3, 'opus']);
    }
    expect(crash!.first('opus')).toMatch(/missing_too[^]*name 'missing_too' is not defined/u);
  });

  it('takes a question to the person, once, and to no other model', async () => {
    const ASKS = block("cg.ask('Which red?')"), first = await climb({ programs: { haiku: ASKS, sonnet: ASKS, opus: ASKS } });
    expect([first.ups, first.end.question, first.ladder.steps[0]!.question, first.asked.length]).toEqual([[['haiku', 'refused', null]], 'Which red?', 'Which red?', 1]);
    const later = await climb({ looks: () => seen({}), programs: { sonnet: ASKS } });
    expect([later.ups.length, later.ladder.from, later.end.end, later.end.question, later.end.doubts.at(-1)]).toEqual([2, 'haiku', 'in doubt', null, 'Sonnet was asked after that, and it asks: Which red?']);
  });

  it('hands over what there is when the time is over, and writes down the step that was cut off', async () => {
    const time = new AbortController(), stop = new AbortController(), hangs = (end: () => void) => (signal: AbortSignal): Promise<string> => new Promise((_, no) => { signal.addEventListener('abort', () => { no(signal.reason as Error); }); setTimeout(end, 50); });
    const late = await climb({ looks: () => seen({}), signal: AbortSignal.any([stop.signal, time.signal]), programs: { sonnet: hangs(() => { time.abort(new DOMException('over', 'TimeoutError')); }) } });
    expect([late.ups, late.ladder.from, late.ladder.end, late.end.files.length, late.end.doubts]).toEqual([[['haiku', 'in doubt', ['look']], ['sonnet', 'broke off', null]], 'haiku', 'in doubt', 1, ['The red is pale.', 'Sonnet was asked after that. The time was over before it had ended.']]);
    expect(late.ladder.steps[1]!.seconds).toBeGreaterThan(0);
    // The person's own Stop ends all.
    await expect(climb({ looks: () => seen({}), signal: stop.signal, programs: { sonnet: hangs(() => { stop.abort(new Error('Stopped.')); }) } })).rejects.toThrow('Stopped.');
  });

  it('closes its tools where it is stopped while it still asks whether the wish is hard', async () => {
    let closed = 0;
    const gone = (): never => { throw new Error('A model was asked.'); };
    await expect(climbLadder({ wish: 'A warmer left half', photos: [join(home, 'cup.png')], folder: mkdtempSync(join(home, 'request-')), tools: { name: 'none', close: () => { closed += 1; }, find: gone, cutout: gone }, signal: new AbortController().signal, looker: 'sonnet', start: Promise.reject(new Error('Stopped.')), writerOf: gone, lookerOf: gone })).rejects.toThrow('Stopped.');
    expect(closed).toBe(1);
  });

  it('begins a hard wish at the top, and any wish where it was told to', async () => {
    const hard = await climb({ start: easy('hard', 'unsure') }), said = await climb({ start: 'sonnet' });
    expect([hard.ups, hard.ladder.start.why, said.ups, said.ladder.start.why]).toEqual([[['opus', 'done', null]], 'hard', [['sonnet', 'done', null]], 'said']);
  });

  it('has the work of the small model looked at in questions of their own, which hold nothing of what it said of itself', async () => {
    for (const looker of ['sonnet', 'haiku'] as const) {
      const { asked, ladder } = await climb({ looker, programs: { haiku: block(paints(90, "cg.finish(img, 'Surely perfect.')")) } }), looks = asked.filter(({ question }) => question.to === 'eye');
      expect([looks.map(({ by }) => by), ladder.steps[0]!.answers]).toEqual([[looker, looker], { writer: 1, looks: 2, none: 0 }]);
      expect(JSON.stringify(looks.map(({ question }) => question))).not.toContain('Surely perfect');
    }
  });

  it('stops and says so where the way to a model is gone, and puts no other in its place', async () => {
    const first = await climb({ programs: { haiku: new NoAnswer('off') }, lost: { haiku: 'Haiku could not be asked.' } });
    expect([first.ups, first.end, first.asked.map(({ by }) => by)]).toEqual([[['haiku', 'lost', null]], { end: 'refused', files: [], note: 'Haiku could not be asked.', doubts: [], question: null }, ['haiku']]);
    const second = await climb({ looks: () => seen({}), programs: { sonnet: new NoAnswer('off') }, lost: { sonnet: 'Sonnet could not be asked.' } });
    expect([second.ladder.lost, second.ladder.from, second.end.end, second.end.doubts, second.ups.length]).toEqual(['Sonnet could not be asked.', 'haiku', 'in doubt', ['The red is pale.', 'Sonnet could not be asked.'], 2]);
    const eye = await climb({ looks: () => new NoAnswer('off'), lost: { eye: 'Sonnet could not be asked.' } });
    expect([eye.ups, eye.end.end, eye.end.doubts]).toEqual([[['haiku', 'in doubt', null]], 'in doubt', ['Nobody could look at the result.', 'Sonnet could not be asked.']]);
  });
});
