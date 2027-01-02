/**
 * A wish in one go: a model writes one Python program, our code runs it at the desk and checks the result. The model may stop where it wants to
 * see something, and goes on from there with all names in memory; nothing asks it to. Written again is what crashed or what code found wrong, and
 * for the model that leads also what the look at the end doubts. A program that has stage lines is run and written again by stages. The request's folder holds the
 * record: the desk's own (pyDesk.ts), `tries` (the results of each try), `eye` (the desk that measures and shows) and `go.json`.
 */
import { copyFile, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { NoAnswer, type AnswerTokens } from '@/lib/automation/askChain/types';

import { ANEW_FROM_THERE, ANY_STAGE, programSaid, rewritten, stagesFrom, TAKEN_OUT } from './anyStage';
import { deskGuide } from './deskGuide';
import { MOST_LOOKS, MOST_MEND_QUESTIONS, PROGRAM_MS, type MendQuestions } from './deskLimits';
import type { DeskTools } from './deskToolsPort';
import type { CellLimits, EndFault, Shown, StageLeft } from './kernelProcess';
import { changedBy, isNamedStage, namesSetIn, namesUsedLater, pastLook, programIn, stageIn, stagesOf, type ProgramStage } from './programStages';
import { noFile } from './forPerson';
import { openPyDesk, type CellResult, type Unchecked } from './pyDesk';
import { openResultEye, type AskModel, type Doubted, type Finding, type Judged, type MadeResult, type Measured, type Question, type Said } from './resultEye';

/** A step as plain values, for whoever shows it in words of their own. Stages count from 0. `why` and `title` are a program's or a model's words. */
export interface StepAt { readonly does: 'write' | 'run' | 'mend' | 'goOn' | 'measure' | 'look' | 'redo'; readonly stage?: number; readonly of?: number; /** Only where the writer gave it one. */ readonly title?: string; readonly why?: string; /** On a ladder: from here on this model writes. */ readonly by?: string }
export type OnStep = (step: string, at?: StepAt) => void;
/** A try that has its files. Nobody has measured or looked at them yet. */
export interface TryMade { readonly files: readonly string[]; readonly note: string; readonly code: string }

/** What speaks against a try, as of now. `doubts` in words for the person; those that a check or a look found stand in `findings` too. */
export interface TryChecked { readonly files: readonly string[]; readonly doubts: readonly string[]; readonly findings: readonly Finding[]; readonly ownDoubts: readonly string[] }

/** `path`: where the runner keeps it. `large`: the same picture for the person's screen, where it was asked for. `name`: as the program calls it. */
export interface StagePicture { readonly path: string; readonly large?: string; readonly name: string; readonly stage: number; /** As large as it is in the program; the file is smaller. */ readonly width: number; readonly height: number }
export interface OneGoAsk {
  readonly wish: string;
  readonly photos: readonly string[];
  /** Files of words, such as a price list: the writer reads them, and the program finds them beside the photos. */
  readonly texts?: readonly string[];
  /** New for each wish. */
  readonly folder: string;
  readonly tools: DeskTools;
  readonly ask: AskModel;
  readonly signal: AbortSignal;
  readonly onStep?: OnStep;
  /** Told of each try as soon as it is there: a Stop later on is not to lose it. */
  readonly onMade?: (made: TryMade) => void;
  /** Told of the try that stands as soon as it was checked, and again when that changes: whatever breaks off later, what was found is known. */
  readonly onChecked?: (checked: TryChecked) => void;
  /** Told of the small picture that a stage left, as soon as it is there. Never of a mask: that is no picture to a person. */
  readonly onLeft?: (left: StagePicture) => void;
  /** Of a picture this large `onLeft` also gets a `large` one, which goes to no model. */
  readonly largeFor?: Shown;
  readonly limits?: Partial<CellLimits>;
  readonly env?: string;
  /** `look`: written again also for a doubt of the look at the end. Without a word it is so where the model that leads writes: most of its second tries were better, and those of the smaller one were not. */
  readonly redoFor?: 'code' | 'look';
  /** What somebody made for this wish before and what was wrong with it: the writer sees it before the wish. */
  readonly before?: readonly Said[];
  /** Fewer than the usual ones. */
  readonly mendQuestions?: MendQuestions;
}
/** Of the result that stands, for whoever goes on from it. `ownDoubts`: what its tools were not sure of. */
export interface OneGoMade { readonly shown: readonly Said[]; readonly ownDoubts: readonly string[] }
export interface OneGoEnd {
  /** `done`: nothing speaks against it at a normal look. `in doubt`: there is a result, and `doubts` says what is not true of it. `refused`: there is none, and `note` says why. */
  readonly end: 'done' | 'in doubt' | 'refused';
  readonly files: readonly string[];
  readonly note: string;
  readonly doubts: readonly string[];
  /** What its writer wants the person to look at, beside whatever `end` is, and what a look says that is no doubt. It is a word of the model: nothing is written again for it, and no larger model asked. */
  readonly remarks?: readonly string[];
  /** Where it is `done`: what shows only on a close search, as the looks said it. It stands in `note`, too. */
  readonly small?: string;
  /** What the program wants to know of the person; then nothing was made. */
  readonly question: string | null;
  /** There is a result, and the person's Stop or the end of the time came before anybody was done with it: a doubt says so. */
  readonly isCutOff?: true;
  /** Where it is `refused`: what the last program had finished before it stopped. `files` with their whole path. */
  readonly unchecked?: Unchecked;
}
/** What ended a run from outside, for the person. */
export const endedBy = ({ reason }: AbortSignal): string => (reason instanceof DOMException && reason.name === 'TimeoutError' ? 'The time was over' : 'It was stopped');
export interface GoRecord {
  readonly is: 'creative-gates-one-go';
  readonly version: 1;
  readonly wish: string;
  /** Every stage, or part up to a look, as it was run, in order, the stopped and the redone ones, too. `picture` lies in `views`. */
  readonly ran: { readonly stage: number; readonly title: string; readonly code: string; readonly cell: number; readonly printed: string; readonly why: string | null; readonly ms: number; readonly picture: string | null; /** It ended there because the model wanted to see this; `views` were shown to it. */ readonly look: string | null; readonly views: readonly string[] }[];
  /** The program behind the result that stands, and what was said of it. */
  program: readonly ProgramStage[];
  goals: readonly string[];
  findings: readonly Finding[];
  facts: readonly string[];
  /** Given photos that could not be read for the checks. */
  unread?: readonly string[];
  /** Checks that failed themselves. */
  broken: readonly string[];
  readonly redos: { readonly stage: number; readonly findings: readonly string[]; readonly isKept: boolean; readonly why: string }[];
  readonly answers: { readonly to: Question['to']; readonly about: Question['about']; readonly usd: number; readonly ms: number; /** Of the answer: the rest of its time was thinking and waiting. */ readonly letters: number; readonly tokens?: AnswerTokens }[];
  /** What ended the run early, although there was a result. */
  brokeOff: string | null;
  end: OneGoEnd | null;
}

const MOST_TEXT = 6000, MOST_CLOSE = 2, MOST_OWN_DOUBTS = 3, NO_BLOCK = 'No whole ```python block was found in that answer.', NO_MEND = 'No answer was a whole program, or changes that fit.';
const onlyThis = (program: readonly ProgramStage[]): string => (program.length === 1 ? 'Write the program anew, whole, as one ```python block.' : 'Write this ONE stage anew, whole, as one ```python block. The others stay as they are.');
/** Longer code is mended by its changes: to write again what stays takes a model longer than to find what to change. */
const MOST_ANEW = 2000;
const onlyChanges = (what: 'program' | 'ONE stage'): string => [
  `Do not write again what stays as it is: give the changes to this ${what}, as many as it needs, all in one \`\`\`python block, each in this form:`,
  '<<<<<<< OLD', 'the old lines, whole and letter by letter, as many as it takes for them to stand only once in the code', '=======', 'the new lines', '>>>>>>> NEW',
  'Where most of it becomes another, write all of it anew instead, as one ```python block without these marks.',
].join('\n');

/** Of what a cell said when it stopped, the line that names the error: before it stand lines of the program, after it may stand the help of a function. */
const errorLine = (trouble: string): string => { const lines = trouble.split('\n'); return (lines.find((line) => /^[A-Za-z_][\w.]*(?::|$)/u.test(line)) ?? lines[0]!).replace(/^cg\.told\.WrongCall: /u, ''); };
/** A file of words as the writer reads it, and a word that it is not all of it. */
const wordsOf = (name: string, text: string): string => `Given: ${name}, in ../given${text.length > MOST_TEXT ? `, cut here after ${MOST_TEXT} of its ${text.length} letters; the program finds the whole of it there` : ''}:\n${text.slice(0, MOST_TEXT)}`;

/** Ends the run without a result, in words for the person. */
class Refused extends Error { constructor(message: string, readonly question: string | null = null) { super(message); } }
interface Live { readonly stage: ProgramStage; readonly isGood: boolean; readonly result: CellResult }
interface Made extends MadeResult { /** What the tools found wrong in their own work and what went on into the result, or may have. */ readonly own: readonly Finding[]; readonly doubted: readonly (Doubted & { readonly said: string })[]; readonly note: string; readonly remarks: readonly string[]; readonly program: readonly ProgramStage[]; /** In memory after each stage. */ readonly names: readonly StageLeft['names'][] }

const byCode = ({ by }: Finding): boolean => by === 'code';
/** Where a finding of code names no stage: a layered file belongs to where it is made, all else to the end. */
const MAKES_LAYERS = /cg\.doc\(|\.ps[db]\b/u;
const placed = (program: readonly ProgramStage[]) => (one: Finding): Finding => {
  if (one.stage !== null || !byCode(one)) return one;
  const at = one.id === 'words' ? program.findLastIndex(({ code }) => MAKES_LAYERS.test(code)) : -1;
  return { ...one, stage: at >= 0 ? at : program.length - 1 };
};
/** What a tool says of its own work counts as found by code only where that work is seen in the result and nobody can have meant it so. Each thing once. */
function ownFaults(all: readonly EndFault[], live: readonly Live[]): Pick<Made, 'own' | 'doubted'> {
  const own: Finding[] = [], doubted: Made['doubted'][number][] = [], told = new Set<string>();
  for (const { at, cell, certain, check, line, picture, tool, went, why } of [...all].sort((a, b) => Number(b.certain && b.went === 'on') - Number(a.certain && a.went === 'on'))) {
    if (went === 'gone' || told.has(why)) continue;
    told.add(why);
    const stage = live.findIndex(({ result }) => result.cell === cell), by = `cg.${tool}${line === null ? '' : ` in line ${line}`}`;
    if (certain && went === 'on') own.push({ id: `${tool}: ${check}`, by: 'code', why, mend: `${by} says it of its own work, in .ok and .why.`, weight: 2, picture, at, stage: stage < 0 ? null : stage });
    else if (doubted.length < MOST_OWN_DOUBTS) doubted.push({ check, why, line: (line !== null && live[stage]?.stage.code.split('\n')[line - 1]?.trim().slice(0, 200)) || `cg.${tool}`, said: `${by}: ${why} Whether that is seen in the result is not known.` });
  }
  return { own, doubted };
}
/** What can have something written again. */
const moves = ({ isUnasked, isVague }: Finding): boolean => !isUnasked && !isVague;
const weightOf = (findings: readonly Finding[]): number => findings.filter(moves).reduce((sum, { weight }) => sum + weight, 0);
/** The stage that most speaks against, the earliest of equals; one that was redone in vain comes after all others. */
function worstStage(findings: readonly Finding[], inVain: ReadonlySet<number>): number | null {
  const by = new Map<number, number>();
  for (const { stage, weight } of findings.filter(moves)) if (stage !== null) by.set(stage, (by.get(stage) ?? 0) + weight);
  return [...by].sort(([a, one], [b, other]) => Number(inVain.has(a)) - Number(inVain.has(b)) || other - one || a - b)[0]?.[0] ?? null;
}
/** What two results are held against each other for: what code is certain of, else the first thing of that result of which the most is said. A comparison shows one of several results, and where the fault is not in it, it says nothing. */
export function mainOf(findings: readonly [Finding, ...Finding[]]): Finding {
  const [first] = findings, heavy = new Map<number, number>();
  for (const { picture, weight } of findings) heavy.set(picture, (heavy.get(picture) ?? 0) + weight);
  return byCode(first) ? first : findings.reduce((main, one) => (heavy.get(one.picture)! > heavy.get(main.picture)! ? one : main));
}
/** What no look has settled. */
const ownDoubtsOf = ({ doubted }: Made, { settled = [] }: Pick<Judged, 'settled'>): readonly string[] => doubted.filter((_, n) => !settled.includes(n)).map(({ said }) => said);
const endOf = (made: Made, judged: Judged, brokeOff = ''): OneGoEnd => {
  const { files, note } = made, all = [...made.remarks, ...judged.remarks ?? []], remarks = all.length ? { remarks: all } : {}, { findings, isCloseOnly, notSeen, unseen } = judged, found = findings.map(({ why }) => why), others = [...ownDoubtsOf(made, judged), unseen ?? '', notSeen.length ? `Nobody looked at ${notSeen.join(', ')}.` : '', brokeOff].filter(Boolean);
  if (isCloseOnly && !others.length) { const small = found.join(' '); return { end: 'done', files, note: [note, `One thing to know. ${small}`].filter(Boolean).join('\n\n'), doubts: [], small, question: null, ...remarks }; }
  const doubts = [...found, ...others];
  return { end: doubts.length ? 'in doubt' : 'done', files, note, doubts, question: null, ...remarks };
};
export const placeSaid = ({ at, picture }: Finding, many: number): string => `${at ? `at (${at.join(', ')}) of the result` : 'in all of the result'}${many > 1 ? `, picture ${picture + 1}` : ''}`;
/** What a crash took with it: a writer who mends only the line that stopped otherwise goes on with names that are not there. */
function goneSaid(code: string, before: StageLeft['names']): string {
  const there = new Set(before.map(([name]) => name)), gone = namesSetIn(code).filter((name) => !there.has(name));
  return gone.length ? `\nIt is as if this code had never run. What it had set is gone from memory, so set again what you use of it: ${gone.join(', ')}.\n` : '';
}
/** All that a writer needs for one stage, and the code of no other. */
function oneStageSaid(wish: string, program: readonly ProgramStage[], at: number, before: StageLeft['names']): string {
  const later = namesUsedLater(program, at);
  return [
    `The wish:\n${wish}`,
    `The stages of the program:\n${program.map(({ title }, n) => `${n + 1}. ${title}${n === at ? '   <- this one' : ''}`).join('\n')}`,
    ...(before.length ? [`In memory before this stage:\n${before.map(([name, what]) => `- ${name}: ${what}`).join('\n')}`] : []),
    ...(later.length ? [`Later stages use of this one: ${later.join(', ')}. Leave them under these names and of the same kind.`] : []),
    `The code of this stage:\n\`\`\`python\n${program[at]!.code}\n\`\`\``,
  ].join('\n\n');
}

export async function goInOneGo({ ask: send, before: earlier = [], env, folder: asked, largeFor, limits, mendQuestions = MOST_MEND_QUESTIONS, onChecked = () => undefined, onLeft = () => undefined, onMade = () => undefined, onStep = () => undefined, photos, redoFor, signal, texts = [], tools, wish }: OneGoAsk): Promise<{ readonly end: OneGoEnd; readonly record: Readonly<GoRecord>; readonly made: OneGoMade | null }> {
  await mkdir(join(asked, 'tries'), { recursive: true });
  const folder = await realpath(asked), photoNames = photos.map((path) => basename(path)), own = env ? { env } : {};
  if ((await readdir(join(folder, 'tries'))).length) throw new Error('This folder holds a run already.');
  const record: GoRecord = { is: 'creative-gates-one-go', version: 1, wish, ran: [], program: [], goals: [], findings: [], facts: [], broken: [], redos: [], answers: [], brokeOff: null, end: null };
  const save = (): Promise<void> => writeFile(join(folder, 'go.json'), `${JSON.stringify(record, null, 1)}\n`);
  const opening = openPyDesk({ folder, photos: [...photos, ...texts], tools, signal, isStaged: true, ...(largeFor ? { largeFor } : {}), limits: { ms: PROGRAM_MS, ...limits }, ...own }), reading = deskGuide(env, 'writer', signal);
  const [guide, desk] = await Promise.all([reading, opening]).catch(async (error: unknown) => { await opening.then((one) => one.close(), () => undefined); throw error; });

  const isToolTaint = (error: unknown): boolean => error instanceof NoAnswer && 'why' in error && error.why === 'tool-attempted';
  const taint: { writer: Error | null; eye: Error | null } = { writer: null, eye: null };
  let eyeAnswered = false, eyeInfluencedBest = false;
  const ask: AskModel = async (question, stop) => {
    const from = performance.now(), tell = async (usd: number, letters = 0, tokens?: AnswerTokens): Promise<void> => { record.answers.push({ to: question.to, about: question.about, usd, ms: Math.round(performance.now() - from), letters, ...(tokens ? { tokens } : {}) }); await desk.addSpent(usd); };
    try {
      const answer = await send(question, stop);
      if (question.to === 'eye') eyeAnswered = true;
      await tell(answer.usd, answer.text.length, answer.tokens);
      return answer;
    } catch (error) {
      await tell((error as { readonly usd?: number }).usd ?? 0);
      if (isToolTaint(error)) {
        if (question.to === 'writer') taint.writer = error as Error;
        else taint.eye = error as Error;
      }
      throw error;
    }
  };
  let writer: 'small' | 'large' | 'lead' = 'large';
  const write = async (about: Question['about'], said: readonly Said[]): Promise<string> => { signal.throwIfAborted(); const answer = await ask({ to: 'writer', about, page: guide, said }, signal); writer = answer.by ?? writer; await desk.addWriter(guide, answer.model); return answer.text; };

  /** Questions for a mend so far. */
  const used = { crash: 0, redo: 0 };
  /** Stages whose changes came back unfit: from then on they are asked for whole. */
  const onlyWhole = new WeakSet<object>();
  /** One stage as it is after a crash or a finding, or null where no answer can stand for it: then it stays as it is. The last of `said` ends with what is to be done. */
  const writeAgain = async (about: 'crash' | 'redo', said: readonly Said[], program: readonly ProgramStage[], stage: ProgramStage, before: StageLeft['names']): Promise<ProgramStage | null> => {
    const inMemory = before.map(([name]) => name), isLong = stage.code.length > MOST_ANEW && !onlyWhole.has(stage);
    // Of 78 saved stages and programs that were written again, one was shorter than two thirds of the old one, and it was a third. What one stage of several leaves out shows in no name.
    const least = program.length > 1 ? 0.25 : 0;
    const ask = async (how: string, isAsked: boolean): Promise<ProgramStage | null> => { used[about] += 1; return stageIn(await write(about, [...said, how]), stage, { inMemory, isAsked, least: stage.code.length * (isAsked ? least : 0.5) }); };
    const mended = await ask(isLong ? onlyChanges(program.length === 1 ? 'program' : 'ONE stage') : onlyThis(program), !isLong);
    if (mended || !isLong) return mended;
    onlyWhole.add(stage);
    return used[about] < mendQuestions[about] ? ask(`An answer came before, and it could not be laid into the code. ${onlyThis(program)}`, true) : null;
  };

  /** All of a program as it is after a finding, which may come from any of its stages; null where no answer can stand for it. */
  const redoneFrom = async ({ program }: Made, at: number, said: readonly Said[]): Promise<readonly ProgramStage[] | null> => {
    if (program.length === 1) { const next = await writeAgain('redo', said, program, program[0]!, []); return next && [next]; }
    const whole = programSaid(program), isLong = whole.length > MOST_ANEW && !onlyWhole.has(program);
    const ask = async (how: string): Promise<string> => { used.redo += 1; return write('redo', [...said, how]); };
    const reply = await ask(isLong ? `${onlyChanges('program')} ${TAKEN_OUT}` : ANEW_FROM_THERE), changed = changedBy(reply, whole);
    const next = changed === null ? rewritten(reply, program, at) : changed === 'unfit' ? null : stagesFrom(changed, program);
    if (next || !isLong) return next;
    onlyWhole.add(program);
    return used.redo < mendQuestions.redo ? rewritten(await ask(`An answer came before, and it could not be laid into the code. ${ANEW_FROM_THERE}`), program, at) : null;
  };

  /** The stages that lie in the memory of the process, in order. */
  const live: Live[] = [];
  let tries = 0, looks = 0;
  /** What the writer was shown at first: the photos, the files of words and the wish. */
  let first: readonly Said[] = [];
  /** Parts that stopped to look and have been gone on from. */
  const answered = new WeakSet<ProgramStage>();
  const goOn = async (program: readonly ProgramStage[], { look, printed, views }: CellResult): Promise<readonly ProgramStage[]> => {
    const left = MOST_LOOKS - looks, said = [
      ...first, `You wrote this, and it has run up to its last cg.look:\n${program.map(({ code }) => `\`\`\`python\n${code}\n\`\`\``).join('\n')}`,
      ...views.flatMap(({ at, file }, n): Said[] => [`View ${n + 1}, of (${at.join(', ')}):`, { jpeg: join(folder, 'views', file) }]),
      `You wanted to see: ${look!}\n\n${printed.trim() ? `It printed:\n${printed.slice(-3000)}\n\n` : ''}Every name is still in memory. Write how it goes on from here, as one \`\`\`python block, and nothing that has run already. ${left ? `You may look ${left} more time${left === 1 ? '' : 's'}.` : 'That was the last look: go on to cg.finish.'}`,
    ];
    const next = programIn(await write('goOn', said)) ?? programIn(await write('goOn', [...said, `${NO_BLOCK} Write how it goes on as one whole block, shorter.`]));
    if (next === null) throw new Refused('No program came back after the look.');
    return [...program, ...stagesOf(next, `after look ${looks}`)];
  };
  /** Runs the program from its first stage that does not lie in memory already. */
  const titleOf = (stage: ProgramStage): Pick<StepAt, 'title'> => (isNamedStage(stage) ? { title: stage.title } : {});
  const runProgram = async (wanted: readonly ProgramStage[]): Promise<Made> => {
    let program = wanted;
    const other = live.findIndex(({ isGood, stage }, n) => !isGood || stage.code !== program[n]?.code);
    // Where all of it lies there, its last part hands over once more.
    for (let at = Math.min(other < 0 ? live.length : other, program.length - 1); ;) {
      signal.throwIfAborted();
      // No look is left: the program goes on past this one, and nobody is asked.
      const past = looks >= MOST_LOOKS && !answered.has(program[at]!) ? pastLook(program, at, `past look ${at + 1}`) : null;
      if (past) program = program.toSpliced(at, 1, ...past);
      const stage = program[at]!;
      onStep(`Stage ${at + 1} of ${program.length}: ${stage.title}`, { does: 'run', stage: at, of: program.length, ...titleOf(stage) });
      const result = await desk.run(stage.code, undefined, live[at]?.result.cell), { asked: question, finished, left, look, stayed = [] } = result, files = finished?.files ?? [];
      const isPassed = past !== null && look !== null, isOver = !isPassed && look !== null && !answered.has(stage) && looks >= MOST_LOOKS ? `All ${MOST_LOOKS} looks are used. Go on without one to cg.finish.` : null;
      const nothing = isOver ?? (look !== null ? null : !finished ? at === program.length - 1 ? 'The program ended without cg.finish(result, note).' : null 
        : files.length ? null : noFile(stayed)), trouble = result.why ?? (question ? null : nothing);
      live.splice(at);
      live.push({ stage, isGood: trouble === null, result });
      record.ran.push({ stage: at, title: stage.title, code: stage.code, cell: result.cell, printed: result.printed, why: trouble, ms: result.ms, picture: left?.seen?.file ?? null, look, views: isPassed ? [] : result.views.map(({ file }) => file) });
      if (result.goals) record.goals = result.goals;
      if (trouble === null && left?.seen && !left.seen.isMask) onLeft({ path: join(folder, 'views', left.seen.file), ...(left.seen.large ? { large: join(folder, 'views', left.seen.large) } : {}), name: left.seen.name, stage: at, width: left.seen.width, height: left.seen.height });
      await save();
      if (trouble !== null) {
        const printed = result.printed.trim() ? `It printed:\n${result.printed.slice(-1500)}\n\n` : '';
        const names = live[at - 1]?.result.left?.names ?? [];
        let mended: ProgramStage | null = null;
        // What stopped once is not run again as it was.
        while (!mended) {
          if (used.crash >= mendQuestions.crash) { record.program = program; throw new Refused(`The program did not run to its end. ${errorLine(trouble)}`); }
          onStep(`Stage ${at + 1} stopped and is written again`, { does: 'mend', stage: at, of: program.length, ...titleOf(stage), why: errorLine(trouble) });
          mended = await writeAgain('crash', [...(isNamedStage(stage) ? [] : first), `${oneStageSaid(wish, program, at, names)}\n\n${printed}It stopped:\n${trouble}\n${goneSaid(stage.code, names)}`], program, stage, names);
        }
        program = program.with(at, mended);
        continue;
      }
      if (question) throw new Refused(question, question);
      if (look !== null && !isPassed && !(answered.has(stage) && at < program.length - 1)) {
        looks += 1;
        onStep(`It stops to look: ${look}`, { does: 'goOn', stage: at, of: program.length, ...titleOf(stage), why: look });
        // What a program with stages had planned after this is written anew by what is seen.
        program = await goOn(program.slice(0, at + 1), result);
        answered.add(stage);
      }
      if (finished) {
        const name = `try-${tries += 1}`, lies = join(folder, 'tries', name);
        await mkdir(lies);
        // The next try writes over the desk's own `result`.
        for (const file of files) await copyFile(join(folder, 'result', file), join(lies, file));
        const lefts = live.map((one) => one.result.left), code = live.map((one) => one.stage.code).join('\n');
        onMade({ files: files.map((file) => join(lies, file)), note: finished.note, code });
        return {
          ...ownFaults(result.stepsEnd, live), name, files: files.map((file) => join(lies, file)), note: finished.note, remarks: finished.doubts ?? [], program: program.slice(0, at + 1), goals: record.goals, code, names: lefts.map((one) => one?.names ?? []),
          stages: lefts.map((one, n) => ({ title: program[n]!.title, picture: one?.seen ? { path: join(folder, 'views', one.seen.file), width: one.seen.width, height: one.seen.height } : null })),
        };
      }
      at += 1;
    }
  };

  let best: Made | null = null, judged: Judged | null = null, isByLook = false;
  const go = async (eye: Awaited<ReturnType<typeof openResultEye>>): Promise<OneGoEnd> => {
    const words = await Promise.all(texts.map(async (path) => wordsOf(basename(path), await readFile(path, 'utf8'))));
    const given = eye.photos.flatMap(({ name, outline, says, view }): Said[] => [`Given: ${name} (${says}):`, ...(view ? [{ jpeg: view }] : []), ...(outline ? [outline] : [])]);
    first = [...given, ...earlier, [...words, `The wish:\n${wish}`].join('\n\n')];
    onStep('The program is written', { does: 'write' });
    const program = programIn(await write('program', first)) ?? programIn(await write('program', [...first, `${NO_BLOCK} Write the program as one whole block, shorter.`]));
    if (program === null) throw new Refused('No program came back.');
    best = await runProgram(stagesOf(program));
    isByLook = (redoFor ?? (writer === 'lead' ? 'look' : 'code')) === 'look';
    const measuredOf = async (made: Made): Promise<Measured> => {
      onStep(isByLook ? 'The result is measured and looked at' : 'The result is measured', { does: 'measure' });
      const raw = await eye.measure(wish, made);
      return { ...raw, findings: [...raw.findings, ...made.own].map(placed(made.program)) };
    };
    /** The look costs answers: where it moves nothing, it waits for the result that stands. */
    const held = async (made: Made): Promise<{ readonly measured: Measured; readonly judged: Judged }> => {
      const measured = await measuredOf(made);
      // What code found of the first result is told also where the look at it is cut off.
      return { measured, judged: isByLook ? await eye.look(wish, made, measured, signal).catch((error: unknown) => { if (signal.aborted) judged ??= { ...measured, unseen: 'Nobody could look at the result.' }; throw error; }) : { ...measured, unseen: null } };
    };
    /** A doubt is mended only if both say so, the look at the new result and the two beside each other: so they go side by side, and the long one ends where the short one has said no. */
    const heldBeside = async (older: Made, newer: Made, finding: Finding): Promise<{ readonly measured: Measured; readonly judged: Judged | null }> => {
      const measured = await measuredOf(newer), stop = new AbortController(), looking = eye.look(wish, newer, measured, AbortSignal.any([signal, stop.signal])), ended = looking.then(() => undefined, () => undefined);
      try { return { measured, judged: await eye.compare(wish, older, newer, finding, signal) === 'better' ? await looking : null }; } finally { stop.abort(); await ended; }
    };
    const nobodyLooked = 'Nobody could look at the result.';
    const tellChecked = (made: Made, seen: Judged): void => { onChecked({ files: made.files, doubts: endOf(made, seen).doubts, findings: seen.findings, ownDoubts: ownDoubtsOf(made, seen) }); };
    let standing = await held(best);
    judged = standing.judged;
    tellChecked(best, isByLook ? judged : { ...judged, unseen: nobodyLooked });
    const inVain = new Set<number>(), seenCodes = new Set<string>();
    while (used.redo < mendQuestions.redo && !taint.writer && !taint.eye) {
      // Every stage gets one try. After one in vain it gets another for what code is certain of, or an eye sees at a normal look and can point at: of the small things none was ever mended so.
      const at = worstStage(judged.findings.filter((one) => byCode(one) || one.stage === null || !inVain.has(one.stage) || (one.weight === 2 && one.at !== null)), inVain);
      if (at === null) break;
      const older: Made = best, before: Judged = judged, findings = before.findings.filter((one) => one.stage === at && moves(one)).sort((a, b) => Number(byCode(b)) - Number(byCode(a)) || b.weight - a.weight), left = older.stages[at]!.picture, { length } = older.program;
      const told = (isKept: boolean, why: string): void => { record.redos.push({ stage: at, findings: findings.map((one) => one.why), isKept, why }); if (!isKept) inVain.add(at); };
      onStep(`Stage ${at + 1} is done again: ${findings[0]!.why}`, { does: 'redo', stage: at, of: older.program.length, ...titleOf(older.program[at]!), why: findings[0]!.why });
      const close: Said[] = [];
      for (const one of findings.slice(0, MOST_CLOSE)) close.push(...await eye.closeUp(older, one));
      const next = await redoneFrom(older, at, [
        ...given, 'The result now:', ...eye.wholeOf(older, findings.map(({ picture }) => picture)), ...close, ...(left ? [`What the stage “${older.program[at]!.title}” left, small:`, { jpeg: left.path }] : []),
        [...words, `The wish:\n${wish}`, `The program:\n\`\`\`python\n${programSaid(older.program)}\n\`\`\``, `The result was checked. What is wrong shows ${[...new Set(findings.map((one) => placeSaid(one, older.files.length)))].join(', and ')}.${length === 1 ? '' : ` ${ANY_STAGE}`}\n${findings.map((one) => `- ${one.why} (${placeSaid(one, older.files.length)})${one.mend ? ` ${one.mend}` : ''}`).join('\n')}`, ...(inVain.has(at) ? ['It was written anew once and became no better: do it in another way.'] : []), 'Mend that and leave what is right.'].join('\n\n'),
      ]), code = next && programSaid(next);
      if (!next || !code || code === programSaid(older.program) || seenCodes.has(code)) { told(false, next ? 'The same program came back.' : NO_MEND); continue; }
      seenCodes.add(code);
      let newer: Made;
      try { newer = await runProgram(next); } catch (error) { if (!(error instanceof Refused)) throw error; told(false, error.message); continue; }
      const finding = mainOf(findings as [Finding, ...Finding[]]), isCertain = byCode(finding), fresh = isByLook && !isCertain ? await heldBeside(older, newer, finding) : await held(newer), now = fresh.judged;
      if (taint.writer || taint.eye) break;
      const of = (all: Judged): number => weightOf(isCertain ? all.findings.filter(byCode) : all.findings), isLess = now !== null && now.unseen === null && of(now) < of(before);
      // What code is certain of needs no eye to be better; it is only not to be paid for with a picture that is worse.
      const isKept = isLess && (!isCertain || await eye.compare(wish, older, newer, finding, signal) !== 'worse');
      if (taint.writer || taint.eye) break;
      told(isKept, isKept ? 'Less speaks against it.' : isLess || now === null ? 'It was not seen to be better, or the picture was worse.' : 'No less speaks against it.');
      if (isKept) { if (eyeAnswered) eyeInfluencedBest = true; best = newer; standing = { measured: fresh.measured, judged: now }; judged = now; tellChecked(best, isByLook ? judged : { ...judged, unseen: nobodyLooked }); }
      await save();
    }
    if (!isByLook) {
      judged = { ...judged, unseen: nobodyLooked };
      onStep('The result is looked at', { does: 'look' });
      judged = await eye.look(wish, best, standing.measured, signal);
      tellChecked(best, judged);
    }
    return endOf(best, judged);
  };

  const restOf = async ({ question }: Refused): Promise<Pick<OneGoEnd, 'unchecked'>> => { const unchecked = question === null ? await desk.rest(join(folder, 'unchecked')) : null; return unchecked ? { unchecked } : {}; };
  try {
    const eye = await openResultEye({ folder: join(folder, 'eye'), photos, signal, store: join(folder, 'store'), tools, ...own }, ask, photoNames);
    let end: OneGoEnd;
    try { end = await go(eye); } catch (error) {
      if (taint.writer || (taint.eye && eyeInfluencedBest)) {
        const fatal = (taint.writer ?? taint.eye)!;
        record.program = [];
        record.findings = [];
        record.redos.length = 0;
        record.brokeOff = fatal.message;
        record.end = null;
        throw fatal;
      }
      const made = best as Made | null, seen = judged as Judged | null, known = seen ?? { findings: [], unseen: 'Nobody could look at the result.', notSeen: [], broken: [], facts: [] };
      if (!made && (signal.aborted || !(error instanceof Refused))) throw error;
      // What was made is handed over, whatever broke off the rest.
      if (made) record.brokeOff = error instanceof Error ? error.message : String(error);
      if (made && signal.aborted) end = { ...endOf(made, { ...known, unseen: null }, `${endedBy(signal)} before ${isByLook && known.unseen === null ? 'it was mended to the end' : 'anybody had finished checking it'}.`), isCutOff: true };
      else end = made ? endOf(made, known, seen ? 'The mending broke off before its end.' : '') : { end: 'refused', files: [], note: (error as Refused).message, doubts: [], question: (error as Refused).question, ...await restOf(error as Refused) };
    } finally { await eye.close(); }
    if (taint.writer || (taint.eye && eyeInfluencedBest)) {
      const fatal = (taint.writer ?? taint.eye)!;
      record.program = [];
      record.findings = [];
      record.redos.length = 0;
      record.brokeOff = fatal.message;
      record.end = null;
      throw fatal;
    }
    const made = best as Made | null;
    let seen = judged as Judged | null;
    if (taint.eye) {
      record.redos.length = 0;
      if (seen) {
        seen = { ...seen, findings: seen.findings.filter(byCode), unseen: 'Nobody could look at the result.', notSeen: [], settled: [] };
        if (made) end = endOf(made, seen);
      }
    }
    if (made) { record.program = made.program; record.goals = made.goals; }
    if (seen) { record.findings = seen.findings; record.facts = seen.facts; record.unread = seen.unread ?? []; record.broken = seen.broken; }
    record.end = end;
    return { end, record, made: made && { shown: eye.wholeOf(made, []), ownDoubts: ownDoubtsOf(made, seen ?? {}) } };
  } finally { await save(); await desk.close(); }
}
