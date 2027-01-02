/** A job with a program that is there already, run at the desk as `npm run ask -- python --run` runs one, and what it tells turned into rows. No model is asked. */
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { parseImageMetadataDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';

import type { DeskEndedRow, DeskFile, DeskProgramJob, DeskRow, DeskStoppedRow } from '../../desktop/scripts/pydesk/deskRows';
import type { DeskTools, MoreTools } from '../../desktop/scripts/pydesk/deskToolsPort';
import { HANDED, runOwnProgram, type OwnFinding, type OwnStage, type OwnTry } from '../../desktop/scripts/pydesk/ownProgram';
import { stagesOf } from '../../desktop/scripts/pydesk/programStages';
import type { AskModel } from '../../desktop/scripts/pydesk/resultEye';
import { STAGE_MOST } from './jobLimits';

type WithoutAt<Row> = Row extends DeskRow ? Omit<Row, 'at'> : never;
/** Its time is put on a row where it is written. */
export type Told = WithoutAt<DeskRow>;
export type LastRow = Omit<DeskEndedRow, 'at'> | Omit<DeskStoppedRow, 'at'>;
export interface JobPorts {
  /** The job's own, for all that it writes. What was handed in lies in `handed` of it. */
  readonly folder: string;
  /** Opened for this job, and closed by whoever opened them. */
  readonly tools: DeskTools;
  /** Whoever started the host answers. */
  readonly ask: AskModel;
  readonly signal: AbortSignal;
  readonly tell: (row: Told) => void;
}

const HEAD = 256 * 1024;
export const MOST_WHY = 4000;
/** `# stage 2: lay it` says the same as `# stage: lay it`. */
const NUMBERED = /^(# ?stage)[ \t]+\d+[ \t]*[:.)–-]/gimu;
const SAYS: Readonly<Record<string, string>> = {
  find: 'Looking for what is in the picture', cutout: 'Cutting it out', edge: 'Finishing its edge', recolor: 'Changing a color', match: 'Matching light and color', relight: 'Changing the light', shadow: 'Laying a shadow', clear: 'Clearing something away', text: 'Setting the words',
  doc: 'Making the layered file', layered: 'Reading the layered file', layered_take: 'Taking a layer from the file', layered_set: 'Updating the layered file', print: 'Printing it on', print_on: 'Printing it on', shading_of: 'Reading folds and shading', sticker: 'Making a sticker', paragraph: 'Setting the words', plate: 'Setting the words', text_on_arc: 'Setting the words', write_on: 'Finding room for the words',
};
const saysOf = (tool: string): string => SAYS[tool] ?? 'Working on the picture';
const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

export function sizeOf(path: string): { readonly width: number; readonly height: number } | null {
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { const head = new Uint8Array(HEAD), read = readSync(file, head, 0, HEAD, 0); return parseImageMetadataDimensionsFromPrefix(head.subarray(0, read), fstatSync(file).size); } finally { closeSync(file); }
}

/** The same tools; each call is told when it begins and when it is over. `onAnswer`: that tool has answered. */
export function toldTools(tools: DeskTools, tell: JobPorts['tell'], next: () => number, onAnswer: (tool: string) => void = () => undefined): DeskTools {
  const told = async <T,>(tool: string, work: () => Promise<T>): Promise<T> => {
    const call = next(), from = performance.now(), row = (went: 'begun' | 'done' | 'failed'): void => { tell({ is: 'tool', call, tool, says: saysOf(tool), went, ms: went === 'begun' ? null : Math.round(performance.now() - from), by: null }); };
    row('begun');
    let went: 'done' | 'failed' = 'failed';
    try { const made = await work(); went = 'done'; onAnswer(tool); return made; } finally { row(went); }
  };
  const allTold = (more: MoreTools): MoreTools => Object.fromEntries(Object.entries(more).map(([tool, read]): [string, MoreTools[string]] => [tool, (args, pictures) => {
    const call = read(args, pictures);
    return call && { ...call, make: (photos, signal) => told(tool, () => call.make(photos, signal)) };
  }]));
  return {
    name: tools.name, close: () => { tools.close(); },
    find: (...asked) => told('find', () => tools.find(...asked)),
    cutout: (...asked) => told('cutout', () => tools.cutout(...asked)),
    more: async () => allTold(typeof tools.more === 'function' ? await tools.more() : tools.more ?? {}),
  };
}

export async function runProgramJob({ photos, program: text, texts = [] }: DeskProgramJob, { folder, signal, tell, tools }: JobPorts): Promise<LastRow> {
  const from = performance.now(), names = [...photos, ...texts], handed = (name: string): string => join(folder, 'handed', name), missing = names.filter((name) => !isFile(handed(name)));
  if (missing.length) return { is: 'stopped', by: 'trouble', why: `Never handed in: ${missing.join(', ')}.` };
  const home = realpathSync(folder), inJob = (path: string): string => relative(home, path), program = text.replace(NUMBERED, '$1:'), stages = stagesOf(program), answered = new Set<string>();
  let calls = 0, begun = -1, kept = 0;
  const next = (): number => calls += 1;
  const begin = (stage: number): void => {
    if (stage === begun || !stages[stage]) return;
    begun = stage;
    tell({ is: 'step', does: 'run', says: stages.length === 1 ? 'Running the program' : `Stage ${(stage + 1).toString()} of ${stages.length.toString()}`, stage, of: stages.length, title: stages[stage].title, why: null });
  };
  /** What stands behind cg.finish does not run. Where it was not reached after all, the next stage tells its beginning with its end. */
  const goOn = (stage: number): void => {
    if (/\bcg\.finish\(/u.test(stages[stage]!.code)) tell({ is: 'step', does: 'measure', says: 'Measuring the result', stage: null, of: null, title: null, why: null });
    else begin(stage + 1);
  };
  const tellStage = ({ calls: made, isKept, left, stage: nth, stopped, trouble, views }: OwnStage): void => {
    const stage = nth - 1;
    // All that are kept come in one go, and only after the last of them something runs.
    if (isKept) { kept = nth; queueMicrotask(() => { if (kept === nth) goOn(stage); }); return; }
    begin(stage);
    for (const { isKept: wasThere, ms, tool, wrong } of made) {
      if (wrong === undefined) answered.add(tool);
      if (wasThere) tell({ is: 'tool', call: next(), tool, says: saysOf(tool), went: 'kept', ms, by: null });
    }
    for (const { at: [x0 = 0, y0 = 0, x1 = 0, y1 = 0], path, scale } of views) { const size = sizeOf(path); if (size) tell({ is: 'view', of: 'view', file: inJob(path), width: size.width, height: size.height, stage, name: null, place: [x0, y0, x1, y1], scale }); }
    if (left) { const size = sizeOf(left.path); if (size) tell({ is: 'view', of: 'stage', file: inJob(left.path), width: size.width, height: size.height, stage, name: left.name, place: null, scale: null }); }
    if (stopped === 'time') tell({ is: 'limit', limit: 'cell-ms', value: STAGE_MOST.ms, says: `One stage ran longer than ${(STAGE_MOST.ms / 1000).toString()} seconds.` });
    if (stopped === 'memory') tell({ is: 'limit', limit: 'cell-mb', value: STAGE_MOST.mb, says: `One stage took more than ${STAGE_MOST.mb.toString()} MB of memory.` });
    if (trouble === null) goOn(stage);
  };
  // A job that goes on tells first which stages are there from before.
  if (!isFile(join(folder, 'own.json'))) begin(0);
  let ran = 0, stopped: OwnStage | null = null;
  const { end, made, question, unchecked } = await runOwnProgram({
    folder, given: names.map(handed), tools: toldTools(tools, tell, next), program, name: 'program.py', signal, limits: STAGE_MOST,
    onStage: (one) => { ran = one.stage; stopped = one.trouble === null ? null : one; tellStage(one); },
  });
  const madeBy = (): Pick<DeskEndedRow, 'engine' | 'model' | 'tools'> => ({ engine: 'python', model: null, tools: [...answered] });
  const ended = (how: DeskEndedRow['end'], note: string, files: readonly DeskFile[] = []): LastRow => ({ is: 'ended', end: how, ...madeBy(), files, note, stages: ran, redos: 0, answers: 0, usd: 0, seconds: Math.round((performance.now() - from) / 100) / 10 });
  if (made) {
    const files = filesOf(made, inJob), { doubts = [], findings = [] } = made.check ?? {};
    tell({ is: 'try', try: 1, went: 'made', files, note: made.note, why: null, ...madeBy() });
    const doubt = ({ at, file, why }: OwnFinding, more: { readonly weight: 2 | null; readonly isUnsure?: true }): void => { tell({ is: 'doubt', by: 'code', why, try: 1, picture: made.files.indexOf(file), place: at, stage: null, ...more }); };
    for (const one of findings) doubt(one, { weight: 2 });
    for (const one of doubts) doubt(one, { weight: null, isUnsure: true });
    // What was not measured is not known to be right, and a result that stayed behind is not left out in silence.
    const broken = [...(made.missing ?? []).map(notHanded), ...(made.check?.broken ?? ['No result was measured.'])];
    for (const why of broken) tell({ is: 'doubt', by: 'code', why: why.replaceAll(home, 'the folder of the job').slice(0, MOST_WHY), try: 1, picture: null, place: null, stage: null, weight: null });
    return ended(findings.length || broken.length ? 'in doubt' : 'done', made.note, files);
  }
  if (end === 'stopped') {
    if (unchecked?.files.length) tell({ is: 'try', try: 1, went: 'made', files: filesOf({ folder: unchecked.folder, files: unchecked.files, beside: [] }, inJob), note: unchecked.note, why: 'The program stopped before its end, so nobody has checked these.', ...madeBy() });
    const { stopped: by = null, trouble = '' } = stopped as OwnStage | null ?? {};
    return { is: 'stopped', by: by === 'time' || by === 'memory' ? 'limit' : 'trouble', why: trouble?.slice(0, MOST_WHY) ?? null, ...madeBy() };
  }
  if (end === 'asks') { tell({ is: 'question', question: 1, by: 'program', asks: question ?? '', choices: [], answer: null, answeredBy: null }); return ended('refused', 'The program asks something, and an answer cannot reach it yet.'); }
  return ended('refused', 'The program ran to its end and handed nothing over.');
}

const notHanded = (one: string): string => `Not handed over: ${one}.`;
/** What a program had handed over where its job ended before that was told, such as by a stop while it was measured: of the last try, and only once all its files were written anew (pydesk/forPerson.ts). */
export function handedOver(folder: string): Told | null {
  try {
    const home = realpathSync(folder), tries = join(home, 'tries'), last = Math.max(...readdirSync(tries).map((name) => Number(/^try-(\d+)$/u.exec(name)?.[1] ?? 0))), made = join(tries, `try-${last.toString()}`);
    const { beside, files, missing = [], note } = JSON.parse(readFileSync(`${made}${HANDED}`, 'utf8')) as Pick<OwnTry, 'beside' | 'files' | 'missing' | 'note'>;
    if (!files.length) return null;
    return { is: 'try', try: 1, went: 'made', files: filesOf({ folder: made, files, beside }, (path) => relative(home, path)), note, why: ['The job ended before code had measured it.', ...missing.map(notHanded)].join(' ').slice(0, MOST_WHY), engine: 'python', model: null };
  } catch { return null; }
}

/** Nobody looked at any of them: code alone measured the first ones, and what was saved beside them not even that. */
function filesOf({ beside, files, folder }: Pick<OwnTry, 'beside' | 'files' | 'folder'>, inJob: (path: string) => string): readonly DeskFile[] {
  return [...files, ...beside].map((file) => { const path = join(folder, file), size = sizeOf(path); return { file: inJob(path), name: file, width: size?.width ?? null, height: size?.height ?? null, isUnseen: true }; });
}
