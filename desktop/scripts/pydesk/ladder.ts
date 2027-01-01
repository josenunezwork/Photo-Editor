/**
 * A wish on a ladder of models: an easy one begins with the small model, a hard one at the top (hardOrEasy.ts). From the small one goes up what crashes
 * twice, fails a check or is doubted at all; to the top only what is more than a light doubt. Each larger one is given the programs, small pictures and
 * faults from below. Handed over is the best result of all steps, not the last. Each step is a run of its own (oneGo.ts) in a folder of its own; what the
 * slow tools gave is kept for all of them together. `ladder.json` beside these folders says how it went.
 */
import { mkdir, rename, symlink, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { NoAnswer } from '@/lib/automation/askChain/types';
import type { HardOrEasy } from '@/lib/automation/askDesk/hardOrEasy';

import type { DeskTools } from './deskToolsPort';
import { goInOneGo, placeSaid, type GoRecord, type OneGoAsk, type OneGoEnd } from './oneGo';
import type { AskModel, Finding, Said } from './resultEye';

/** From the small one to the top. */
export const RUNGS = ['haiku', 'sonnet', 'opus'] as const;
export type Rung = (typeof RUNGS)[number];
export type Looker = Exclude<Rung, 'opus'>;
const NAMES: Readonly<Record<Rung, string>> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus' };

/** `crash`: it stopped, and stopped again after it was mended. `nothing`: no program came. `code`: found by code. `look`: the look would send it back. The light ones: `small`: the look had to search for it. `unasked`: it saw only that something changed that nobody asked for. `tool`: a tool is not sure of its own work. */
export type StepUpWhy = 'crash' | 'nothing' | 'code' | 'look' | 'small' | 'unasked' | 'tool';
const LIGHT: ReadonlySet<StepUpWhy> = new Set<StepUpWhy>(['small', 'unasked', 'tool']);
export interface LadderStep {
  readonly model: Rung;
  /** Beside `ladder.json`. */
  readonly folder: string;
  readonly seconds: number;
  /** `none`: questions that had no answer. */
  readonly answers: { readonly writer: number; readonly looks: number; readonly none: number };
  /** Of money. What a plan answers costs none. */
  readonly cents: { readonly writer: number; readonly looks: number };
  /** What the plan's answers of this step would have cost by key, as the command counts it. */
  readonly planCents: number;
  readonly crashes: number;
  readonly redos: number;
  /** `lost`: the way to a model was gone. `broke off`: the time was over, the person stopped it, or the desk failed; `note` says which. */
  readonly end: OneGoEnd['end'] | 'lost' | 'broke off';
  /** From the folder of `ladder.json`. */
  readonly files: readonly string[];
  readonly note: string;
  readonly doubts: readonly string[];
  /** What it asked the person; the run ends there. */
  readonly question: string | null;
  /** Why the next larger model was asked, or null. */
  readonly up: { readonly why: readonly StepUpWhy[]; readonly said: readonly string[] } | null;
}
export interface LadderRecord {
  readonly is: 'creative-gates-ladder'; readonly version: 1;
  readonly wish: string;
  /** `by`: what told easy from hard (hardOrEasy.ts), or that the first model was named by hand. */
  readonly start: { readonly model: Rung; readonly why: 'easy' | 'hard' | 'said'; readonly by: HardOrEasy['by'] | 'hand'; readonly seconds: number; readonly cents: number };
  readonly looker: Looker;
  readonly steps: LadderStep[];
  /** Whose result was handed over: the best one, which need not be the last. */
  from: Rung | null;
  /** Null where the run did not come to its end. */
  end: OneGoEnd['end'] | null;
  /** Why a model could not be asked. None takes the place of another. */
  lost: string | null;
  seconds: number; cents: number; planCents: number;
}

/** One way to one model. `lost`: why it is gone, in a sentence, or null while it is there. */
export interface RungAsker { readonly ask: AskModel; readonly lost: () => string | null }
export interface LadderAsk extends Omit<OneGoAsk, 'ask' | 'before' | 'most'> {
  /** The first model, or whether the wish is hard, which may still be asked: a hard one begins at the top. */
  readonly start: Rung | Promise<HardOrEasy>;
  readonly looker: Looker;
  /** For the questions of a writer. Asked for only when it comes to that model. */
  readonly writerOf: (model: Rung) => RungAsker;
  readonly lookerOf: (model: Looker) => RungAsker;
  /** Over all plan answers so far. */
  readonly planUsd?: () => number;
}
export interface LadderRan {
  readonly end: OneGoEnd;
  /** Of the step whose result stands, but for `answers`: those are of all steps. */
  readonly record: Pick<GoRecord, 'answers' | 'program' | 'ran' | 'redos'>;
  /** Where that step lies. */
  readonly folder: string;
  readonly ladder: LadderRecord;
}

/** The time of the whole run is over, which is not the person's Stop. */
const isLate = ({ reason }: AbortSignal): boolean => reason instanceof DOMException && reason.name === 'TimeoutError';
type Ran = Awaited<ReturnType<typeof goInOneGo>>;
const cents = (usd: number): number => Math.round(usd * 1e6) / 1e4, inSeconds = (ms: number): number => Math.round(ms / 100) / 10;

const byWhy = ({ by, isUnasked, weight }: Finding): StepUpWhy => (by === 'code' ? 'code' : isUnasked ? 'unasked' : weight === 1 ? 'small' : 'look');
/** What speaks against a run, or null where nothing does. That nobody could look at it says nothing against its work: a larger model would not be seen either. A question is for the person, not for the next model. */
function againstRun({ end: { doubts, end, files, note, question }, made, record: { findings, ran } }: Ran): LadderStep['up'] {
  if (question !== null) return null;
  if (end === 'refused') { const trouble = ran.at(-1)?.why; return trouble ? { why: ['crash'], said: [note, trouble] } : { why: ['nothing'], said: [note] }; }
  const own = made?.ownDoubts ?? [], why = [...new Set([...findings.map(byWhy), ...(own.length ? ['tool' as const] : [])])];
  if (!why.length || !doubts.length) return null;
  return { why, said: [...findings.map((one) => `${one.why} (${placeSaid(one, files.length)})${one.mend ? ` ${one.mend}` : ''}${one.isUnasked ? ' It may follow from the wish, and then it is right.' : ''}`), ...own] };
}

/** Checks (glance.py) after which there is no result to speak of: nothing was changed, only an empty ground is left, the thing is lost. */
const RUINED: ReadonlySet<string> = new Set(['changed', 'not_empty', 'thing']);
/** How bad a result is, the heaviest first: what code is certain of, and after it the look. A result that was not seen, or not all of it, stands beside one that the look would send back. */
function badness({ end: { doubts }, made, record: { findings } }: Ran): readonly number[] {
  const code = findings.filter(({ by }) => by === 'code'), isHeavy = findings.some((one) => byWhy(one) === 'look') || doubts.length > findings.length + (made?.ownDoubts.length ?? 0);
  return [code.filter(({ id }) => RUINED.has(id)).length, code.length, isHeavy ? 2 : Number(doubts.length > 0)];
}
/** Of two that are equally bad the later one stands: it was made by a larger model that knew what was wrong. Two looks at both would tell more (twoTries.ts on its own branch), and take two more answers of the top. */
function isWorse(later: Ran, older: Ran): boolean { const now = badness(later), before = badness(older), at = now.findIndex((one, n) => one !== before[n]); return at >= 0 && now[at]! > before[at]!; }

/** The last code of each stage: a run that broke off keeps no program. */
const programOf = ({ program, ran }: Ran['record']): string => (program.length ? program : [...new Map(ran.map((one) => [one.stage, one])).values()]).map(({ code }) => code).join('\n');
/** One step as the next model hears of it. `ran`: null where no answer of it could be used. */
interface Below { readonly model: Rung; readonly ran: Ran | null; readonly at: string; readonly said: readonly string[] }
function toldOf({ at, model, ran, said }: Below): readonly Said[] {
  if (!ran) return [`A smaller model, ${NAMES[model]}, was asked for the wish below, and no answer of it could be used.`];
  const { made, record } = ran, program = programOf(record), last = record.ran.at(-1), left = made ? null : record.ran.findLast(({ picture }) => picture)?.picture;
  return [
    `A smaller model, ${NAMES[model]}, tried the wish below before you, and what came of it is not good enough.${program ? ` Its program:\n\`\`\`python\n${program}\n\`\`\`` : ''}${!made && last?.printed.trim() ? `\nIt printed:\n${last.printed.slice(-1500)}` : ''}`,
    ...(made?.shown.length ? [`What ${NAMES[model]} made:`, ...made.shown] : left ? [`What ${NAMES[model]} had in hand when it stopped, small:`, { jpeg: join(at, 'views', left) }] : []),
    `What was wrong with it:\n${said.map((one) => `- ${one}`).join('\n')}`,
  ];
}
/** The best result from below and the last try, which may be one: so a step that made nothing takes nothing from the next. */
const toldUp = (steps: readonly Below[]): readonly Said[] => (steps.length ? [...steps.flatMap(toldOf), 'Who looked can be mistaken: hold each of these against the photo and the wish. Keep of what was made what is right, change it, or throw it away and go another way; your answer is a whole program all the same. No name is in memory. What the slow tools gave for the same picture and the same words is kept and comes back at once.'] : []);

export async function climbLadder({ folder, looker, lookerOf, onStep = () => undefined, planUsd = () => 0, redoFor, start: wanted, tools: given, writerOf, ...asked }: LadderAsk): Promise<LadderRan> {
  const from = performance.now(), { signal } = asked;
  let record: LadderRecord | null = null, save = (): Promise<void> => Promise.resolve();
  try {
    const told = typeof wanted === 'string' ? null : await wanted, start = told ? (told.is === 'hard' ? 'opus' : 'haiku') : wanted as Rung, planFrom = planUsd(), answers: GoRecord['answers'][number][] = [];
    const own: LadderRecord = { is: 'creative-gates-ladder', version: 1, wish: asked.wish, start: { model: start, why: told?.is ?? 'said', by: told?.by ?? 'hand', seconds: inSeconds(told?.ms ?? 0), cents: cents(told?.usd ?? 0) }, looker, steps: [], from: null, end: null, lost: null, seconds: 0, cents: 0, planCents: 0 };
    record = own;
    // Each step closes what it is handed, and the next one still needs them.
    const tools: DeskTools = { ...given, close: () => undefined }, store = join(folder, 'store'), eye = lookerOf(looker), file = join(folder, 'ladder.json');
    await mkdir(store, { recursive: true });
    save = async () => {
      own.seconds = inSeconds(performance.now() - from);
      own.cents = cents(answers.reduce((sum, { usd }) => sum + usd, told?.usd ?? 0));
      own.planCents = cents(planUsd() - planFrom);
      // Never half a file, whatever ends this.
      await writeFile(`${file}.new`, `${JSON.stringify(own, null, 1)}\n`);
      await rename(`${file}.new`, file);
    };

    if (told && told.by !== 'words') onStep(told.by === 'model' ? `Haiku takes the wish for ${told.is === 'hard' ? 'a hard' : 'an easy'} one` : 'Nobody could say whether the wish is easy, so it is taken for a hard one');
    let best: (Below & { readonly ran: Ran }) | null = null, last: Below | null = null;
    /** What came of the steps after the best one, for the person. */
    const more: string[] = [];
    for (const model of RUNGS.slice(RUNGS.indexOf(start))) {
      const isTop = model === 'opus', name = `${own.steps.length + 1}-${model}`, stepFrom = performance.now(), stepPlan = planUsd(), first = answers.length, heard = { writer: 0, looks: 0 }, writer = writerOf(model), at = join(folder, name);
      const below: readonly Below[] = [best, last].filter((one, n, all): one is Below => one !== null && all.indexOf(one) === n), before = toldUp(below);
      await mkdir(at, { recursive: true });
      await symlink('../store', join(at, 'store'));
      onStep(`${NAMES[model]} takes the wish${before.length ? ', with what was made before and what was wrong with it' : ''}`);
      const ask: AskModel = async (question, stop) => {
        const isWriter = question.to === 'writer', asking = performance.now(), tell = (usd: number): void => { answers.push({ to: question.to, about: question.about, usd, ms: Math.round(performance.now() - asking) }); };
        try { const answer = await (isWriter ? writer : eye).ask(question, stop); heard[isWriter ? 'writer' : 'looks'] += 1; tell(answer.usd); return answer; } catch (error) { tell((error as { readonly usd?: number }).usd ?? 0); throw error; }
      };
      let ran: Ran | null = null, lost: string | null = null, against: LadderStep['up'] = null, broken: { readonly why: string; readonly error: unknown } | null = null;
      try {
        ran = await goInOneGo({ ...asked, folder: at, tools, ask, onStep, before, ...(isTop ? (redoFor ? { redoFor } : {}) : { most: { crashes: 1, redos: 0 } }) });
        lost = answers.slice(first).some(({ to }) => to === 'eye') && !heard.looks ? eye.lost() : null;
        against = againstRun(ran);
      } catch (error) {
        lost = signal.aborted ? null : writer.lost();
        if (signal.aborted) broken = { why: isLate(signal) ? 'The time was over before it had ended.' : 'Stopped.', error };
        else if (!lost && !(error instanceof NoAnswer)) broken = { why: 'Its run broke off.', error };
        else against = { why: ['nothing'], said: ['No answer of it could be used.'] };
      }
      const mine = answers.slice(first), sum = (to: 'writer' | 'eye'): number => cents(mine.reduce((all, one) => all + (one.to === to ? one.usd : 0), 0));
      // A light doubt may be none: the next larger model may see to it, the top is not asked for it.
      const goesUp = !isTop && !lost && !broken && against !== null && (model === 'haiku' || against.why.some((why) => !LIGHT.has(why)));
      own.steps.push({
        model, folder: name, seconds: inSeconds(performance.now() - stepFrom), answers: { ...heard, none: mine.length - heard.writer - heard.looks }, cents: { writer: sum('writer'), looks: sum('eye') }, planCents: cents(planUsd() - stepPlan),
        crashes: mine.filter(({ about }) => about === 'crash').length, redos: ran?.record.redos.length ?? 0, end: ran?.end.end ?? (broken ? 'broke off' : lost ? 'lost' : 'refused'), files: ran?.end.files.map((one) => relative(folder, one)) ?? [], note: ran?.end.note ?? broken?.why ?? '', doubts: ran?.end.doubts ?? [], question: ran?.end.question ?? null, up: goesUp ? against : null,
      });
      own.lost = lost;
      await save();
      // What a smaller one made is not lost with the time or with a desk that broke; the person's own Stop ends all.
      if (broken && (!best || (signal.aborted && !isLate(signal)))) throw broken.error;

      const now: Below = { model, ran, at, said: against?.said ?? [] };
      last = now;
      if (ran?.end.files.length && (!best || !isWorse(ran, best.ran))) { best = { ...now, ran }; last = best; more.length = 0; }
      else if (best) more.push(broken ? `${NAMES[model]} was asked after that. ${broken.why}` : ran?.end.question ? `${NAMES[model]} was asked after that, and it asks: ${ran.end.question}` : ran?.end.files.length ? `${NAMES[model]} was asked after that, and its result was worse: ${against?.said[0] ?? 'nobody could look at it.'}` : lost ? '' : `${NAMES[model]} was asked after that and made nothing. ${ran?.end.note ?? ''}`.trim());
      if (!goesUp || !against) break;
      onStep(`${NAMES[model]} is not enough: ${against.said[0]!.split('\n')[0]!}`);
    }

    const { at: where, ran = null } = best ?? last ?? { at: folder }, doubts = [...more, own.lost ?? ''].filter(Boolean);
    const made = ran?.end ?? { end: 'refused', files: [], note: '', doubts: [], question: null } satisfies OneGoEnd;
    const end: OneGoEnd = made.end === 'refused' ? { ...made, note: [made.note, ...doubts].filter(Boolean).join(' ') || 'No answer could be used.' } : { ...made, end: doubts.length ? 'in doubt' : made.end, doubts: [...made.doubts, ...doubts] };
    own.end = end.end;
    own.from = best?.model ?? null;
    return { end, folder: where, ladder: own, record: { program: ran?.record.program ?? [], ran: ran?.record.ran ?? [], redos: ran?.record.redos ?? [], answers } };
  } finally { given.close(); if (record) await save(); }
}
