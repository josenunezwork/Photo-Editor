/**
 * A wish on a ladder of models: an easy one begins with the small model, a hard one at the top (hardOrEasy.ts). From the small one goes up what
 * it cannot mend, fails a check or is doubted at all; to the top only what is more than a light doubt. Each larger one is given the programs, small pictures and
 * faults from below. Handed over is the best result of all steps, not the last: see `choose`. Each step is a run of its own (oneGo.ts) in a folder of its own; what the
 * slow tools gave is kept for all of them together. `ladder.json` beside these folders says how it went.
 */
import { mkdir, rename, symlink, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { NoAnswer, type AnswerTokens } from '@/lib/automation/askChain/types';
import type { HardOrEasy } from '@/lib/automation/askDesk/hardOrEasy';

import { MEND_QUESTIONS_BELOW_TOP } from './deskLimits';
import type { DeskTools } from './deskToolsPort';
import { endedBy, goInOneGo, placeSaid, type GoRecord, type OneGoAsk, type OneGoEnd } from './oneGo';
import { lookAtBoth, type Contender, type Picked, type PickResult } from './betterResult';
import type { AskModel, Finding, Said } from './resultEye';

/** From the small one to the top. */
export const RUNGS = ['haiku', 'helium', 'opus'] as const;
export type Rung = (typeof RUNGS)[number];
export type Looker = Exclude<Rung, 'opus'>;
const NAMES: Readonly<Record<Rung, string>> = { haiku: 'Haiku', helium: 'Helium', opus: 'Opus' };

/** `crash`: it stopped, and no answer of its writer mended it. `nothing`: no program came. `code`: found by code. `look`: the look would send it back. The light ones: `small`: the look had to search for it. `unasked`: it saw only that something changed that nobody asked for. `tool`: a tool is not sure of its own work. */
export type StepUpWhy = 'crash' | 'nothing' | 'code' | 'look' | 'small' | 'unasked' | 'tool';
const LIGHT: ReadonlySet<StepUpWhy> = new Set<StepUpWhy>(['small', 'unasked', 'tool']);
export interface LadderStep<Step extends string = Rung> {
  readonly model: Step;
  /** Beside `ladder.json`. */
  readonly folder: string;
  readonly seconds: number;
  /** `none`: questions that had no answer. */
  readonly answers: { readonly writer: number; readonly looks: number; readonly none: number };
  /** Of money. What a plan answers costs none. */
  readonly cents: { readonly writer: number; readonly looks: number };
  /** What the plan's answers of this step would have cost by key, as the command counts it. */
  readonly planCents: number;
  /** Recorded as `"plan"` when Helium ran over the person's Gemini plan (`--helium agy`). */
  readonly way?: 'plan';
  /** Sum of tokens reported by keyed or plan answers in this step, when known. */
  readonly tokens?: AnswerTokens;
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
/** `only`: no other step made anything. `passed`: nothing speaks against it. `code`: the others are empty, or the photo as it was. `look`: looks at both took it. `later`: at least one comparison told nothing, and so the last one stands. */
export type ChosenBy = 'only' | 'passed' | 'code' | 'look' | 'later';
/** One comparison, in the order they were made. `better` as the looks said it; `took`: whose result went on from it. */
export interface Compared<Step extends string = Rung> { readonly earlier: Step; readonly later: Step; readonly better: Picked['better']; readonly took: Step; readonly why: string }
export interface Chosen<Step extends string = Rung> {
  readonly by: ChosenBy; readonly why: string; readonly compared: readonly Compared<Step>[];
  /** Who compared, or null. `looks`: answers to these questions; they are in the sums of the run and in those of no step. */
  readonly model: Step | null; readonly looks: number; readonly seconds: number; readonly cents: number; readonly planCents: number;
  readonly tokens?: AnswerTokens;
}
export interface LadderRecord<Step extends string = Rung, Eye extends string = Looker> {
  readonly is: 'creative-gates-ladder'; readonly version: 1;
  readonly wish: string;
  /** `by`: what told easy from hard (hardOrEasy.ts), or that the first model was named by hand. */
  readonly start: { readonly model: Step; readonly why: 'easy' | 'hard' | 'said'; readonly by: HardOrEasy['by'] | 'hand'; readonly seconds: number; readonly cents: number };
  readonly looker: Eye;
  /** Recorded as `"plan"` when Helium ran over the person's Gemini plan (`--helium agy`). */
  readonly helium?: 'plan';
  readonly steps: LadderStep<Step>[];
  /** Whose result was handed over: the best one, which need not be the last. */
  from: Step | null;
  /** How that one was chosen. Null where nothing was handed over. */
  chosen: Chosen<Step> | null;
  /** Null where the run did not come to its end. */
  end: OneGoEnd['end'] | null;
  /** Why a model could not be asked. None takes the place of another. */
  lost: string | null;
  seconds: number; cents: number; planCents: number;
  tokens?: AnswerTokens;
}

/** One way to one model. `lost`: why it is gone, in a sentence, or null while it is there. `isTainted`: true once this way tried a tool and nothing it made or said in this run may stay. */
export interface RungAsker { readonly ask: AskModel; readonly lost: () => string | null; readonly isTainted?: () => boolean }
export interface LadderAsk extends Omit<OneGoAsk, 'ask' | 'before' | 'mendQuestions'> {
  /** The first model, or whether the wish is hard, which may still be asked: a hard one begins at the top. */
  readonly start: Rung | Promise<HardOrEasy>;
  readonly looker: Looker;
  /** Steps left out (for example Helium when there is no Google key). */
  readonly skip?: readonly Rung[];
  /** Present as `"plan"` when Helium runs over the person's Gemini plan (`--helium agy`). */
  readonly heliumWay?: 'plan';
  /** For the questions of a writer. Asked for only when it comes to that model. */
  readonly writerOf: (model: Rung) => RungAsker;
  readonly lookerOf: (model: Looker) => RungAsker;
  /** Over all plan answers so far. */
  readonly planUsd?: () => number;
  /** Without a word `lookAtBoth`. */
  readonly pick?: PickResult;
}
export interface LadderRan<Step extends string = Rung, Eye extends string = Looker> {
  readonly end: OneGoEnd;
  /** Of the step whose result stands, but for `answers`: those are of all steps. */
  readonly record: Pick<GoRecord, 'answers' | 'findings' | 'program' | 'ran' | 'redos' | 'unread'>;
  /** What its tools were not sure of in their own work, as it stands among the doubts of `end`. */
  readonly ownDoubts?: readonly string[];
  /** Where that step lies. */
  readonly folder: string;
  readonly ladder: LadderRecord<Step, Eye>;
}

type Ran = Awaited<ReturnType<typeof goInOneGo>>;
const cents = (usd: number): number => Math.round(usd * 1e6) / 1e4, inSeconds = (ms: number): number => Math.round(ms / 100) / 10;
function sumTokens(all: readonly (AnswerTokens | undefined)[]): AnswerTokens | undefined {
  let input = 0, output = 0, cached = 0, thoughts = 0, any = false;
  for (const one of all) {
    if (!one) continue;
    any = true; input += one.in; output += one.out; cached += one.cached ?? 0; thoughts += one.thoughts ?? 0;
  }
  return any ? { in: input, out: output, ...(cached > 0 ? { cached } : {}), ...(thoughts > 0 ? { thoughts } : {}) } : undefined;
}

const isTainted = (asker: RungAsker | undefined): boolean => Boolean(asker?.isTainted?.());
function stripEyeText(ran: Ran): Ran {
  const codeFindings = ran.record.findings.filter(({ by }) => by === 'code');
  const ownDoubts = ran.made?.ownDoubts ?? [];
  const note = ran.end.small
    ? ran.end.note.replace(`\n\nOne thing to know. ${ran.end.small}`, '').replace(`One thing to know. ${ran.end.small}`, '')
    : ran.end.note;
  const doubts = [...codeFindings.map(({ why }) => why), ...ownDoubts];
  const { small: _small, ...restEnd } = ran.end;
  const end: OneGoEnd = ran.end.end === 'refused'
    ? { ...restEnd, note, doubts }
    : { ...restEnd, end: doubts.length ? 'in doubt' : 'done', note, doubts };
  return { ...ran, end, record: { ...ran.record, findings: codeFindings } };
}
const byWhy = ({ by, isUnasked, weight }: Finding): StepUpWhy => (by === 'code' ? 'code' : isUnasked ? 'unasked' : weight === 1 ? 'small' : 'look');
/** What speaks against a run, or null where nothing does. That nobody could look at it says nothing against its work: a larger model would not be seen either. A question is for the person, not for the next model. */
function againstRun({ end: { doubts, end, files, note, question }, made, record: { findings, ran } }: Ran): LadderStep['up'] {
  if (question !== null) return null;
  if (end === 'refused') { const trouble = ran.at(-1)?.why; return trouble ? { why: ['crash'], said: [note, trouble] } : { why: ['nothing'], said: [note] }; }
  const own = made?.ownDoubts ?? [], why = [...new Set([...findings.map(byWhy), ...(own.length ? ['tool' as const] : [])])];
  if (!why.length || !doubts.length) return null;
  return { why, said: [...findings.map((one) => `${one.why} (${placeSaid(one, files.length)})${one.mend ? ` ${one.mend}` : ''}${one.isUnasked ? ' It may follow from the wish, and then it is right.' : ''}`), ...own] };
}

/** What code is sure of: there is nothing in any of its pictures, or nothing was changed (the checks of glance.py). Where one picture of several is empty, the look is told. */
const NOTHING_THERE: ReadonlySet<string> = new Set(['changed', 'not_empty']);
const isEmpty = ({ end: { files }, record: { findings } }: Ran): boolean => new Set(findings.filter(({ by, id }) => by === 'code' && NOTHING_THERE.has(id)).map(({ picture }) => picture)).size >= files.length;

/** The last code of each stage: a run that broke off keeps no program. */
const programOf = ({ program, ran }: Ran['record']): string => (program.length ? program : [...new Map(ran.map((one) => [one.stage, one])).values()]).map(({ code }) => code).join('\n');
/** One step as the next model hears of it. `ran`: null where no answer of it could be used. */
interface Below<Step extends string> { readonly model: Step; readonly ran: Ran | null; readonly at: string; readonly said: readonly string[] }
function toldOf<Step extends string>(names: Readonly<Record<Step, string>>, { at, model, ran, said }: Below<Step>): readonly Said[] {
  if (!ran) return [`A smaller model, ${names[model]}, was asked for the wish below, and no answer of it could be used.`];
  const { made, record } = ran, program = programOf(record), last = record.ran.at(-1), left = made ? null : record.ran.findLast(({ picture }) => picture)?.picture;
  return [
    `A smaller model, ${names[model]}, tried the wish below before you, and what came of it is not good enough.${program ? ` Its program:\n\`\`\`python\n${program}\n\`\`\`` : ''}${!made && last?.printed.trim() ? `\nIt printed:\n${last.printed.slice(-1500)}` : ''}`,
    ...(made?.shown.length ? [`What ${names[model]} made:`, ...made.shown] : left ? [`What ${names[model]} had in hand when it stopped, small:`, { jpeg: join(at, 'views', left) }] : []),
    `What was wrong with it:\n${said.map((one) => `- ${one}`).join('\n')}`,
  ];
}
/** Every result from below, and the last try: so a step that made nothing takes nothing from the next. */
const toldUp = <Step extends string>(names: Readonly<Record<Step, string>>, steps: readonly Below<Step>[]): readonly Said[] => (steps.length ? [...steps.flatMap((one) => toldOf(names, one)), 'Who looked can be mistaken: hold each of these against the photo and the wish. Keep of what was made what is right, change it, or throw it away and go another way; your answer is a whole program all the same. No name is in memory. What the slow tools gave for the same picture and the same words is kept and comes back at once.'] : []);

interface Made<Step extends string> extends Below<Step> { readonly ran: Ran }
const contender = <Step extends string>({ model, ran: { end: { files } } }: Made<Step>): Contender => ({ name: model, files });
interface Choice<Step extends string> extends Pick<Chosen<Step>, 'by' | 'compared' | 'why'> { readonly made: Made<Step>; /** For the person, of the results that were not taken, or of a choice that is not sure. */ readonly told: readonly string[] }
/**
 * Which result is handed over. Code decides only what it is sure of: an empty one never stands beside another. One that nothing speaks against stands. Of
 * those that are left and doubted a look takes the better one, from the last step down, so that there are at most two comparisons. It costs nothing where
 * the last step ended well.
 */
async function choose<Step extends string>(names: Readonly<Record<Step, string>>, all: readonly Made<Step>[], compare: (earlier: Made<Step>, later: Made<Step>) => Promise<Picked>): Promise<Choice<Step> | null> {
  const full = all.filter(({ ran }) => !isEmpty(ran)), left = full.length ? full : all.slice(-1), passed = left.findLast(({ ran }) => ran.end.end === 'done'), last = left.at(-1);
  if (!last) return null;
  if (passed) return { made: passed, by: all.length > 1 ? 'passed' : 'only', why: passed.ran.end.small ? 'Nothing was found against it at a normal look.' : 'Nothing was found against it.', compared: [], told: [] };
  const empty = all.filter((one) => !left.includes(one)), saidOf = ({ model }: Made<Step>): string => `What ${names[model]} made was empty, or the photo as it was.`, told = empty.filter((one) => all.indexOf(one) > all.indexOf(last)).map(saidOf);
  let made = last, by: ChosenBy = !empty.length ? 'only' : full.length ? 'code' : 'later', why = !empty.length ? 'No other step made anything.' : full.length ? empty.map(saidOf).join(' ') : 'Every result was empty, or the photo as it was.';
  const compared: Compared<Step>[] = [];
  for (const earlier of left.slice(0, -1).reverse()) {
    const picked = await compare(earlier, made), pairNames = `${names[earlier.model]} and ${names[made.model]}`;
    if (picked.better === 'split') told.push(`Of the results of ${pairNames} nobody knows which is better, and that of ${names[made.model]} was taken. ${picked.why}`);
    if (picked.better === 'earlier') { told.push(`${names[made.model]} was asked after ${names[earlier.model]}, and a look at both took the older result: ${picked.why}`); }
    const took = picked.better === 'earlier' ? earlier : made;
    compared.push({ earlier: earlier.model, later: made.model, better: picked.better, took: took.model, why: picked.why });
    made = took;
  }
  // Only a look takes an older one; the last one it took where every look was clear.
  if (compared.length) { by = made !== last || compared.every(({ better }) => better === 'later') ? 'look' : 'later'; why = compared.map((one) => one.why).join(' '); }
  return { made, by, why, compared, told };
}

interface ClimbOptions<Step extends string, Eye extends Step> extends Omit<OneGoAsk, 'ask' | 'before' | 'mendQuestions'> {
  readonly start: Step | Promise<HardOrEasy>;
  readonly looker: Eye;
  readonly skip?: readonly Step[];
  readonly heliumWay?: 'plan';
  readonly writerOf: (model: Step) => RungAsker;
  readonly lookerOf: (model: Eye) => RungAsker;
  readonly planUsd?: () => number;
  readonly pick?: PickResult;
}

async function climbWithRungs<Step extends string, Eye extends Step>(
  rungs: readonly Step[],
  names: Readonly<Record<Step, string>>,
  topStep: Step,
  { folder, heliumWay, looker, lookerOf, onStep = () => undefined, pick = lookAtBoth, planUsd = () => 0, redoFor, skip = [], start: wanted, tools: given, writerOf, ...asked }: ClimbOptions<Step, Eye>,
): Promise<LadderRan<Step, Eye>> {
  const from = performance.now(), { signal } = asked, skipped = new Set<Step>(skip);
  let record: LadderRecord<Step, Eye> | null = null, save = (): Promise<void> => Promise.resolve();
  try {
    const told = typeof wanted === 'string' ? null : await wanted;
    const firstLost = told?.by === 'unsure' ? writerOf(rungs[0]!).lost() : null;
    const nextAfterFirst = rungs.slice(1).find((model) => !skipped.has(model)) ?? topStep;
    const start: Step = told
      ? (firstLost ? rungs[0]! : told.by === 'unsure' ? nextAfterFirst : told.is === 'hard' ? topStep : rungs[0]!)
      : wanted as Step;
    const planFrom = planUsd(), answers: GoRecord['answers'][number][] = [];
    const own: LadderRecord<Step, Eye> = { is: 'creative-gates-ladder', version: 1, wish: asked.wish, start: { model: start, why: told?.is ?? 'said', by: told?.by ?? 'hand', seconds: inSeconds(told?.ms ?? 0), cents: cents(told?.usd ?? 0) }, looker, ...(heliumWay ? { helium: heliumWay } : {}), steps: [], from: null, chosen: null, end: null, lost: firstLost, seconds: 0, cents: 0, planCents: 0 };
    record = own;
    // Each step closes what it is handed, and the next one still needs them.
    const tools: DeskTools = { ...given, close: () => undefined }, store = join(folder, 'store'), eye = lookerOf(looker), file = join(folder, 'ladder.json');
    await mkdir(store, { recursive: true });
    save = async () => {
      own.seconds = inSeconds(performance.now() - from);
      own.cents = cents(answers.reduce((sum, { usd }) => sum + usd, told?.usd ?? 0));
      own.planCents = cents(planUsd() - planFrom);
      const totalTokens = sumTokens(answers.map(({ tokens }) => tokens));
      if (totalTokens) own.tokens = totalTokens;
      // Never half a file, whatever ends this.
      await writeFile(`${file}.new`, `${JSON.stringify(own, null, 1)}\n`);
      await rename(`${file}.new`, file);
    };

    if (told && told.by !== 'words' && !firstLost) onStep(told.by === 'model' ? `Haiku takes the wish for ${told.is === 'hard' ? 'a hard' : 'an easy'} one` : `Nobody could say whether the wish is easy, so ${names[start]} takes it first`);
    const all: Made<Step>[] = [], /** What came of the steps that made nothing after another had made something, for the person. */ more: string[] = [];
    const answeredAskers = new Set<RungAsker>(), modelDeps = new Map<Step, ReadonlySet<RungAsker>>();
    let last: Below<Step> | null = null, /** The largest that gave an answer. */ top: Step | null = null;
    const askOf = (writer: RungAsker, looks: RungAsker, heard: { writer: number; looks: number }): AskModel => async (question, stop) => {
      const isWriter = question.to === 'writer', asker = isWriter ? writer : looks, asking = performance.now(), tell = (usd: number, letters = 0, tokens?: AnswerTokens): void => { answers.push({ to: question.to, about: question.about, usd, ms: Math.round(performance.now() - asking), letters, ...(tokens ? { tokens } : {}) }); };
      try { const answer = await asker.ask(question, stop); answeredAskers.add(asker); heard[isWriter ? 'writer' : 'looks'] += 1; tell(answer.usd, answer.text.length, answer.tokens); return answer; } catch (error) { tell((error as { readonly usd?: number }).usd ?? 0); throw error; }
    };
    const active = firstLost ? [] : rungs.slice(rungs.indexOf(start)).filter((model) => !skipped.has(model));
    for (let index = 0; index < active.length; index += 1) {
      const model = active[index]!, next = active[index + 1] ?? null, isTop = model === topStep, name = `${own.steps.length + 1}-${model}`, stepFrom = performance.now(), stepPlan = planUsd(), first = answers.length, heard = { writer: 0, looks: 0 }, writer = writerOf(model), at = join(folder, name);
      modelDeps.set(model, new Set(answeredAskers));
      // A way that is known to be closed is not begun: nothing is opened for it, and what there is stands.
      if (last && (own.lost = writer.lost())) break;
      const before = toldUp(names, last && !all.some((one) => one === last) ? [...all, last] : all);
      await mkdir(at, { recursive: true });
      await symlink('../store', join(at, 'store'));
      onStep(`${names[model]} takes the wish${before.length ? ', with what was made before and what was wrong with it' : ''}`, { does: 'write', by: model });
      const ask = askOf(writer, eye, heard);
      let ran: Ran | null = null, lost: string | null = null, against: LadderStep['up'] = null, broken: { readonly why: string; readonly error: unknown } | null = null;
      try {
        ran = await goInOneGo({ ...asked, folder: at, tools, ask, onStep, before, ...(isTop ? (redoFor ? { redoFor } : {}) : { mendQuestions: MEND_QUESTIONS_BELOW_TOP }) });
        const stepAnswers = answers.slice(first);
        const writerMissed = stepAnswers.filter(({ to }) => to === 'writer').length > heard.writer;
        const eyeMissed = stepAnswers.filter(({ to }) => to === 'eye').length > heard.looks;
        const writerTainted = isTainted(writer), eyeTainted = isTainted(eye);
        lost = (writerTainted ? writer.lost() : null) ?? (eyeTainted ? eye.lost() : null) ?? (writerMissed ? writer.lost() : null) ?? (eyeMissed ? eye.lost() : null);
        if (writerTainted) {
          ran = null;
          against = null;
        } else {
          if (eyeTainted && ran) ran = stripEyeText(ran);
          against = ran ? againstRun(ran) : null;
        }
      } catch (error) {
        lost = signal.aborted ? null : (writer.lost() ?? (isTainted(eye) ? eye.lost() : null));
        if (signal.aborted) broken = { why: `${endedBy(signal)} before it had ended.`, error };
        else if (!lost && !(error instanceof NoAnswer)) broken = { why: 'Its run broke off.', error };
        else against = { why: ['nothing'], said: ['No answer of it could be used.'] };
      }
      const writerTaintedNow = isTainted(writer);
      const mine = answers.slice(first), sum = (to: 'writer' | 'eye'): number => cents(mine.reduce((all, one) => all + (one.to === to ? one.usd : 0), 0)), stepTokens = sumTokens(mine.map(({ tokens }) => tokens));
      // A light doubt may be none: a middle step may see to it, the top is not asked for it.
      const goesUp = next !== null && !lost && !broken && against !== null && (next !== topStep || against.why.some((why) => !LIGHT.has(why)));
      own.steps.push({
        model, folder: name, seconds: inSeconds(performance.now() - stepFrom), answers: { ...heard, none: mine.length - heard.writer - heard.looks }, cents: { writer: sum('writer'), looks: sum('eye') }, planCents: cents(planUsd() - stepPlan),
        ...(model === 'helium' && heliumWay ? { way: heliumWay } : {}),
        ...(stepTokens ? { tokens: stepTokens } : {}),
        crashes: mine.filter(({ about }) => about === 'crash').length, redos: ran?.record.redos.length ?? 0, end: ran?.end.end ?? (broken ? 'broke off' : lost ? 'lost' : 'refused'), files: ran?.end.files.map((one) => relative(folder, one)) ?? [], note: ran?.end.note ?? broken?.why ?? lost ?? '', doubts: ran?.end.doubts ?? [], question: ran?.end.question ?? null, up: goesUp && !signal.aborted ? against : null,
      });
      own.lost = lost;
      if (heard.writer && !writerTaintedNow) top = model;
      await save();
      // What a smaller one made is not lost with the time, at the person's Stop or with a desk that broke.
      if (broken && !all.length) throw broken.error;

      const now: Below<Step> = { model, ran, at, said: against?.said ?? [] };
      last = now;
      if (ran?.end.files.length && !writerTaintedNow) all.push(last = { ...now, ran });
      else if (all.length) more.push(broken ? `${names[model]} was asked after that. ${broken.why}` : ran?.end.question ? `${names[model]} was asked after that, and it asks: ${ran.end.question}` : lost ? '' : `${names[model]} was asked after that and made nothing. ${ran?.end.note ?? ''}`.trim());
      if (!goesUp || !against) break;
      if (signal.aborted) {
        if (!all.length) throw signal.reason;
        if (!ran?.end.isCutOff) more.push(`${endedBy(signal)} before a larger model was asked.`);
        break;
      }
      onStep(`${names[model]} is not enough: ${against.said[0]!.split('\n')[0]!}`);
    }

    const choosing = performance.now(), planBefore = planUsd(), answered = answers.length, heard = { writer: 0, looks: 0 };
    let pairs = 0;
    const choice = await choose(names, all, async (earlier, later) => {
      if (signal.aborted || !top) return { better: 'split', why: `${endedBy(signal)} before anybody could compare them.` };
      const picker = writerOf(top);
      if (own.lost && picker.lost()) return { better: 'split', why: 'Nobody could compare them.' };
      onStep(`${names[top]} looks at the results of ${names[earlier.model]} and ${names[later.model]} beside each other`, { does: 'look' });
      try {
        const picked = await pick({ wish: asked.wish, photos: asked.photos, signal, tools, store, folder: join(folder, `choice-${pairs += 1}`), earlier: contender(earlier), later: contender(later), ask: askOf(picker, picker, heard), ...(asked.texts ? { texts: asked.texts } : {}), ...(asked.env ? { env: asked.env } : {}) });
        const pickerLost = picker.lost();
        if (pickerLost) own.lost = isTainted(picker) ? pickerLost : (own.lost ?? pickerLost);
        return isTainted(picker) ? { better: 'split', why: 'Nobody could compare them.' } : picked;
      } catch {
        const pickerLost = picker.lost();
        if (pickerLost) own.lost = isTainted(picker) ? pickerLost : (own.lost ?? pickerLost);
        return { better: 'split', why: signal.aborted ? `${endedBy(signal)} before they were compared.` : 'Nobody could compare them.' };
      }
    });

    const taintedAskers = new Set<RungAsker>([
      ...active.map((model) => writerOf(model)).filter(isTainted),
      ...(isTainted(eye) ? [eye] : []),
    ]);
    const eyeTaintedNow = isTainted(eye);
    const isStepTainted = (model: Step): boolean => {
      if (taintedAskers.has(writerOf(model))) return true;
      const deps = modelDeps.get(model);
      return deps ? [...deps].some((asker) => taintedAskers.has(asker)) : false;
    };
    let finalChoice = choice;
    if (taintedAskers.size > 0) {
      const taintMessage = [...taintedAskers].map((asker) => asker.lost()).find(Boolean) ?? null;
      if (taintMessage) own.lost = taintMessage;
      more.length = 0;
      for (let i = 0; i < own.steps.length; i += 1) {
        const step = own.steps[i]!;
        if (isStepTainted(step.model)) {
          own.steps[i] = { ...step, end: 'lost', files: [], note: own.lost ?? '', doubts: [], question: null, up: null };
        } else if (eyeTaintedNow) {
          const keptMade = all.find(({ model }) => model === step.model);
          const stripped = keptMade ? stripEyeText(keptMade.ran) : null;
          own.steps[i] = {
            ...step,
            ...(stripped ? { end: stripped.end.end, note: stripped.end.note, doubts: stripped.end.doubts } : { doubts: [] }),
            up: null,
          };
        }
      }
      const cleanAll = all
        .filter(({ model }) => !isStepTainted(model))
        .map((item) => (eyeTaintedNow ? { ...item, ran: stripEyeText(item.ran) } : item));
      const keptClean = cleanAll.at(-1) ?? null;
      finalChoice = keptClean
        ? { made: keptClean, by: 'only', why: 'No other step made anything.', compared: [], told: [] }
        : null;
    }

    const chosenTokens = sumTokens(answers.slice(answered).map(({ tokens }) => tokens));
    if (finalChoice) own.chosen = { by: finalChoice.by, why: finalChoice.why, compared: finalChoice.compared, model: pairs && taintedAskers.size === 0 ? top : null, looks: heard.writer, seconds: inSeconds(pairs ? performance.now() - choosing : 0), cents: cents(answers.slice(answered).reduce((sum, { usd }) => sum + usd, 0)), planCents: cents(planUsd() - planBefore), ...(chosenTokens ? { tokens: chosenTokens } : {}) };

    const fallbackLast = last && !isStepTainted(last.model) ? (eyeTaintedNow && last.ran ? { ...last, ran: stripEyeText(last.ran) } : last) : null;
    const { at: where, ran = null } = finalChoice?.made ?? fallbackLast ?? { at: folder }, doubts = [...(finalChoice?.told ?? []), ...more, own.lost ?? ''].filter(Boolean);
    const made = ran?.end ?? { end: 'refused', files: [], note: '', doubts: [], question: null } satisfies OneGoEnd;
    const end: OneGoEnd = made.end === 'refused' ? { ...made, note: [made.note, ...doubts].filter(Boolean).join(' ') || 'No answer could be used.' } : { ...made, end: doubts.length ? 'in doubt' : made.end, doubts: [...made.doubts, ...doubts] };
    own.end = end.end;
    own.from = finalChoice?.made.model ?? null;
    return { end, folder: where, ladder: own, record: { program: ran?.record.program ?? [], ran: ran?.record.ran ?? [], redos: ran?.record.redos ?? [], findings: ran?.record.findings ?? [], unread: ran?.record.unread ?? [], answers }, ownDoubts: ran?.made?.ownDoubts ?? [] };
  } finally { await given.close(); if (record) await save(); }
}

export function climbLadder(ask: LadderAsk): Promise<LadderRan> {
  return climbWithRungs(RUNGS, NAMES, 'opus', ask);
}

/** For the Mac app's Python desk (outside the CLI ladder): Sonnet writes and looks, Opus goes on where needed. */
export function climbDeskPair(ask: Omit<ClimbOptions<'sonnet' | 'opus', 'sonnet'>, 'start' | 'looker' | 'skip'>): Promise<LadderRan<'sonnet' | 'opus', 'sonnet'>> {
  return climbWithRungs(['sonnet', 'opus'] as const, { sonnet: 'Sonnet', opus: 'Opus' }, 'opus', { ...ask, start: 'sonnet', looker: 'sonnet' });
}
