/**
 * A program that somebody else wrote, such as a person's own coding agent, run at the desk with no model asked. The folder of the request stays: the
 * next run does over only what comes from the first changed stage on. Its record is the desk's own (pyDesk.ts), `own.json`, `tries` (what each whole
 * run handed over, and what code measured of it) and `eye` (the desk that measures results and shows files; no program runs in there).
 */
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';

import { MEASURE_MS, PROGRAM_MS } from './deskLimits';
import type { DeskTools, Place } from './deskToolsPort';
import { noFile, stayedFor, takeForPerson } from './forPerson';
import { isRecord } from './frames';
import { handIn, layOver, markOf } from './handIn';
import type { CellLimits, EndFault, StageLeft } from './kernelProcess';
import { isNamedStage, stagesOf, type ProgramStage } from './programStages';
import { isPhotoFile } from './photoFile';
import { takePlain } from './plainFiles';
import { layWhole, NotBack, openPyDesk, type CellResult, type PyDesk } from './pyDesk';
import { filesIn, savedFor } from './savedFiles';

export interface OwnFolder {
  readonly folder: string;
  /** Photos, and files beside them: a program finds each by its name. */
  readonly given: readonly string[];
  /** Whoever opened them closes them. */
  readonly tools: DeskTools;
  /** One store for several requests; without it the request has its own. */
  readonly store?: string;
  readonly env?: string;
  /** Stop: whatever it is at ends, and every process with it. */
  readonly signal?: AbortSignal;
}
export interface OwnProgram extends OwnFolder {
  /** The text of a file, or the stages of a program that ran before. */
  readonly program: string | readonly ProgramStage[];
  /** Of the file it stands in: errors name its lines. */
  readonly name: string;
  readonly signal: AbortSignal;
  readonly onStage?: (one: OwnStage) => void;
  readonly limits?: Partial<CellLimits>;
  /** For whoever wants only the files. */
  readonly isUnmeasured?: boolean;
}
export interface OwnView { readonly path: string; readonly at: readonly number[]; readonly scale: number }
export interface OwnStage {
  /** From 1. */
  readonly stage: number; readonly of: number; readonly title: string;
  /** As it was before, so it did not run: this is what it said then. */
  readonly isKept: boolean;
  readonly printed: string;
  /** Why it stopped, with the lines of the file and the help of a function that was called wrongly. */
  readonly trouble: string | null;
  readonly stopped: CellResult['stopped'];
  readonly ms: number;
  /** Of the first stage that ran: how long it took until those before it were back in memory. */
  readonly backMs: number | null;
  readonly calls: CellResult['calls'];
  readonly views: readonly OwnView[];
  /** The last picture or mask that it made, small. */
  readonly left: { readonly path: string; readonly name: string; readonly isMask: boolean; readonly width: number; readonly height: number } | null;
  /** In memory after it. */
  readonly names: StageLeft['names'];
}
export interface OwnFinding { readonly id: string; readonly file: string; readonly why: string; readonly at: Place | null }
/** What code alone found. Nobody has looked. */
export interface OwnCheck { readonly findings: readonly OwnFinding[]; /** What code cannot tell from what may be right: signs of work, and what a tool says against a step that may not be seen in the result, or may be meant so. */ readonly doubts: readonly OwnFinding[]; readonly facts: readonly string[]; readonly views: readonly { readonly title: string; readonly path: string }[]; /** The checks that the goals called for. */ readonly checked: readonly string[]; /** Checks that failed themselves. */ readonly broken: readonly string[] }
/** What a whole run handed over. The files lie in `folder`. */
export interface OwnTry { readonly folder: string; /** What cg.finish was given. */ readonly files: readonly string[]; /** Saved beside that. */ readonly beside: readonly string[]; /** Left in `work`, each with the reason. */ readonly stayed?: readonly string[]; /** Those of them that cg.finish was given. */ readonly missing?: readonly string[]; /** What of a file is other than the program made it. */ readonly changed?: readonly string[]; readonly note: string; readonly goals: readonly string[]; readonly check: OwnCheck | null }
export interface OwnEnd {
  /** `asks`: ended by cg.ask. `open`: it ran to its end, and cg.finish is still to come. */
  readonly end: 'finished' | 'stopped' | 'asks' | 'open';
  /** The question of cg.ask, or what cg.look at the very end wants to see. */
  readonly question: string | null;
  readonly made: OwnTry | null;
  /** Nothing had changed, so nothing ran. */
  readonly isAgain: boolean;
}

interface OwnRecord { readonly is: 'creative-gates-own-program'; readonly version: 1; /** A print of all that the stages hang on beside their code. */ readonly ground: string; /** How many of the live cells are stages: looks come after them. */ readonly stages: number; readonly tries: number }

const PYTHON = resolve(import.meta.dirname, '../../python'), MOST_SHOWN = 4, MOST_BESIDE = 8, MOST_DOUBTS = 3, /** An iPhone photo is pixels under its old name by now (askReadable.ts). */ PICTURE = /\.(?:png|jpe?g|webp|tiff?|hei[cf])$/iu, LAYERED = /\.ps[db]$/iu, /** With these a thing is not to be as it was in its photo. */ TURNS = /\bcg\.(?:recolor|match|relight)\(/u;
const readJson = async (path: string): Promise<unknown> => readFile(path, 'utf8').then((text) => JSON.parse(text) as unknown, () => null);
/** Behind the name of a try: it lies there once all its files are written anew, before they are measured. */
export const HANDED = '.handed.json';
const lay = (path: string, value: object): Promise<void> => writeFile(path, `${JSON.stringify(value, null, 1)}\n`);
const isFile = (path: string): Promise<boolean> => lstat(path).then((one) => one.isFile(), () => false);
const texts = (value: unknown): readonly string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []);

/** All that a stage hangs on beside its code and the stages before it: what was given, the tools, and our own Python. */
async function groundOf(given: readonly string[], { name }: DeskTools, signal?: AbortSignal): Promise<string> {
  const made = createHash('sha256').update(name), own = (await filesIn(PYTHON)).filter((one) => /(?:^pinned\.json|\.py)$/u.test(one) && !/^test/u.test(one));
  for (const path of [...given, ...own.map((one) => join(PYTHON, one))]) made.update(`${basename(path)}\n`).update(await markOf(path, signal));
  return made.digest('hex');
}

/** The folder of a request, with what is given laid into it. What a run before it had and this one has not goes. */
async function openFolder({ folder, given, signal, tools }: OwnFolder): Promise<{ readonly home: string; readonly record: OwnRecord; readonly isSame: boolean; readonly save: (next: Partial<OwnRecord>) => Promise<void> }> {
  await mkdir(join(folder, 'given'), { recursive: true });
  const home = await realpath(folder), path = join(home, 'own.json'), was = await readJson(path) as OwnRecord | null, ground = await groundOf(given, tools, signal);
  let record: OwnRecord = { is: 'creative-gates-own-program', version: 1, stages: 0, tries: 0, ...was, ground };
  const names = new Set(given.map((one) => basename(one)));
  for (const name of await readdir(join(home, 'given'))) if (!names.has(name)) await rm(join(home, 'given', name), { recursive: true });
  for (const one of given) await handIn(one, join(home, 'given'));
  return { home, record, isSame: was?.ground === ground, save: async (next) => { record = { ...record, ...next }; await lay(path, record); } };
}

/** What that run handed over, or null where not all of it lies there still. */
async function tryIn(home: string, number: number): Promise<OwnTry | null> {
  const folder = join(home, 'tries', `try-${number}`), made = await readJson(`${folder}.json`) as OwnTry | null;
  return made?.folder === folder && (await Promise.all([...made.files, ...made.beside].map((file) => isFile(join(folder, file))))).every(Boolean) ? made : null;
}

/** `# stage 2: lay it` says the same as `# stage: lay it`. */
const NUMBERED = /^(# ?stage)[ \t]+\d+[ \t]*[:.)–-]/gimu;
/** The desk names a line by its cell; whoever wrote the file looks for it there. */
function inFile(name: string, lineOf: (cell: number, line: number) => number | null): (text: string) => string {
  const put = (whole: string, cell: string, line: string, said: (at: number) => string): string => { const at = lineOf(Number(cell), Number(line)); return at === null ? whole : said(at); };
  return (text) => text
    .replace(/\bline (\d+) of cell (\d+)/gu, (whole, line: string, cell: string) => put(whole, cell, line, (at) => `line ${at} of ${name}`))
    .replace(/"<cell (\d+)>", line (\d+)/gu, (whole, cell: string, line: string) => put(whole, cell, line, (at) => `"${name}", line ${at}`))
    .replace(/<cell (\d+)>:(\d+)/gu, (whole, cell: string, line: string) => put(whole, cell, line, (at) => `${name}:${at}`));
}
/** What went wrong, short: our own errors are known by the name they are called by, and of a tool that failed also what the app alone heard. */
function troubleOf({ calls, finished, stayed = [], why }: CellResult): string | null {
  if (why === null) return finished && !finished.files.length ? noFile(stayed) : null;
  const wrong = /^RuntimeError: cg\.\w+ did not work: /mu.test(why) ? calls.at(-1)?.wrong : undefined;
  return `${why.replace(/^cg\.told\.WrongCall: /mu, '').replace(/^cg\.\w+\.NothingFound/mu, 'cg.NothingFound')}${wrong && !why.includes(wrong) ? `\nThe app heard: ${wrong}` : ''}`;
}

interface Saved extends Required<Pick<OwnTry, 'changed' | 'stayed'>> { readonly taken: readonly string[] }
/** Writes what a program saved anew where the person gets it from: each file by where it lies and the name that it is to have. What may not go to a person, or cannot be written anew, stays where it is and takes no other with it. */
export async function takeSaved(files: readonly (readonly [from: string, name: string])[], to: string, signal?: AbortSignal): Promise<Saved> {
  const taken: string[] = [], stayed: string[] = [], changed: string[] = [], waiting = files.entries(), all: Awaited<ReturnType<typeof takeForPerson>>[] = [];
  // Three side by side: the packing of each works beside the others, and more of them would fill the memory. Layered files wait for each other (anewLayered.ts).
  await Promise.all([1, 2, 3].map(async () => { for (const [n, [from, name]] of waiting) all[n] = await takeForPerson(from, join(to, name), signal); }));
  for (const [n, [, name]] of files.entries()) {
    const one = all[n]!;
    if ('why' in one) { stayed.push(stayedFor(name, one.why)); continue; }
    taken.push(name);
    if (one.changed.length) changed.push(stayedFor(name, one.changed.join(', ')));
  }
  return { taken, stayed, changed };
}

/** A desk of its own for what is measured and shown, so that no program can change what is seen. */
async function openEye({ env, home, signal, store, tools }: { readonly home: string } & Pick<OwnFolder, 'env' | 'signal' | 'store' | 'tools'>, photos: readonly string[]): Promise<{ readonly run: (code: string) => Promise<{ readonly said: unknown; readonly views: readonly OwnView[]; readonly why: string | null }>; readonly lay: (path: string, name: string) => Promise<void>; readonly close: () => Promise<void> }> {
  const folder = join(home, 'eye'), eye = await openPyDesk({ folder, photos, store: store ?? join(home, 'store'), tools: { ...tools, close: () => undefined }, isLate: true, ...(signal ? { signal } : {}), ...(env ? { env } : {}) });
  // Looks from before are not looked at again.
  let from: number | undefined = eye.live()[0]?.cell;
  return {
    run: async (code) => {
      const { printed, views, why } = await eye.run(code, { ms: MEASURE_MS }, from);
      from = undefined;
      let said: unknown = null;
      try { said = JSON.parse(printed.trim().split('\n').at(-1)!); } catch { /* It said nothing for us. */ }
      // Beside the views of the program, so that one folder holds all there is to look at.
      const seen: OwnView[] = [];
      for (const { at, file, scale } of views) { const path = join(home, 'views', `look-${file}`); await layOver(join(folder, 'views', file), path); seen.push({ path, at, scale }); }
      return { said, why, views: seen };
    },
    // A program that still runs may put something else in the place of its own file.
    lay: async (path, name) => {
      const to = join(folder, 'given', name);
      if (!path.startsWith(join(home, 'work/'))) { await layOver(path, to); return; }
      const why = await takePlain(path, to, { signal });
      if (why) throw new Error(`${basename(path)} cannot be shown: ${why}.`);
    },
    close: () => eye.close(),
  };
}

/** The photos that a result is held against: all, or of a set those that the program read, for more at once would fill the memory. Where it read more, those that the result is named after; none where its name says none. */
function photosFor(file: string, photos: readonly string[], opened: ReadonlySet<string>): readonly string[] {
  const read = photos.filter((name) => opened.has(name));
  if (photos.length <= MOST_BESIDE) return photos;
  if (read.length && read.length <= MOST_BESIDE) return read;
  return (read.length ? read : photos).filter((name) => basename(file).toLowerCase().includes(basename(name, extname(name)).toLowerCase())).slice(0, MOST_BESIDE);
}
/** What code alone can say of the results: the checks that the goals call for, what the tools say of their own work, and of the first ones facts, and views of the whole and of the places that count. */
async function measured(ask: OwnFolder & Pick<OwnProgram, 'signal'>, home: string, name: string, program: string, { files, folder, goals }: Omit<OwnTry, 'check'>, own: Pick<OwnCheck, 'doubts' | 'findings'>, opened: ReadonlySet<string>): Promise<OwnCheck> {
  const arePhotos = await Promise.all(ask.given.map(isPhotoFile)), photos = ask.given.filter((_, n) => arePhotos[n]), photoNames = photos.map((path) => basename(path)), eye = await openEye({ ...ask, home }, photos);
  const findings = [...own.findings], doubts = [...own.doubts], facts: string[] = [], views: OwnCheck['views'][number][] = [], broken: string[] = [], alone: string[] = [], checked = new Set<string>();
  /** One that cannot be measured is named, and the others are measured all the same. */
  const unmeasured = (file: string, why: string): void => { broken.push(`${file} was not measured: ${why}`); };
  try {
    for (const [n, file] of files.entries()) {
      const laid = `${name}-${n + 1}-${basename(file)}`, beside = photosFor(file, photoNames, opened);
      const { said, views: shown, why } = await eye.lay(join(folder, file), laid).then(() => eye.run(`import glance\nglance.result(${JSON.stringify(laid)}, ${JSON.stringify(beside)}, ${JSON.stringify(goals)}, ${files.length}, '', ${TURNS.test(program) ? 'True' : 'False'})`)).catch((error: unknown) => { if (ask.signal.aborted) throw error; return { said: null, views: [], why: error instanceof Error ? error.message : String(error) }; });
      if (why !== null || !isRecord(said)) { unmeasured(file, why === null ? 'nothing was said of it.' : lastOf(why)); continue; }
      if (said.isPicture !== true) { if (PICTURE.test(file)) unmeasured(file, 'it cannot be opened as a picture.'); else facts.push(`${file} is no picture that code can measure`); continue; }
      if (photos.length && !beside.length) alone.push(file);
      // A sign is no verdict: it says where to look.
      const signs = texts(said.signs);
      if (n < MOST_SHOWN) {
        doubts.push(...signs.map((why) => ({ id: 'signs of work', file, why, at: null })));
        facts.push(...texts(said.facts).filter((fact) => !signs.some((why) => fact.endsWith(why))).map((fact) => `${file}: ${fact}`));
      }
      broken.push(...texts(said.broken).filter((one) => !broken.includes(one)));
      for (const one of texts(said.checked)) checked.add(one);
      // The places of a layered file are those of the flat picture beside it.
      if (n < MOST_SHOWN) views.push(...texts(said.views).slice(0, LAYERED.test(file) && files.length > 1 ? 1 : undefined).flatMap((title, k) => (shown[k] ? [{ title: `${file}, ${title.replace(/^enlarged, /u, '').replace(/(?=: |$)/u, ` at ${shown[k].scale.toFixed(2)} times`)}`, path: shown[k].path }] : [])));
      for (const one of Array.isArray(said.findings) ? said.findings : []) if (isRecord(one)) findings.push({ id: String(one.id), file, why: String(one.why), at: Array.isArray(one.at) ? one.at as unknown as Place : null });
    }
    if (alone.length) doubts.push({ id: 'not compared', file: `${alone[0]!}${alone.length > 1 ? ` and ${alone.length - 1} more` : ''}`, at: null, why: `held against none of the ${photos.length} photos, for nothing says which of them are in it: whether a thing is still as it was photographed was not checked. A result that is named after its photo, such as ${basename(photoNames[0]!, extname(photoNames[0]!))}-white.png, is held against that one.` });
    if (files.length > MOST_SHOWN) facts.push(`all ${files.length} results were measured, and the first ${MOST_SHOWN} are shown here`);
  } finally { await eye.close(); }
  return { findings, doubts, facts, views, broken, checked: [...checked] };
}

/** What the tools of cg say against their own work counts against the result where that work is seen in it and nobody can have meant it so. */
function ownFaults(all: readonly EndFault[], fileOf: (picture: number) => string, lineOf: (cell: number, line: number) => number | null): Pick<OwnCheck, 'doubts' | 'findings'> {
  const findings = new Map<string, OwnFinding>(), doubts = new Map<string, OwnFinding>();
  for (const { at, cell, certain, line, picture, tool, went, why } of all) {
    const nth = line === null ? null : lineOf(cell, line), one = { id: `cg.${tool}${nth === null ? '' : ` in line ${nth}`}`, file: fileOf(picture), why, at };
    if (went !== 'gone') (certain && went === 'on' ? findings : doubts).set(why, one);
  }
  return { findings: [...findings.values()], doubts: [...doubts].flatMap(([why, one]) => (findings.has(why) ? [] : [one])).slice(0, MOST_DOUBTS) };
}

/** As one file that can be run again: a part without a stage line of its own gets one, for a cg.look ends the stage it stands in. */
export const programText = (stages: readonly ProgramStage[]): string => `${stages.map((one) => (stages.length === 1 || isNamedStage(one) ? one.code : `# stage: ${one.title}\n${one.code}`)).join('\n\n')}\n`;

export async function runOwnProgram(ask: OwnProgram): Promise<OwnEnd> {
  const { env, limits, name, onStage = () => undefined, signal, store, tools } = ask, { home, isSame, record, save } = await openFolder(ask), text = typeof ask.program === 'string' ? ask.program : programText(ask.program);
  const program = text.replace(/^\uFEFF/u, '').replace(NUMBERED, '$1:'), stages = typeof ask.program === 'string' ? stagesOf(program) : ask.program, begins: number[] = [];
  let read = 0;
  for (const { code } of stages) { const at = program.indexOf(code, read); read = at + code.length; begins.push(program.slice(0, at).split('\n').length); }
  await writeFile(join(home, 'program.py'), text);
  const desk: PyDesk = await openPyDesk({ folder: home, tools: { ...tools, close: () => undefined }, signal, isStaged: 'once', isLate: true, limits: { ms: PROGRAM_MS, ...limits }, ...(store ? { store } : {}), ...(env ? { env } : {}) });
  const lineOf = (cell: number, line: number): number | null => { const begin = begins[desk.live().findIndex((one) => one.cell === cell)]; return begin === undefined ? null : begin + line - 1; };
  const told = (at: number, result: CellResult, isKept: boolean, backMs: number | null = null): OwnStage => {
    // A stage that was stopped is none of the live ones.
    const place = inFile(name, (cell, line) => (cell === result.cell ? begins[at]! + line - 1 : lineOf(cell, line))), trouble = troubleOf(result), { left } = result;
    return {
      stage: at + 1, of: stages.length, title: stages[at]!.title, isKept, printed: place(result.printed), trouble: trouble && place(trouble), stopped: result.stopped, ms: result.ms, backMs, calls: result.calls, names: left?.names ?? [],
      views: result.views.map(({ at: seen, file, scale }) => ({ path: join(home, 'views', file), at: seen, scale })), left: left?.seen ? { path: join(home, 'views', left.seen.file), name: left.seen.name, isMask: left.seen.isMask, width: left.seen.width, height: left.seen.height } : null,
    };
  };
  try {
    const isGood = ({ asked, finished, ok }: CellResult): boolean => ok && asked === null && (finished === null || finished.files.length > 0), before = isSame ? desk.live().slice(0, record.stages) : [], first = stages.findIndex(({ code }, n) => before[n]?.code !== code || !isGood(before[n].result));
    let from = first < 0 ? stages.length : first;
    // What stands behind cg.finish never runs.
    const over = before.slice(0, from).findIndex(({ result }) => result.finished !== null);
    if (over >= 0) from = stages.length;
    const kept = over >= 0 ? over + 1 : from;
    for (let at = 0; at < kept; at += 1) onStage(told(at, before[at]!.result, true));
    let last: CellResult | null = before[kept - 1]?.result ?? null;
    if (from === stages.length) {
      // A stage that the program has no longer left nothing that counts.
      await save({ stages: kept });
      const made = last?.finished ? await tryIn(home, record.tries) : null;
      if (!last?.finished || made) return { end: made ? 'finished' : 'open', question: made ? null : last?.look ?? null, made, isAgain: true };
      from = kept - 1;
    }
    /** Once, when nothing can change the files any more. */
    const noteOf = ({ doubts = [], note }: NonNullable<CellResult['finished']>): string => [note, ...doubts].filter(Boolean).join(' ');
    const handOver = async (made: NonNullable<CellResult['finished']>, before: readonly string[] = []) => {
      const from = performance.now(), { files: names } = made, note = noteOf(made);
      await desk.close();
      // A wish that Claude did in this folder has tries of its own.
      const number = 1 + Math.max(0, ...(await readdir(join(home, 'tries')).catch(() => [])).map((one) => Number(/^try-(\d+)$/u.exec(one)?.[1] ?? 0))), folder = join(home, 'tries', `try-${number}`), work = join(home, 'work');
      const { beside, called, files, more } = await savedFor(work, names, note, signal), all = await takeSaved([...files.map((file) => [join(home, 'result', names.find((name) => called.get(name) === file)!), file] as const), ...beside.map((file) => [join(work, file), file] as const)], folder, signal);
      const taken = { files: files.filter((file) => all.taken.includes(file)), beside: beside.filter((file) => all.taken.includes(file)) }, missing = [...before, ...all.stayed.slice(0, files.length - taken.files.length)];
      await layWhole(`${folder}${HANDED}`, { ...taken, missing, note });
      return { number, folder, called, ...taken, missing, stayed: [...new Set([...before, ...all.stayed, ...more])], changed: all.changed, ms: performance.now() - from };
    };
    let isAnew = false, handed: Awaited<ReturnType<typeof handOver>> | null = null;
    for (let at = from; at < stages.length; at += 1) {
      signal.throwIfAborted();
      const began = performance.now(), result = await desk.run(stages[at]!.code, undefined, at === from ? desk.live()[at]?.cell : undefined).catch((error: unknown) => { if (!(error instanceof NotBack) || isAnew) throw error; return null; });
      signal.throwIfAborted();
      // The stages before it did not come back as they were: then all of them run again, as at first, and once.
      if (!result || result.again?.otherwise.length) {
        if (isAnew) throw new Error(`The stages before “${stages[at]!.title}” do not end the same way twice, so nothing can go on from them. A program that reads the clock or counts on something it left running does that.`);
        isAnew = true; at = -1; from = 0;
        continue;
      }
      last = result;
      await save({ stages: desk.live().length });
      if (result.finished?.files.length) handed = await handOver(result.finished, result.stayed);
      const ran = told(at, result, false, result.again ? performance.now() - began - result.ms - result.calls.reduce((sum, { ms }) => sum + ms, 0) - (handed?.ms ?? 0) : null), one = handed && !handed.files.length ? { ...ran, trouble: noFile(handed.stayed) } : ran;
      onStage(one);
      if (one.trouble !== null) return { end: 'stopped', question: null, made: null, isAgain: false };
      if (result.asked !== null) return { end: 'asks', question: result.asked, made: null, isAgain: false };
      if (result.finished) break;
    }
    // A look that has more stages after it was gone on from already.
    if (!last?.finished || !handed) return { end: 'open', question: last?.look ?? null, made: null, isAgain: false };
    const { finished: end, stepsEnd } = last as CellResult & { readonly finished: NonNullable<CellResult['finished']> }, { files: finished } = end, note = noteOf(end), goals = desk.live().findLast(({ result }) => result.goals)?.result.goals ?? [], { beside, called, changed, files, folder, missing, number, stayed } = handed;
    const opened = new Set(desk.live().flatMap(({ result }) => result.opened ?? [])), own = ownFaults(stepsEnd, (picture) => called.get(finished[picture] ?? '') ?? files[0]!, lineOf), made: Omit<OwnTry, 'check'> = { folder, files, beside, ...(stayed.length ? { stayed } : {}), ...(missing.length ? { missing } : {}), ...(changed.length ? { changed } : {}), note, goals };
    const whole: OwnTry = { ...made, check: ask.isUnmeasured ? null : await measured(ask, home, `try-${number}`, program, made, own, opened) };
    await lay(`${folder}.json`, whole);
    await save({ tries: number });
    return { end: 'finished', question: null, made: whole, isAgain: false };
  } finally { await desk.close(); }
}

export interface HandedFile { readonly name: string; readonly path: string }
/**
 * All that the program behind the result of a wish (oneGo.ts) saved. `isStraight`: each of its stages ran once and nothing else did, so its folder is as it left it. Else other tries may have
 * written over its files, and it runs once more in a folder of its own, with its costly calls out of the store. `files`: the result, as it was looked at; `beside`: all else, which nobody looked at.
 * At the person's Stop nothing runs any more, and what is there is written out for them all the same.
 */
export async function handedBy(ask: OwnFolder & Pick<OwnProgram, 'signal'>, { files, isStraight, note, program }: { readonly program: readonly ProgramStage[]; readonly files: readonly string[]; readonly note: string; readonly isStraight: boolean }): Promise<{ readonly files: readonly HandedFile[]; readonly beside: readonly HandedFile[]; readonly stayed: readonly string[]; readonly changed: readonly string[]; /** Where what stayed lies. */ readonly work: string; /** What it saved beside the result could not be made again. */ readonly isPart: boolean }> {
  const seen = new Map(files.map((path) => [basename(path), path])), work = join(ask.folder, 'work');
  const straight = async (): Promise<Pick<OwnTry, 'beside' | 'changed' | 'files' | 'folder' | 'stayed'>> => {
    const folder = join(ask.folder, 'handed'), { beside, files, more } = await savedFor(work, [...seen.keys()], note), home = await realpath(work), isTaken = (name: string): boolean => all.taken.includes(name);
    const all = await takeSaved([...files, ...beside].map((name) => [seen.get(name) ?? join(home, name), name]), folder);
    return { folder, files: files.filter(isTaken), beside: beside.filter(isTaken), changed: all.changed, stayed: [...all.stayed, ...more] };
  };
  /** Other tries ran after it: what it saved beside its result is made again, and the result is the one that was looked at. */
  const again = async (): Promise<Pick<OwnTry, 'beside' | 'changed' | 'files' | 'folder' | 'stayed'> & { readonly isPart: boolean }> => {
    const folder = join(ask.folder, 'handed/looked-at'), one = ask.signal.aborted ? null : (await runOwnProgram({ ...ask, folder: join(ask.folder, 'handed'), store: join(ask.folder, 'store'), program, name: 'program.py', isUnmeasured: true }).catch(() => null))?.made;
    const wanted = one?.files ?? [...seen.keys()], own = await takeSaved(wanted.flatMap((name) => { const path = seen.get(name); return path ? [[path, name] as const] : []; }), folder), beside = (one?.beside ?? []).filter((name) => !seen.has(name));
    const others = [...wanted.filter((name) => !seen.has(name)), ...beside], isOther = (told: string): boolean => ![...seen.keys()].some((name) => told.startsWith(`${name} (`));
    for (const name of others) await layOver(join(one!.folder, name), join(folder, name));
    return { folder, files: wanted.filter((name) => own.taken.includes(name) || others.includes(name)), beside, isPart: !one, changed: [...own.changed, ...(one?.changed ?? []).filter(isOther)], stayed: [...own.stayed, ...(one?.stayed ?? []).filter(isOther)] };
  };
  const { beside, changed = [], files: names, folder, isPart, stayed = [] } = isStraight ? { ...await straight(), isPart: false } : await again(), at = (name: string): HandedFile => ({ name, path: join(folder, name) });
  return { files: names.map(at), beside: beside.map(at), stayed, changed, isPart, work: isStraight || isPart ? work : join(ask.folder, 'handed/work') };
}

/** What to look at: a file, or what a program left in memory, by its name or as Python says it: `cut.rgba`. */
export interface OwnLook { readonly what: string; readonly over: string | null; readonly beside: string | null; readonly at: Place | null; readonly zoom: number | null }
export interface OwnSeen { readonly views: readonly OwnView[]; /** Of a given photo that is looked at whole what code measured; of what is no picture, what Python prints of it. */ readonly said: string | null; readonly trouble: string | null }

/** What is no picture and no mask, such as a box or a number, is printed. */
const EITHER = "(lambda one: cg.show(one) if hasattr(one, 'mode') or getattr(one, 'ndim', 0) in (2, 3) and min(one.shape[:2]) >= 16 else print(one))";

/** Shows files, or what the last run left in memory. `fileOf`: where a file of that name lies, or null where it is none. */
export async function lookAtOwn(ask: OwnFolder, looks: readonly OwnLook[], fileOf: (name: string, home: string) => Promise<string | null>, onSeen: (seen: OwnSeen, nth: number) => void): Promise<void> {
  const { env, signal, store, tools } = ask, { home, isSame, record, save } = await openFolder(ask), eye = await openEye({ ...ask, home }, []);
  // What a program left of other photos is no longer true.
  const stages = isSame ? record.stages : 0;
  let desk: PyDesk | null = null, from: number | undefined;
  try {
    if (!isSame) await save({ stages });
    for (const [nth, { at, beside, over, what, zoom }] of looks.entries()) {
      const paths = await Promise.all([what, over, beside].map((name) => (name === null ? null : fileOf(name, home)))), isAll = [what, over, beside].every((name, n) => name === null || paths[n]);
      // Two of them may have one name.
      const laid = paths.map((path, n) => path && `look-${n + 1}-${basename(path)}`);
      for (const [n, path] of paths.entries()) if (path) await eye.lay(path, laid[n]!);
      const isWhole = isAll && !at && !zoom && !over && !beside && paths[0] === join(home, 'given', basename(paths[0]!));
      const said = (name: string, n: number): string => (laid[n] ? `cg.open(${JSON.stringify(isAll ? laid[n] : `../eye/given/${laid[n]}`)})` : name);
      const code = isWhole ? `import glance\nglance.given(${JSON.stringify(laid[0])})` : `cg.show(${[said(what, 0), ...(at ? [`at=(${at.join(', ')})`] : []), ...(zoom ? [`zoom=${zoom}`] : []), ...(over ? [`over=${said(over, 1)}`] : []), ...(beside ? [`beside=${said(beside, 2)}`] : [])].join(', ')})`;
      if (isAll) { const { said: facts, views, why } = await eye.run(code); onSeen({ views, said: isRecord(facts) && typeof facts.says === 'string' ? facts.says : null, trouble: why && (isWhole ? ofPhoto(what, lastOf(why)) : lastOf(why)) }, nth); continue; }
      if (!desk) {
        desk = await openPyDesk({ folder: home, tools: { ...tools, close: () => undefined }, isLate: true, ...(signal ? { signal } : {}), ...(store ? { store } : {}), ...(env ? { env } : {}) });
        // Looks from before go. Those of this time stand one after the other, on the same memory.
        from = desk.live()[stages]?.cell;
      }
      const live = desk.live().slice(0, stages);
      if (!live.length) { onSeen({ views: [], said: null, trouble: `There is no file ${[what, over, beside].filter((name, n) => name !== null && !paths[n]).join(' or ')}, and no program has left anything in memory yet.` }, nth); continue; }
      const isPlain = !at && !zoom && !over && !beside, { printed, views, why } = await desk.run(isPlain ? `${EITHER}(${what})` : code, undefined, from), names = live.findLast(({ result }) => result.left)?.result.left?.names ?? [];
      from = undefined;
      onSeen({ views: views.map(({ at: place, file, scale }) => ({ path: join(home, 'views', file), at: place, scale })), said: views.length ? null : printed.trimEnd() || null, trouble: why && `${lastOf(why)}${/^NameError/mu.test(why) && names.length ? `\nIn memory: ${names.map(([one]) => one).join(', ')}` : ''}` }, nth);
    }
  } finally { await desk?.close(); await eye.close(); }
}
/** Without the line of our own that called it. */
const lastOf = (why: string): string => why.replace(/^(?:in \w+, )?line \d+ of cell \d+: .*\n/gmu, '').replace(/^cg\.told\.WrongCall: /mu, '');

/** Why a photo cannot be shown, by its own name and not by the one that it was laid under, and without the help for whoever calls a function. */
const ofPhoto = (name: string, why: string): string => why.split('\n')[0]!.replace(/^cg\.open: (?:'.*'|".*")(?= is )/u, () => name);

/** Where a program finds or left a file of that name: handed over last, saved, or given. */
export async function fileInRequest(name: string, home: string): Promise<string | null> {
  const { tries = 0 } = await readJson(join(home, 'own.json')) as Partial<OwnRecord> | null ?? {};
  for (const folder of [`tries/try-${tries}`, 'work', 'given']) { const path = join(home, folder, name); if (await isFile(path)) return path; }
  return null;
}
