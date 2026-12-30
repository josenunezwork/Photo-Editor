/**
 * A wish with several steps, made step by step on one record (record.ts). First the list of what must be true at the end (goals.ts);
 * then a program for the goals of the next turn alone. What it makes is looked at and saved, and the next one starts from that and
 * never from the photo again. After each step all goals so far are checked anew. When a goal of an earlier step does not hold in
 * the end, the work goes back to the state before that step, once. A wish of one step, or one that a single program makes as well,
 * goes down the plain road (road.ts). `takeOneFirst` goes down that road with every wish, and here only after nothing came of it.
 */
import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import type { SeenPicture } from '@/lib/automation/program/programTask';
import { WriterError } from '@/lib/automation/program/writeProgram';
import { ProgramBoxError, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { dimensionText } from '@/lib/shell/copyFormat';

import { missedByScript, namedOnly, spoiledIn, stillLeans } from './goalChecks';
import { goalsIn, goalsQuestion, mayHaveSteps, planOf, type Draft } from './goals';
import { AGREED, hashOf, newMemory, printOf, type Memory } from './passes';
import { aheadBy, goneBack, howFar, lastOf, newRecord, NOTHING_SPENT, openGoals, stateOf, whyNot, withKept, withStep, type AskRecord, type Goal, type Holds, type Kept, type RecordDesk, type SavedFile, type Spent } from './record';
import { eyesOf, takeRoad, type RoadEnd, type RoadJob } from './road';

export interface LoopJob extends Omit<RoadJob, 'mustBe' | 'run'> {
  readonly run: (program: string, tools: ProgramBoxTools, files: readonly string[]) => Promise<ProgramBoxOutcome>;
  /** Pictures that steps saved, by name; whoever reads a file for the box finds them here. */
  readonly made: Map<string, Pixels>;
  /** Files, in words and as small pictures, as at the start. */
  readonly seen: (names: readonly string[]) => Promise<{ readonly words: string; readonly pictures: readonly SeenPicture[] }>;
  readonly desk: RecordDesk<Pixels>;
  /** Of an earlier start that was stopped. It is used only when wish, photos and saved pictures are the same ones. */
  readonly record?: AskRecord | null;
  /** What came of the wish in one, when that was tried already: its end, or its error. It is not tried in one again then. */
  readonly wasInOne?: () => RoadEnd;
}
export interface LoopEnd extends RoadEnd { /** Null when it was made in one. */ readonly record: AskRecord | null }

/** Steps beyond one for each turn: going back once, and what is made anew then. */
const MORE_STEPS = 3;
/** Nobody waits longer than this for one photo. */
const MOST_MS = 15 * 60_000;

/** The writer's own mistake, and no fault of the box or of the net. */
const isSlip = (error: unknown): boolean => (error instanceof ProgramBoxError && ['program', 'time', 'memory'].includes(error.code)) || (error instanceof WriterError && ['no-program', 'not-kept'].includes(error.code));

type Shown = Extract<ProgramBoxResult, { kind: 'picture' }>;
interface Mark { readonly goal: number; readonly why: string; readonly by: 'script' | 'look' }
const isShown = (one: ProgramBoxResult): one is Shown => one.kind === 'picture' && !one.packed;
const pixelsOf = ({ bytes, height, width }: Shown): Pixels => ({ width, height, data: new Uint8ClampedArray(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength) });
const hasClear = ({ data }: Pixels): boolean => { for (let at = 3; at < data.length; at += 4 * 97) if (data[at]! < 8) return true; return false; };
const isPhoto = (name: string): boolean => /\.(?:jpe?g|png|webp|tiff?|heic|avif)$/iu.test(name);
const listOf = (goals: readonly Goal[], numbers: readonly number[]): string => numbers.map((n) => `- ${goals[n]!.what}`).join('\n');

const SAVE = 'Save what the next step goes on from, with `savePicture`, as .png and in full size: a thing that gets a new ground or another place, alone, as `cutOut` gave it, on clear ground, each thing in a picture of its own with a name that says which it is, once, as it is after this step; what keeps the ground of its photo, as the whole photo with this change. Also save what you leave as it is and what a later step needs. Nothing else: no new ground, no shadow, no words, no frame, no other size. `answer` says in one sentence what is saved.';
const GO_ON = 'Earlier steps are made, looked at and saved, and their pictures are among the files. Go on from them; make nothing of them anew. One that shows a thing alone on clear ground is what `cutOut` gives: `const jar = await readPicture(\'jar.png\')`, then `stand(jar, {centerX, foot, height})` and `shadow`. It has the size it had in the photo: in a picture of a named size give a height, as large as the guide says and `tallest(jar)` allows. No `cutOut`, `recolor`, `turn` or `clear` of it again.';
const DONE = 'Done already, and seen in these pictures. Whatever they asked for here is no longer to be done, and what you still see is what stays:';
/** What a writer says who will not go on from a saved picture. */
const BACK = /^\s*BACK:\s*/u;
const GO_BACK = 'Look at the saved pictures first. When one is plainly bad (a part of the thing is missing or cut straight off, a piece of something else sticks to it), or one that you need is not there, nothing you lay around it helps: then the program is only `answer({did: \'refuse\', say: \'BACK: what is wrong with which picture\'})`, and it is made anew. This can be said once; a small flaw at an edge is no reason.';
/** An outline drawn from a few places cuts corners off, and all later steps stand on it. The finder mostly fails for one part that nobody asked for, and has the thing at once without it. */
const DRAWN = /\btraced\s*\(/u, ASK_AGAIN = 'Not `traced` yet: an outline drawn from a few places cuts corners off and keeps old ground, and all later steps stand on it. Ask `cutOut` once more, with a box with all of the thing and a little ground on every side, and with words that leave out by name what it failed for, when that is no part of what they sell: “the lamp with its shade, without its cord”, “the jar, without its reflection”. Only when no such words are left, `traced`, with a point at every bend.';
const ALREADY = 'What was to go is gone from the saved pictures, and somebody has looked at them. What you still see is what stays. Lay the saved pictures out as they are.';

const SPOILED = {
  squeezed: (thing: string, picture: string) => `“${thing}” has other proportions in “${picture}” than it was saved with: lay it with \`stand\`, which keeps them.`,
  covered: (thing: string, picture: string) => `Something was laid over “${thing}” in “${picture}”: give it a place of its own.`,
  changed: (thing: string, picture: string) => `A part of “${thing}” is not in “${picture}” as it was saved: something was taken from it or painted over. Lay it as it is.`,
};

const notSaved = (names: readonly string[]): string => `${names.map((name) => `“${name}”`).join(', ')}: named in the answer, but not saved. Only what this program saves itself is there, also when an earlier one had saved it: save every picture of this step.`;

/** Saved pictures that the present state goes on from; empty while it is still the given files. */
const savedIn = (record: AskRecord): readonly SavedFile[] => { const given = new Set(stateOf(record, 0).files.map(({ name }) => name)); return stateOf(record).files.filter(({ name }) => !given.has(name)); };
const timesOf = ({ steps }: AskRecord, kind: 'work' | 'return', goal: number): number => steps.filter((one) => one.kind === kind && one.goals.includes(goal)).length;
/** The goals of the next step: not true yet, and tried no more often than the work went back for them. */
const dueIn = (record: AskRecord): number[] | null => openGoals(record).find((all) => all.some((n) => timesOf(record, 'work', n) <= timesOf(record, 'return', n))) ?? null;

const mayGoBack = ({ left, steps }: AskRecord): boolean => left.steps >= 2 && !steps.some(({ kind }) => kind === 'return');
/** What the writer is told of its step, beside the whole wish. */
function stepWords(record: AskRecord, now: readonly number[]): string {
  const { goals, steps } = record, { holds } = stateOf(record), { turn } = goals[now[0]!]!, all = goals.map((_, n) => n).filter((n) => !now.includes(n)), saved = savedIn(record);
  const done = all.filter((n) => holds[n]!.is === 'yes'), later = all.filter((n) => holds[n]!.is !== 'yes' && goals[n]!.turn > turn), missed = all.filter((n) => holds[n]!.is !== 'yes' && goals[n]!.turn <= turn), back = lastOf(steps, (one) => one.kind === 'return' && now.some((n) => one.goals.includes(n))), before = back && lastOf(steps, (one) => one.kind === 'work' && one.made !== null && now.some((n) => one.goals.includes(n)));
  const isDoubted = (n: number): boolean => holds[n]!.is === 'no' && holds[n]!.by === 'look', failed = missed.filter((n) => !isDoubted(n)), doubted = missed.filter(isDoubted), told = (n: number): string => `- ${goals[n]!.what} (${whyNot(record, n)})`;
  return [
    'This is made step by step, and somebody looks at each step before the next begins.',
    saved.length ? `${GO_ON}\n${saved.map(({ height, lay, name, width }) => `- “${name}”, ${dimensionText(width, height)}${lay ? `; ${lay}` : ''}`).join('\n')}` : '',
    done.length ? `${DONE}\n${listOf(goals, done)}` : '',
    failed.length ? `This could not be done. Leave it as it is, and let \`answer\` say so:\n${failed.map(told).join('\n')}` : '',
    doubted.length ? `Somebody who looked at the saved pictures doubts this. Leave it as it is. What you see of it yourself, let \`answer\` say; of what you do not see, say nothing:\n${doubted.map(told).join('\n')}` : '',
    `Your program makes ${later.length ? 'only this now, and makes it well' : 'the rest, and only this'}:\n${listOf(goals, now)}`,
    before ? `It was made once before, and at the end somebody saw: ${back.said}\nMake it so that this does not come again. The program of that time, for what was right in it:\n\`\`\`js\n${before.text}\n\`\`\`` : '',
    saved.length && mayGoBack(record) ? GO_BACK : '',
    later.length ? `A later step makes this, so leave it out:\n${listOf(goals, later)}\n${SAVE}` : 'With it all of the wish is done. `answer` says in one or two sentences what the person gets, the earlier steps with it.',
  ].filter(Boolean).join('\n\n');
}
/** What somebody who looks at a step holds it against. */
const lookWords = (goals: readonly Goal[], now: readonly number[]): string => `${now.map((n) => goals[n]!.what).join(' ')} (This is one step of the work, saved for the next. What was cut out lies alone on clear ground, drawn here as light squares, and may have a picture of its own beside others. Its new ground, shadow, words and its place and size in the end come later: they are not missing here.)`;

const besideWords = (name: string, all: readonly string[]): string => (all.length < 2 ? '' : ` (The finished picture here is “${name}”. Saved beside it: ${all.filter((one) => one !== name).map((one) => `“${one}”`).join(', ')}. A thing that “${name}” does not show is in one of those: it is not missing. Hold “${name}” only against what is said of the thing in it.)`);

/** Where a thing lay, when it is still the one that was cut out. */
function layOf({ height, width }: Pixels, { steps }: Memory): string | undefined {
  const step = lastOf([...steps.values()], ({ made }) => made !== null && 'thing' in made && made.thing.pixels.width === width && made.thing.pixels.height === height);
  if (!step?.made || !('thing' in step.made)) return undefined;
  const { on, thing: { box, cutOff } } = step.made;
  return `it lay in “${step.of}” (${dimensionText(on.width, on.height)}) at left ${box.left.toString()}, top ${box.top.toString()}${cutOff.length ? `, where the photo cuts it off: ${cutOff.join(', ')}` : ''}`;
}
/** The goal that a remark is most likely about: the one it shares most words with, and of several the first named. */
function goalFor(why: string, goals: readonly Goal[], numbers: readonly number[]): number {
  const wordsOf = (text: string): Set<string> => new Set(text.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []), said = wordsOf(why);
  return numbers.map((n) => ({ n, both: [...wordsOf(goals[n]!.what)].filter((word) => said.has(word)).length })).reduce((most, one) => (one.both > most.both ? one : most)).n;
}

const KINDS = { cutOut: 'thing', clear: 'drawing', imagine: 'drawing' } as const;
const keptOf = ({ steps }: Memory): Kept[] => [...steps.values()].flatMap(({ at, key, of, state, tool, usd, words }) => (state === 'done' ? [{ key, kind: KINDS[tool], of, says: words, usd, ...(at ? { at } : {}) }] : []));
const guessed = ({ paid }: Memory): number => [...paid.guessed.values()].reduce((sum, one) => sum + one, 0);
const withNote = (outcome: ProgramBoxOutcome, note: string): ProgramBoxOutcome => (note && outcome.answer ? { ...outcome, answer: { ...outcome.answer, say: [outcome.answer.say.trim(), note].filter(Boolean).join(' ') } } : outcome);
const doubtsOf = ({ looks }: RoadEnd): number => looks.reduce((sum, { doubts }) => sum + (doubts?.length ?? 1), 0);

/** The given files with their prints. What a list says counts for it. */
const givenFiles = ({ files, lists, photo }: LoopJob): Promise<SavedFile[]> => Promise.all(files.map(async (name) => { const pixels = await photo(name); return pixels ? { name, width: pixels.width, height: pixels.height, print: await printOf(pixels) } : { name, width: 0, height: 0, print: await hashOf(name, lists) }; }));
/** The record of an earlier start with its pictures, or null: another wish, a photo replaced under the same name, or a picture that is gone. */
async function resumed(job: LoopJob, given: readonly SavedFile[]): Promise<AskRecord | null> {
  const { desk, made, record = null, wish } = job;
  // Its first step came to nothing: there is nothing to go on from, and whoever asks again wants it tried again.
  if (record && record.states.length === 1 && record.steps.length > 0) return null;
  if (!record || record.wish !== wish || JSON.stringify(stateOf(record, 0).files.map(({ name, print }) => [name, print])) !== JSON.stringify(given.map(({ name, print }) => [name, print]))) return null;
  const names = new Set(given.map(({ name }) => name)), saved = record.states.flatMap(({ files }) => files).filter(({ name }) => !names.has(name));
  const pictures = await Promise.all(saved.map(({ print }) => desk.get(print)));
  if (pictures.includes(null)) return null;
  for (const [n, { name }] of saved.entries()) made.set(name, pictures[n]!);
  return record;
}

export async function takeLoop(job: LoopJob): Promise<LoopEnd> {
  const { desk, files, made, memory = newMemory(), photo, seen, signal, task, wish } = job, { paid } = memory;
  const inOne = async (goals: readonly Draft[] | null): Promise<LoopEnd> => ({ ...job.wasInOne?.() ?? await takeRoad({ ...job, memory, run: (text, tools) => job.run(text, tools, files), ...(goals ? { mustBe: ({ results }) => missedByScript(goals, goals.map((_, n) => n), results).map(({ why }) => why) } : {}) }), record: null });
  if (!mayHaveSteps(wish) || !files.some(isPhoto)) return inOne(null);
  const given = await givenFiles(job);
  let record = await resumed(job, given);
  if (record) {
    // What was paid before the stop counts for this wish, too.
    paid.usd = Math.max(paid.usd, record.spent.usd); paid.pictures = Math.max(paid.pictures, record.spent.pictures);
    // Whoever asks again after an end that was not whole wants what is missing, from the best there is.
    if (record.end?.is === 'part') { const open = openGoals(record, record.best).flat(); record = withStep({ ...goneBack(record, record.best), end: null, left: { ...record.left, steps: open.length + MORE_STEPS, ms: MOST_MS } }, { kind: 'return', text: record.best.toString(), went: 'good', said: howFar(record, record.best), goals: open, spent: NOTHING_SPENT }); }
  } else {
    const answer = await eyesOf(job.ports.ask, signal)(goalsQuestion(wish, files)), drafts = answer === null ? null : goalsIn(answer, wish), goals = drafts && planOf(drafts);
    if (!goals) return inOne(drafts);
    record = newRecord(wish, given, goals, { usd: (job.agreed ?? AGREED).usd, steps: new Set(goals.map(({ turn }) => turn)).size + MORE_STEPS, ms: MOST_MS });
    await desk.save(record);
  }
  const { goals } = record;
  /** Whole results, each with the state it is; the better one is given. */
  const ends: { readonly end: RoadEnd; readonly state: number }[] = [];
  let work: AskRecord = record;
  const save = async (now: AskRecord): Promise<void> => { work = now; await desk.save(now); };
  const finish = async (): Promise<LoopEnd> => {
    const best = ends.reduce<(typeof ends)[number] | null>((most, one) => (!most || (aheadBy(stateOf(work, one.state), stateOf(work, most.state)) || doubtsOf(most.end) - doubtsOf(one.end)) > 0 ? one : most), null), id = best?.state ?? work.best, note = howFar(work, id), { files: saved } = stateOf(work, id), names = new Set(given.map(({ name }) => name));
    const results = best ? [] : saved.flatMap(({ height, name, width }): ProgramBoxResult[] => { const pixels = names.has(name) ? undefined : made.get(name); return pixels ? [{ kind: 'picture', name, width, height, quality: null, bytes: new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength) }] : []; });
    const end: RoadEnd = best ? { ...best.end, outcome: withNote(best.end.outcome, note) } : { program: '', outcome: { answer: { did: 'done', value: null, say: `This is how far it came. ${note}`.trim() }, printed: '', results }, doubts: [], looks: [], memory };
    await save({ ...work, best: id, now: id, end: { is: note ? 'part' : 'whole', say: end.outcome.answer?.say ?? '' } });
    return { ...end, record: work };
  };

  /** To the state before the step that made a goal; that goal and all after it are made anew. */
  const goBack = (goal: number, why: string): Promise<void> => {
    const { made: first = null } = work.steps.find((one) => one.made !== null && one.goals.includes(goal)) ?? {}, to = first === null ? 0 : stateOf(work, first).from ?? 0;
    return save(withStep(goneBack(work, to), { kind: 'return', text: to.toString(), went: 'good', said: why, goals: goals.flatMap((one, n) => (one.turn >= goals[goal]!.turn ? [n] : [])), spent: NOTHING_SPENT }));
  };

  for (;;) {
    const now = dueIn(work), from = Date.now(), before = { usd: paid.usd, guessUsd: guessed(memory), pictures: paid.pictures };
    if (!now || work.left.steps <= 0 || work.left.ms <= 0) return finish();
    const { turn } = goals[now[0]!]!, state = stateOf(work), saved = savedIn(work), isLast = goals.every((goal, n) => goal.turn <= turn || state.holds[n]!.is === 'yes'), sofar = goals.flatMap((_, n) => (now.includes(n) || state.holds[n]!.is === 'yes' ? [n] : [])), names = state.files.map(({ name }) => name);
    const about = saved.length ? await seen(names) : { words: task.about, pictures: job.pictures }, words = stepWords(work, now);
    const things = saved.flatMap(({ name }) => { const pixels = made.get(name); return pixels && hasClear(pixels) ? [{ name, pixels }] : []; }), isLaying = saved.length > 0 && now.every((n) => goals[n]!.work === 'picture' || goals[n]!.work === 'file');
    const promised = ({ answer, results }: ProgramBoxOutcome): Omit<Mark, 'by'>[] => { const gone = answer?.did === 'done' ? namedOnly(answer.say, results, [...files, ...names]) : []; return gone.length ? [{ goal: now[0]!, why: notSaved(gone) }] : []; };
    const missed = (outcome: ProgramBoxOutcome): Mark[] => { const { results } = outcome; return [...promised(outcome), ...(isLast
      ? [...missedByScript(goals, sofar, results), ...things.flatMap(({ name, pixels }) => results.flatMap((one) => { const how = isShown(one) && one.laid ? spoiledIn(pixels, pixelsOf(one), one.laid) : null; return how ? [{ goal: now[0]!, why: SPOILED[how](name, one.name) }] : []; }))]
      : stillLeans(goals, now, results))].map((one) => ({ ...one, by: 'script' })); };
    const spent = (): Spent => ({ usd: paid.usd - before.usd, guessUsd: Math.max(0, guessed(memory) - before.guessUsd), pictures: paid.pictures - before.pictures, tokens: 0, ms: Date.now() - from });
    // The road speaks of a wish that ends there. Here the rest is made, and only this stays.
    const failed = (told: string, text: string, said = told.replace(', so your photo is as it was.', ', so it stays.')): Promise<void> => save(withKept(withStep(work, { kind: 'work', text, went: 'failed', said, goals: now, spent: spent() }), keptOf(memory)));
    /** What was taken away or cut out in an earlier step is not worked on a second time: that would take what stays. */
    const guarded = (tools: ProgramBoxTools): ProgramBoxTools => (isLaying ? { ...tools, answer: (asked, ...more) => (asked.tool === 'clear' || (asked.tool === 'cutOut' && 'file' in asked.of && things.some(({ name }) => 'file' in asked.of && asked.of.file === name)) ? Promise.resolve({ header: { refused: ALREADY } }) : tools.answer(asked, ...more)) } : tools);
    const earlier = new Set(memory.steps.values()), isDrawnEarly = (text: string): boolean => !isLaying && DRAWN.test(text) && !/\b(?:cutOut|clear)\s*\(/u.test(text) && [...memory.steps.values()].filter((step) => step.tool === 'cutOut' && step.state === 'refused' && !earlier.has(step)).length <= 2;
    // What could not be taken away stays, and the rest is made on the photo. Without a clean cut there is no rest.
    const canGoOn = saved.length > 0 || ends.length > 0 || (!isLast && now.every((n) => goals[n]!.work === 'away'));
    let end: RoadEnd;
    try {
      end = await takeRoad({
        ...job, memory, look: 'always', pictures: about.pictures, wish: isLast ? wish : lookWords(goals, now), task: { ...task, about: about.words, pictures: about.pictures.length, stage: words },
        photo: async (name) => made.get(name) ?? photo(name), run: (text, tools) => job.run(text, guarded(tools), names), mustBe: (outcome) => missed(outcome).map(({ why }) => why),
        write: async (prompt, ...more) => { const text = await job.write(prompt, ...more); return isDrawnEarly(text) ? job.write(`${prompt}\n\n${ASK_AGAIN}`, ...more) : text; },
        // Between the steps there is nothing yet that a person could keep.
        ...(isLast ? {} : { onStands: undefined, wishOf: (name: string, all: readonly string[]) => `${lookWords(goals, now)}${besideWords(name, all)}` }),
      });
    } catch (error) {
      if (signal.aborted || !(error instanceof ProgramBoxError || error instanceof WriterError || error instanceof NoAnswer)) throw error;
      if (!canGoOn && !(isSlip(error) && work.left.steps > 1)) throw error;
      await failed('It was tried, and nothing came of it.', '');
      // Its first program did not come to its end. What was cut out for it is kept, and one program tries the whole wish with that: step by step is never less than in one.
      if (!canGoOn) return inOne(goals);
      continue;
    }
    const { answer, results } = end.outcome, shown = results.filter(isShown);
    if (answer?.did !== 'done' || (!isLast && !shown.length)) {
      const said = answer?.say.trim() ?? '', last = goals.map((goal, n) => goal.turn < turn && work.steps.some((one) => one.made !== null && one.goals.includes(n))).lastIndexOf(true);
      if (BACK.test(said) && last >= 0 && mayGoBack(work)) { await goBack(goals.findIndex((goal) => goal.turn === goals[last]!.turn), said.replace(BACK, '')); continue; }
      await failed(said.replace(BACK, '') || 'It gave nothing to go on from.', end.program);
      // What it asks, or says when there is nothing to go on from, is the answer.
      if (!ends.length && (answer?.did === 'ask' || !canGoOn)) return { ...end, record: work };
      continue;
    }
    const doubts = end.looks.flatMap((one) => one.doubts ?? []), isUnseen = end.looks.length === 0 || end.looks.some((one) => one.doubts === null), again = isLast && !isUnseen ? goals.flatMap((_, n) => (state.holds[n]!.is === 'no' && state.holds[n]!.by === 'look' && !now.includes(n) ? [n] : [])) : [], against = isLast ? [...sofar, ...again].sort((a, b) => a - b) : now, marks: Mark[] = [...missed(end.outcome), ...doubts.filter((one) => one.isMissed).map(({ why }): Mark => ({ goal: goalFor(why, goals, against), why, by: 'look' }))];
    // What was found wrong in a saved picture is looked for once more in the end: it may have been a mistake, or cured on the way.
    const isCured = (n: number): boolean => again.includes(n) && !doubts.some(({ why }) => goalFor(why, goals, against) === n);
    const holds = goals.map(({ check }, n): Holds => { const mine = marks.filter(({ goal }) => goal === n); return mine.length ? { is: 'no', by: mine[0]!.by, why: [...new Set(mine.map(({ why }) => why))].join(' ') } : !now.includes(n) && !isCured(n) ? state.holds[n]! : { is: 'yes', ...(Object.keys(check).length ? { by: 'script' as const } : isUnseen ? {} : { by: 'look' as const }) }; });
    const pictures = await Promise.all(shown.map(async (one): Promise<SavedFile> => { const pixels = pixelsOf(one), lay = isLast ? undefined : layOf(pixels, memory); return { name: one.name, width: one.width, height: one.height, print: await desk.put(pixels), ...(lay ? { lay } : {}) }; }));
    if (!isLast) for (const [n, one] of pictures.entries()) {
      const base = one.name.slice(one.name.lastIndexOf('/') + 1).replace(/\.\w+$/u, '');
      let name = `${base}.png`;
      for (let more = 2; made.has(name) || files.includes(name); more += 1) name = `${base} ${more.toString()}.png`;
      made.set(name, pixelsOf(shown[n]!)); pictures[n] = { ...one, name };
    }
    // A photo that a tool has worked on is in what was saved. The others go along, and so do the lists.
    const used = new Set([...memory.steps.values()].flatMap((step) => step.from)), photos = files.filter(isPhoto), along = isLast ? [] : state.files.filter(({ name }) => files.includes(name) && (!isPhoto(name) || (photos.length > 1 && !used.has(name))));
    await save(withKept(withStep(work, { kind: 'work', text: end.program, went: doubts.length ? 'doubtful' : 'good', said: doubts.map(({ why }) => why).join(' '), goals: now, spent: spent(), made: { files: [...pictures, ...along], holds } }), keptOf(memory)));
    if (!isLast) continue;
    ends.push({ end, state: work.now });
    // A goal of an earlier step that does not hold in the end comes from that step: no other layout cures it. A remark on an edge does not send the work back: that edge was looked at when it was saved, and is told.
    const cause = marks.find(({ goal }) => goals[goal]!.turn < turn && !again.includes(goal));
    if (!cause || ends.length > 1 || !mayGoBack(work) || paid.isRefused) return finish();
    await goBack(cause.goal, cause.why);
  }
}

/**
 * In one first, and step by step only when nothing came of that. On 43 new wishes a loop from the start made as many right as one
 * program did, for up to three times the price; but where one program had come to nothing it made some right (3 of 8 in all). Not without loss:
 * once an honest “nothing” became a wrong picture.
 */
export async function takeOneFirst(job: LoopJob): Promise<LoopEnd> {
  const { files, memory = newMemory(), run, signal } = job;
  if (await resumed(job, await givenFiles(job))) return takeLoop(job);
  let first: RoadEnd | null = null, slip: unknown = null;
  try { first = await takeRoad({ ...job, memory, run: (text, tools) => run(text, tools, files) }); } catch (error) { if (signal.aborted || !isSlip(error)) throw error; slip = error; }
  if (first && (first.outcome.answer?.did !== 'refuse' || first.outcome.results.length)) return { ...first, record: null };
  try {
    const end = await takeLoop({ ...job, memory, wasInOne: () => { if (first) return first; throw slip; } });
    if (!first || end.outcome.results.length || end.outcome.answer?.did === 'ask') return end;
  } catch (error) { if (!first || signal.aborted) throw error; }
  // Neither way made it. What the first one said was about the whole wish.
  return { ...first, record: null };
}
