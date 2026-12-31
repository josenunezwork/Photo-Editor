/**
 * A wish in one go: a model writes one Python program in stages, our code runs it stage by stage at the desk, checks the result once, and has only
 * the stage redone that a finding belongs to. The stages are for our code; the writer sees nothing between them. The request's folder holds the
 * record: the desk's own (pyDesk.ts), `tries` (the results of each try), `eye` (the desk that measures and shows) and `go.json`.
 */
import { copyFile, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { deskGuide } from './deskGuide';
import type { DeskTools } from './deskToolsPort';
import type { CellLimits, StageLeft } from './kernelProcess';
import { namesUsedLater, programIn, stageIn, stagesOf, type ProgramStage } from './programStages';
import { openPyDesk, type CellResult } from './pyDesk';
import { openResultEye, type AskModel, type Finding, type Judged, type MadeResult, type Question, type Said } from './resultEye';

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
  readonly onStep?: (step: string) => void;
  readonly limits?: Partial<CellLimits>;
  readonly env?: string;
}
export interface OneGoEnd {
  /** `done`: nothing speaks against it. `in doubt`: there is a result, and `doubts` says what is not true of it. `refused`: there is none, and `note` says why. */
  readonly end: 'done' | 'in doubt' | 'refused';
  readonly files: readonly string[];
  readonly note: string;
  readonly doubts: readonly string[];
}
export interface GoRecord {
  readonly is: 'creative-gates-one-go';
  readonly version: 1;
  readonly wish: string;
  /** Every stage as it was run, in order, the stopped and the redone ones, too. `picture` lies in `views`. */
  readonly ran: { readonly stage: number; readonly title: string; readonly code: string; readonly cell: number; readonly printed: string; readonly why: string | null; readonly ms: number; readonly picture: string | null }[];
  /** The program behind the result that stands, and what was said of it. */
  program: readonly ProgramStage[];
  goals: readonly string[];
  findings: readonly Finding[];
  facts: readonly string[];
  /** Checks that failed themselves. */
  broken: readonly string[];
  readonly redos: { readonly stage: number; readonly findings: readonly string[]; readonly isKept: boolean; readonly why: string }[];
  readonly answers: { readonly to: Question['to']; readonly about: Question['about']; readonly usd: number; readonly ms: number }[];
  end: OneGoEnd | null;
}

const MOST_CRASHES = 3, MOST_REDOS = 2, MOST_TEXT = 6000, MOST_CLOSE = 2, NO_BLOCK = 'No whole ```python block was found in that answer.';
const ONLY = 'Write this ONE stage anew, whole, as one ```python block. The other stages stay as they are.';

/** Ends the run without a result, in words for the person. */
class Refused extends Error {}
interface Live { readonly stage: ProgramStage; readonly isGood: boolean; readonly result: CellResult }
interface Made extends MadeResult { readonly note: string; readonly program: readonly ProgramStage[]; /** In memory after each stage. */ readonly names: readonly StageLeft['names'][] }

const weightOf = ({ findings }: Judged): number => findings.reduce((sum, { weight }) => sum + weight, 0);
/** The stage that most speaks against, the earliest of equals; one that was redone in vain comes after all others. */
function worstStage({ findings }: Judged, inVain: ReadonlySet<number>): number | null {
  const by = new Map<number, number>();
  for (const { stage, weight } of findings) if (stage !== null) by.set(stage, (by.get(stage) ?? 0) + weight);
  return [...by].sort(([a, one], [b, other]) => Number(inVain.has(a)) - Number(inVain.has(b)) || other - one || a - b)[0]?.[0] ?? null;
}
const endOf = ({ files, note }: Made, { findings, unseen }: Judged, brokeOff = ''): OneGoEnd => {
  const doubts = [...findings.map(({ why }) => why), unseen ?? '', brokeOff].filter(Boolean);
  return { end: doubts.length ? 'in doubt' : 'done', files, note, doubts };
};
const placeSaid = ({ at, picture }: Finding, many: number): string => `${at ? `at (${at.join(', ')}) of the result` : 'in all of the result'}${many > 1 ? `, picture ${picture + 1}` : ''}`;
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

export async function goInOneGo({ ask: send, env, folder: asked, limits, onStep = () => undefined, photos, signal, texts = [], tools, wish }: OneGoAsk): Promise<{ readonly end: OneGoEnd; readonly record: Readonly<GoRecord> }> {
  await mkdir(join(asked, 'tries'), { recursive: true });
  const folder = await realpath(asked), photoNames = photos.map((path) => basename(path)), own = env ? { env } : {};
  if ((await readdir(join(folder, 'tries'))).length) throw new Error('This folder holds a run already.');
  const record: GoRecord = { is: 'creative-gates-one-go', version: 1, wish, ran: [], program: [], goals: [], findings: [], facts: [], broken: [], redos: [], answers: [], end: null };
  const save = (): Promise<void> => writeFile(join(folder, 'go.json'), `${JSON.stringify(record, null, 1)}\n`);
  const opening = openPyDesk({ folder, photos: [...photos, ...texts], tools, isStaged: true, ...(limits ? { limits } : {}), ...own }), reading = deskGuide(env);
  const [guide, desk] = await Promise.all([reading, opening]).catch(async (error: unknown) => { await opening.then((one) => one.close(), () => undefined); throw error; });

  const ask: AskModel = async (question, stop) => {
    const from = performance.now(), tell = async (usd: number): Promise<void> => { record.answers.push({ to: question.to, about: question.about, usd, ms: Math.round(performance.now() - from) }); await desk.addSpent(usd); };
    try { const answer = await send(question, stop); await tell(answer.usd); return answer; } catch (error) { await tell((error as { readonly usd?: number }).usd ?? 0); throw error; }
  };
  const write = async (about: Question['about'], said: readonly Said[]): Promise<string> => { signal.throwIfAborted(); return (await ask({ to: 'writer', about, page: guide, said }, signal)).text; };

  /** The stages that lie in the memory of the process, in order. */
  const live: Live[] = [];
  let crashes = 0, tries = 0;
  /** Runs the program from its first stage that does not lie in memory already. */
  const runProgram = async (wanted: readonly ProgramStage[]): Promise<Made> => {
    let program = wanted;
    const other = live.findIndex(({ isGood, stage }, n) => !isGood || stage.code !== program[n]?.code);
    for (let at = other < 0 ? live.length : other; ;) {
      signal.throwIfAborted();
      const stage = program[at]!;
      onStep(`Stage ${at + 1} of ${program.length}: ${stage.title}`);
      const result = await desk.run(stage.code, undefined, live[at]?.result.cell), { asked: question, finished, left } = result, files = finished?.files ?? [];
      const nothing = !finished ? at === program.length - 1 ? 'The program ended without cg.finish(result, note).' : null : files.length ? null : 'cg.finish handed over no file that can be read.', trouble = result.why ?? (question ? null : nothing);
      live.splice(at);
      live.push({ stage, isGood: trouble === null, result });
      record.ran.push({ stage: at, title: stage.title, code: stage.code, cell: result.cell, printed: result.printed, why: trouble, ms: result.ms, picture: left?.seen?.file ?? null });
      if (result.goals) record.goals = result.goals;
      await save();
      if (trouble !== null) {
        if (crashes >= MOST_CRASHES) throw new Refused(`The program did not run to its end. ${trouble.split('\n').at(-1)!}`);
        crashes += 1;
        onStep(`Stage ${at + 1} stopped and is written again`);
        const printed = result.printed.trim() ? `It printed:\n${result.printed.slice(-1500)}\n\n` : '';
        const mended = stageIn(await write('crash', [`${oneStageSaid(wish, program, at, live[at - 1]?.result.left?.names ?? [])}\n\n${printed}It stopped:\n${trouble}\n\n${ONLY}`]), stage);
        if (mended) program = program.with(at, mended);
        continue;
      }
      if (question) throw new Refused(question);
      if (finished) {
        const name = `try-${tries += 1}`, lies = join(folder, 'tries', name);
        await mkdir(lies);
        // The next try writes over the desk's own `result`.
        for (const file of files) await copyFile(join(folder, 'result', file), join(lies, file));
        const lefts = live.map((one) => one.result.left);
        return {
          name, files: files.map((file) => join(lies, file)), note: finished.note, program: program.slice(0, at + 1), goals: record.goals, names: lefts.map((one) => one?.names ?? []),
          stages: lefts.map((one, n) => ({ title: program[n]!.title, picture: one?.seen ? { path: join(folder, 'views', one.seen.file), width: one.seen.width, height: one.seen.height } : null })),
        };
      }
      at += 1;
    }
  };

  let best: Made | null = null, judged: Judged | null = null;
  const go = async (eye: Awaited<ReturnType<typeof openResultEye>>): Promise<OneGoEnd> => {
    const words = await Promise.all(texts.map(async (path) => `Given: ${basename(path)}, in ../given:\n${(await readFile(path, 'utf8')).slice(0, MOST_TEXT)}`));
    const given = eye.photos.flatMap(({ name, says, view }): Said[] => [`Given: ${name} (${says}):`, { jpeg: view }]), first: Said[] = [...given, [...words, `The wish:\n${wish}`].join('\n\n')];
    onStep('The program is written');
    const program = programIn(await write('program', first)) ?? programIn(await write('program', [...first, `${NO_BLOCK} Write the program as one whole block, shorter.`]));
    if (program === null) throw new Refused('No program came back.');
    best = await runProgram(stagesOf(program));
    onStep('The result is looked at');
    judged = await eye.judge(wish, best, signal);
    const inVain = new Set<number>();
    for (let turn = 0; turn < MOST_REDOS; turn += 1) {
      const at = worstStage(judged, inVain);
      if (at === null) break;
      const older: Made = best, before: Judged = judged, findings = before.findings.filter(({ stage }) => stage === at).sort((a, b) => b.weight - a.weight), stage = older.program[at]!, left = older.stages[at]!.picture;
      const told = (isKept: boolean, why: string): void => { record.redos.push({ stage: at, findings: findings.map((one) => one.why), isKept, why }); if (!isKept) inVain.add(at); };
      onStep(`Stage ${at + 1} is done again: ${findings[0]!.why}`);
      const close: Said[] = [];
      for (const one of findings.slice(0, MOST_CLOSE)) close.push(...await eye.closeUp(older, one));
      const reply = await write('redo', [
        ...given, 'The result now:', ...eye.wholeOf(older), ...close, ...(left ? ['What this stage left, small:', { jpeg: left.path }] : []),
        [...words, oneStageSaid(wish, older.program, at, older.names[at - 1] ?? []), `The result was looked at. What is wrong comes from this stage:\n${findings.map((one) => `- ${one.why} (${placeSaid(one, older.files.length)})`).join('\n')}`, ...(inVain.has(at) ? ['It was written anew once and became no better: do it in another way.'] : []), `Mend that and leave what is right. ${ONLY}`].join('\n\n'),
      ]), next = stageIn(reply, stage);
      if (!next || next.code === stage.code) { told(false, next ? 'The same stage came back.' : NO_BLOCK); continue; }
      let newer: Made;
      try { newer = await runProgram(older.program.with(at, next)); } catch (error) { if (!(error instanceof Refused)) throw error; told(false, error.message); continue; }
      onStep('The new result is looked at');
      const now = await eye.judge(wish, newer, signal), isLess = now.unseen === null && weightOf(now) < weightOf(before), isKept = isLess && await eye.isBetter(wish, older, newer, findings[0]!, signal);
      told(isKept, isKept ? 'Less speaks against it, at the place and as a whole.' : isLess ? 'At the place or as a whole it was not seen to be better.' : 'No less speaks against it.');
      if (isKept) { best = newer; judged = now; }
      await save();
    }
    return endOf(best, judged);
  };

  try {
    const eye = await openResultEye({ folder: join(folder, 'eye'), photos, store: join(folder, 'store'), tools, ...own }, ask, photoNames);
    let end: OneGoEnd;
    try { end = await go(eye); } catch (error) {
      const made = best as Made | null, seen = judged as Judged | null;
      if (signal.aborted || (!made && !(error instanceof Refused))) throw error;
      // What was made is handed over, whatever broke off the rest.
      end = made ? endOf(made, seen ?? { findings: [], unseen: 'Nobody could look at the result.', broken: [], facts: [] }, seen ? 'The mending broke off before its end.' : '') : { end: 'refused', files: [], note: (error as Error).message, doubts: [] };
    } finally { await eye.close(); }
    const made = best as Made | null, seen = judged as Judged | null;
    if (made) { record.program = made.program; record.goals = made.goals; }
    if (seen) { record.findings = seen.findings; record.facts = seen.facts; record.broken = seen.broken; }
    record.end = end;
    return { end, record };
  } finally { await save(); await desk.close(); }
}
