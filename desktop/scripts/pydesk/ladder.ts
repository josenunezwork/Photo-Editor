/**
 * A wish on a ladder of models: an easy one begins with the small model, a hard one at the top (hardOrEasy.ts). Whatever crashes twice, is doubted or fails a check goes up to
 * the next larger model, once each, with the program that was made, a small picture of what came of it and what was wrong. Each step is a run of its own
 * (oneGo.ts) in a folder of its own; what the slow tools gave is kept for all of them together. `ladder.json` beside these folders says how it went.
 */
import { mkdir, symlink, writeFile } from 'node:fs/promises';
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

/** `crash`: it stopped, and stopped again after it was mended. `code`: found by code. `tool`: a tool is not sure of its own work. `look`: a doubt of the look. `unasked`: the look saw only that something changed that nobody asked for. `refusal`: it asks the person instead. `nothing`: no program came. */
export type StepUpWhy = 'crash' | 'code' | 'tool' | 'look' | 'unasked' | 'refusal' | 'nothing';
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
  /** `lost`: the way to a model was gone. */
  readonly end: OneGoEnd['end'] | 'lost';
  /** From the folder of `ladder.json`. */
  readonly files: readonly string[];
  readonly note: string;
  readonly doubts: readonly string[];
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
  /** Whose result was handed over. */
  from: Rung | null;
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

type Ran = Awaited<ReturnType<typeof goInOneGo>>;
const cents = (usd: number): number => Math.round(usd * 1e6) / 1e4, inSeconds = (ms: number): number => Math.round(ms / 100) / 10;

const byWhy = ({ by, isUnasked }: Finding): StepUpWhy => (by === 'code' ? 'code' : isUnasked ? 'unasked' : 'look');
/** What speaks against a run, or null where nothing does. That nobody could look at it says nothing against its work: a larger model would not be seen either. */
function againstRun({ end: { doubts, end, files, note, question }, made, record: { findings, ran } }: Ran): LadderStep['up'] {
  if (end === 'refused') {
    const trouble = ran.at(-1)?.why;
    return question !== null ? { why: ['refusal'], said: [`It made nothing and asked: ${question}`] } : trouble ? { why: ['crash'], said: [note, trouble] } : { why: ['nothing'], said: [note] };
  }
  const own = made?.ownDoubts ?? [], why = [...new Set([...findings.map(byWhy), ...(own.length ? ['tool' as const] : [])])];
  if (!why.length || !doubts.length) return null;
  return { why, said: [...findings.map((one) => `${one.why} (${placeSaid(one, files.length)})${one.mend ? ` ${one.mend}` : ''}${one.isUnasked ? ' It may follow from the wish, and then it is right.' : ''}`), ...own] };
}

/** The last code of each stage: a run that broke off keeps no program. */
const programOf = ({ program, ran }: Ran['record']): string => (program.length ? program : [...new Map(ran.map((one) => [one.stage, one])).values()]).map(({ code }) => code).join('\n');
function toldUp(model: Rung, { made, record }: Ran, folder: string, said: readonly string[]): readonly Said[] {
  const program = programOf(record), last = record.ran.at(-1), left = made ? null : record.ran.findLast(({ picture }) => picture)?.picture;
  return [
    `A smaller model, ${NAMES[model]}, tried the wish below before you, and what came of it is not good enough.${program ? ` Its program:\n\`\`\`python\n${program}\n\`\`\`` : ''}${!made && last?.printed.trim() ? `\nIt printed:\n${last.printed.slice(-1500)}` : ''}`,
    ...(made?.shown.length ? ['What it made:', ...made.shown] : left ? ['What it had in hand when it stopped, small:', { jpeg: join(folder, 'views', left) }] : []),
    `What was wrong with it:\n${said.map((one) => `- ${one}`).join('\n')}\nWho looked can be mistaken: hold each of these against the photo and the wish. Keep of the program what is right, change it, or throw it away and go another way; your answer is a whole program all the same. No name is in memory. What the slow tools gave for the same picture and the same words is kept and comes back at once.`,
  ];
}

export async function climbLadder({ folder, looker, lookerOf, onStep = () => undefined, planUsd = () => 0, redoFor, start: wanted, tools: given, writerOf, ...asked }: LadderAsk): Promise<LadderRan> {
  const from = performance.now(), told = typeof wanted === 'string' ? null : await wanted, start = told ? (told.is === 'hard' ? 'opus' : 'haiku') : wanted as Rung, planFrom = planUsd(), answers: GoRecord['answers'][number][] = [];
  const record: LadderRecord = { is: 'creative-gates-ladder', version: 1, wish: asked.wish, start: { model: start, why: told?.is ?? 'said', by: told?.by ?? 'hand', seconds: inSeconds(told?.ms ?? 0), cents: cents(told?.usd ?? 0) }, looker, steps: [], from: null, end: null, lost: null, seconds: 0, cents: 0, planCents: 0 };
  // Each step closes what it is handed, and the next one still needs them.
  const tools: DeskTools = { ...given, close: () => undefined }, store = join(folder, 'store'), eye = lookerOf(looker);
  await mkdir(store, { recursive: true });
  const save = async (): Promise<void> => {
    record.seconds = inSeconds(performance.now() - from);
    record.cents = cents(answers.reduce((sum, { usd }) => sum + usd, told?.usd ?? 0));
    record.planCents = cents(planUsd() - planFrom);
    await writeFile(join(folder, 'ladder.json'), `${JSON.stringify(record, null, 1)}\n`);
  };

  if (told && told.by !== 'words') onStep(told.by === 'model' ? `Haiku takes the wish for ${told.is === 'hard' ? 'a hard' : 'an easy'} one` : 'Nobody could say whether the wish is easy, so it is taken for a hard one');
  let before: readonly Said[] = [], standing: { readonly ran: Ran; readonly at: string } | null = null, last: { readonly ran: Ran; readonly at: string } | null = null, at = folder;
  const climb = async (): Promise<void> => {
    for (const model of RUNGS.slice(RUNGS.indexOf(start))) {
      const isTop = model === 'opus', name = `${record.steps.length + 1}-${model}`, stepFrom = performance.now(), stepPlan = planUsd(), first = answers.length, heard = { writer: 0, looks: 0 }, writer = writerOf(model);
      at = join(folder, name);
      await mkdir(at, { recursive: true });
      await symlink('../store', join(at, 'store'));
      onStep(`${NAMES[model]} takes the wish${before.length ? ', with what was made before and what was wrong with it' : ''}`);
      const ask: AskModel = async (question, signal) => {
        const isWriter = question.to === 'writer', asking = performance.now(), tell = (usd: number): void => { answers.push({ to: question.to, about: question.about, usd, ms: Math.round(performance.now() - asking) }); };
        try { const answer = await (isWriter ? writer : eye).ask(question, signal); heard[isWriter ? 'writer' : 'looks'] += 1; tell(answer.usd); return answer; } catch (error) { tell((error as { readonly usd?: number }).usd ?? 0); throw error; }
      };
      let ran: Ran | null = null, lost: string | null = null, up: LadderStep['up'] = null, failed: unknown = null;
      try {
        ran = await goInOneGo({ ...asked, folder: at, tools, ask, onStep, before, ...(isTop ? (redoFor ? { redoFor } : {}) : { most: { crashes: 1, redos: 0 } }) });
        const isLooked = answers.slice(first).some(({ to }) => to === 'eye');
        lost = isLooked && !heard.looks ? eye.lost() : null;
        up = againstRun(ran);
      } catch (error) {
        asked.signal.throwIfAborted();
        lost = writer.lost();
        if (!lost && !(error instanceof NoAnswer)) failed = error;
        else up = { why: ['nothing'], said: ['No answer of it could be used.'] };
      }
      const mine = answers.slice(first), sum = (to: 'writer' | 'eye'): number => cents(mine.reduce((all, one) => all + (one.to === to ? one.usd : 0), 0)), goesUp = !isTop && !lost && !failed && up !== null;
      record.steps.push({
        model, folder: name, seconds: inSeconds(performance.now() - stepFrom), answers: { ...heard, none: mine.length - heard.writer - heard.looks }, cents: { writer: sum('writer'), looks: sum('eye') }, planCents: cents(planUsd() - stepPlan),
        crashes: mine.filter(({ about }) => about === 'crash').length, redos: ran?.record.redos.length ?? 0, end: ran?.end.end ?? (lost ? 'lost' : 'refused'), files: ran?.end.files.map((file) => relative(folder, file)) ?? [], note: ran?.end.note ?? '', doubts: ran?.end.doubts ?? [], up: goesUp ? up : null,
      });
      if (ran) { last = { ran, at }; if (ran.end.files.length) standing = last; }
      record.lost = lost;
      await save();
      // What a smaller one made is not lost with a desk that broke.
      if (failed && !standing) throw failed;
      if (failed) record.lost = `${NAMES[model]} was asked after that, and its run broke off.`;
      if (!goesUp || !up) return;
      onStep(`${NAMES[model]} is not enough: ${up.said[0]!.split('\n')[0]!}`);
      if (ran) before = toldUp(model, ran, at, up.said);
    }
  };
  try {
    await climb();
    const { ran, at: where } = (standing ?? last ?? { ran: null, at }) as { readonly ran: Ran | null; readonly at: string }, top = record.steps.at(-1)!, isOlder = standing !== null && where !== join(folder, top.folder);
    const more = [record.lost, isOlder && !record.lost ? `${NAMES[top.model]} was asked after that and made nothing. ${top.note}`.trim() : null].filter((one) => one !== null);
    const made = ran?.end ?? { end: 'refused', files: [], note: '', doubts: [], question: null } satisfies OneGoEnd;
    const end: OneGoEnd = made.end === 'refused' ? { ...made, note: [made.note, ...more].filter(Boolean).join(' ') || 'No answer could be used.' } : { ...made, end: more.length ? 'in doubt' : made.end, doubts: [...made.doubts, ...more] };
    record.end = end.end;
    record.from = end.files.length ? record.steps.find(({ folder: one }) => join(folder, one) === where)!.model : null;
    return { end, folder: where, ladder: record, record: { program: ran?.record.program ?? [], ran: ran?.record.ran ?? [], redos: ran?.record.redos ?? [], answers } };
  } finally { given.close(); await save(); }
}
