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
    execFileSync(join(deskEnv(), 'bin/python'), ['-I', '-c', `from PIL import Image; one = Image.new('RGB', (120, 80), (250, 250, 250)); one.paste((190, 200, 210), (60, 0, 120, 80)); one.paste((190, 200, 210), (0, 78, 60, 80)); one.save('${join(home, 'cup.png')}')`]);
  });
  afterAll(() => { rmSync(home, { recursive: true, force: true }); });

  type Answer = string | Error;
  interface Told { readonly by: Rung; readonly question: Question }
  const PROGRAMS: Readonly<Record<Rung, Answer>> = { haiku: block(paints(90)), sonnet: block(paints(60)), opus: block(paints(30)) };
  const climb = async ({ looks = () => FINE, lost = {}, programs = {}, crash, ...more }: { readonly programs?: Partial<Record<Rung, Answer>>; readonly crash?: string; readonly looks?: (picturesOf: Rung) => Answer; readonly lost?: Partial<Record<Rung | 'eye', string>> } & Partial<Pick<LadderAsk, 'looker' | 'start'>>) => {
    const asked: Told[] = [], folder = mkdtempSync(join(home, 'request-')), counts = { cuts: 0, closed: 0 };
    let writing: Rung = 'haiku';
    const tools: DeskTools = { name: 'counting', close: () => { counts.closed += 1; }, find: () => Promise.resolve({ value: { things: [] }, masks: [] }), cutout: ({ height, width }) => { counts.cuts += 1; return Promise.resolve({ value: { box: [0, 0, width / 2, height], sure: true, why: '' }, masks: [Uint8Array.from({ length: width * height }, (_, p) => (p % width < width / 2 && p < width * (height - 2) ? 255 : 0))] }); } };
    const say = (by: Rung, question: Question, answer: Answer): Promise<{ text: string; usd: number }> => { asked.push({ by, question }); return typeof answer === 'string' ? Promise.resolve({ text: answer, usd: by === 'haiku' ? 0.01 : 0 }) : Promise.reject(answer); };
    const { end, folder: at, ladder } = await climbLadder({
      wish: 'A warmer left half', photos: [join(home, 'cup.png')], folder, tools, signal: new AbortController().signal, looker: 'sonnet', start: easy('easy'), ...more,
      writerOf: (model) => { writing = model; return { lost: () => lost[model] ?? null, ask: (question) => say(model, question, question.about === 'crash' ? crash ?? '' : { ...PROGRAMS, ...programs }[model]) }; },
      lookerOf: (model) => ({ lost: () => lost.eye ?? null, ask: (question) => say(model, question, looks(writing)) }),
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
    expect(told).toMatch(/What it made:\nResult 1, all of it:\n\[\/1-haiku\/eye\/views\/[^\]]+\.jpg\]/u);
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
    const [code, unasked, refusal, nothing, cut] = await Promise.all([
      why({ programs: { haiku: block("cg.finish(cg.open('cup.png'))") } }), why({ looks: (of) => (of === 'haiku' ? seen({ unasked: true }) : FINE) }),
      why({ programs: { haiku: block("cg.ask('Which red?')") } }), why({ programs: { haiku: 'I cannot.' } }), why({ programs: { haiku: new NoAnswer('cut off') } }),
    ]);
    const then = (...first: unknown[]): unknown => [['haiku', ...first], ['sonnet', 'done', null]];
    expect([code, unasked, refusal, nothing, cut]).toEqual([then('in doubt', ['code']), then('in doubt', ['unasked']), then('refused', ['refusal']), then('refused', ['nothing']), then('refused', ['nothing'])]);
  });

  it('has the top redo its own work, and hands over what there is where the top makes nothing', async () => {
    const all = await climb({ looks: () => seen({}) });
    expect([all.ups, all.end.end, all.ladder.from, all.ladder.steps.map(({ redos }) => redos > 0)]).toEqual([[['haiku', 'in doubt', ['look']], ['sonnet', 'in doubt', ['look']], ['opus', 'in doubt', null]], 'in doubt', 'opus', [false, false, false]]);
    const none = await climb({ looks: () => seen({}), programs: { opus: 'I cannot.' } });
    expect([none.end.end, none.ladder.from, none.at.endsWith('2-sonnet'), none.end.doubts.at(-1)]).toEqual(['in doubt', 'sonnet', true, expect.stringMatching(/^Opus was asked after that and made nothing\./u)]);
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
