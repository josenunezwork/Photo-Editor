/**
 * A wish with several steps, made in stages. First the list of what must be true at the end (wishPoints.ts); then a program for the
 * next points alone, whose pictures are looked at and saved; the next one starts from what was saved and never from the photo
 * again. After each stage a script goes over all points so far, and one record holds how far it is (wishRecord.ts). A wish of one
 * step, or one that a single program makes as well, goes down the plain road (road.ts).
 */
import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import type { SeenPicture } from '@/lib/automation/program/programTask';
import { WriterError } from '@/lib/automation/program/writeProgram';
import { ProgramBoxError, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { dimensionText } from '@/lib/shell/copyFormat';

import { newMemory, type Memory } from './passes';
import { missedByScript, spoiledIn, stillLeans } from './pointChecks';
import { eyesOf, takeRoad, type RoadEnd, type RoadJob } from './road';
import { mayHaveSteps, pointsIn, pointsQuestion, stagesFor, type Point } from './wishPoints';
import type { PhotoProgress, SavedPicture, Tick, WishRecord } from './wishRecord';

export interface StageJob extends Omit<RoadJob, 'mustBe' | 'run'> {
  readonly run: (program: string, tools: ProgramBoxTools, files: readonly string[]) => Promise<ProgramBoxOutcome>;
  /** What stages saved, by name; `photo` must find it there, too. */
  readonly made: Map<string, Pixels>;
  /** Files, in words and as small pictures, as at the start. */
  readonly seen: (names: readonly string[]) => Promise<{ readonly words: string; readonly pictures: readonly SeenPicture[] }>;
  /** Of an earlier start that was stopped, with its pictures in `made`. */
  readonly record?: WishRecord | null;
  readonly onSaved?: (record: WishRecord) => Promise<void> | void;
}
export interface StagesEnd extends RoadEnd { /** Null when it was made in one. */ readonly record: WishRecord | null }

type Shown = Extract<ProgramBoxResult, { kind: 'picture' }>;
const isShown = (one: ProgramBoxResult): one is Shown => one.kind === 'picture' && !one.packed;
const pixelsOf = ({ bytes, height, width }: Shown): Pixels => ({ width, height, data: new Uint8ClampedArray(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength) });
const hasClear = ({ data }: Pixels): boolean => { for (let at = 3; at < data.length; at += 4 * 97) if (data[at]! < 8) return true; return false; };
const isPhoto = (name: string): boolean => /\.(?:jpe?g|png|webp|tiff?|heic|avif)$/iu.test(name);
const listOf = (points: readonly Point[], numbers: readonly number[]): string => numbers.map((n) => `- ${points[n]!.what}`).join('\n');

const SAVE = 'Save what the next stage goes on from, with `savePicture`, as .png and in full size: a thing that gets a new ground or another place, alone, as `cutOut` gave it, on clear ground, each thing in a picture of its own with a name that says which it is; what keeps the ground of its photo, as the whole photo with this change. Also save what you leave as it is and what a later stage needs. Nothing else: no new ground, no shadow, no words, no frame, no other size. `answer` says in one sentence what is saved.';
const GO_ON = 'Earlier stages are made, looked at and saved, and their pictures are among the files. Go on from them; make nothing of them anew. One that shows a thing alone on clear ground is what `cutOut` gives: `const jar = await readPicture(\'jar.png\')`, then `stand(jar, {…})` and `shadow`. No `cutOut`, `recolor`, `turn` or `clear` of it again.';

/** What the writer is told of its stage, beside the whole wish. */
function stageWords({ photos: [progress], plan, points }: WishRecord, stage: number): string {
  const now = plan[stage]!, later = plan.slice(stage + 1).flat(), { saved, ticks } = progress!, done = plan.slice(0, stage).flat().filter((n) => ticks[n]!.state === 'done'), missed = plan.slice(0, stage).flat().filter((n) => ticks[n]!.state === 'missed');
  return [
    'This is made in stages, and somebody looks at each before the next begins.',
    saved.length ? `${GO_ON}\n${saved.map(({ height, lay, name, width }) => `- “${name}”, ${dimensionText(width, height)}${lay ? `; ${lay}` : ''}`).join('\n')}` : '',
    done.length ? `This is true already and must stay so:\n${listOf(points, done)}` : '',
    missed.length ? `This could not be done. Leave it as it is, and let \`answer\` say so:\n${missed.map((n) => `- ${points[n]!.what} (${ticks[n]!.why ?? 'it did not come right'})`).join('\n')}` : '',
    `Your program makes ${later.length ? 'only this now, and makes it well' : 'the rest'}:\n${listOf(points, now)}`,
    later.length ? `A later stage makes this, so leave it out:\n${listOf(points, later)}\n${SAVE}` : 'With it all of the wish is done. `answer` says in one or two sentences what the person gets, the earlier stages with it.',
  ].filter(Boolean).join('\n\n');
}
/** What somebody who looks at a stage holds it against. */
const lookWords = (points: readonly Point[], now: readonly number[]): string => `${now.map((n) => points[n]!.what).join(' ')} (This is one stage of the work, saved for the next. What was cut out lies alone on clear ground, drawn here as light squares, and may have a picture of its own beside others. Its new ground, shadow, words and its place and size in the end come later: they are not missing here.)`;

/** Where a thing lay, when it is still the one that was cut out. */
function layOf({ height, width }: Pixels, { steps }: Memory): string | undefined {
  const step = [...steps.values()].reverse().find(({ made }) => made && 'thing' in made && made.thing.pixels.width === width && made.thing.pixels.height === height);
  if (!step?.made || !('thing' in step.made)) return undefined;
  const { on, thing: { box, cutOff } } = step.made;
  return `it lay in “${step.of}” (${dimensionText(on.width, on.height)}) at left ${box.left.toString()}, top ${box.top.toString()}${cutOff.length ? `, where the photo cuts it off: ${cutOff.join(', ')}` : ''}`;
}

/** The point that a remark is most likely about: the one it shares most words with. */
function pointFor(why: string, points: readonly Point[], numbers: readonly number[]): number {
  const wordsOf = (text: string): Set<string> => new Set(text.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []), said = wordsOf(why);
  return numbers.map((n) => ({ n, both: [...wordsOf(points[n]!.what)].filter((word) => said.has(word)).length })).reduce((most, one) => (one.both > most.both ? one : most)).n;
}

const withNote = (outcome: ProgramBoxOutcome, note: string): ProgramBoxOutcome => (outcome.answer ? { ...outcome, answer: { ...outcome.answer, say: [outcome.answer.say.trim(), note].filter(Boolean).join(' ') } } : outcome);
/** An end that is not whole is given as that. */
function howFar({ photos: [progress], points }: WishRecord): string {
  const missed = progress!.ticks.flatMap(({ state, why }, n) => (state === 'done' ? [] : [why ?? points[n]!.what]));
  return missed.length ? `${(points.length - missed.length).toString()} of ${points.length.toString()} steps are done. Not done: ${missed.join(' ')}` : '';
}

export async function takeStages(job: StageJob): Promise<StagesEnd> {
  const { files, made, memory = newMemory(), onSaved, photo, seen, signal, task, wish } = job;
  const inOne = async (points: readonly Point[] | null): Promise<StagesEnd> => ({ ...await takeRoad({ ...job, memory, run: (text, tools) => job.run(text, tools, files), ...(points ? { mustBe: ({ results }) => missedByScript(points, points.map((_, n) => n), results).map(({ why }) => why) } : {}) }), record: null });
  let record = job.record ?? null;
  if (!record) {
    if (!mayHaveSteps(wish) || !files.some(isPhoto)) return inOne(null);
    const answer = await eyesOf(job.ports.ask, signal)(pointsQuestion(wish, files)), points = answer === null ? null : pointsIn(answer, wish), plan = points && stagesFor(points);
    if (!points || !plan) return inOne(points);
    record = { version: 1, wish, points, plan, photos: [{ files, ticks: points.map(() => ({ state: 'open' })), saved: [], stages: [] }], usd: 0 };
  }
  const { plan, points } = record;
  const save = async (progress: PhotoProgress): Promise<void> => { record = { ...record!, photos: [progress], usd: memory.paid.usd }; await onSaved?.(record); };
  await save(record.photos[0]!);

  for (let stage = record.photos[0]!.stages.length; stage < plan.length; stage += 1) {
    const now = plan[stage]!, isLast = stage === plan.length - 1, progress = record.photos[0]!, from = Date.now(), sofar = plan.slice(0, stage + 1).flat();
    // A photo that a tool has worked on is in what was saved. The others go along.
    const used = new Set([...memory.steps.values()].flatMap((step) => step.from)), names = progress.saved.length ? [...progress.saved.map(({ name }) => name), ...files.filter((name) => !used.has(name) && (!isPhoto(name) || files.filter(isPhoto).length > 1))] : files;
    const about = progress.saved.length ? await seen(names) : { words: task.about, pictures: job.pictures };
    const things = progress.saved.flatMap(({ name }) => { const pixels = made.get(name); return pixels && hasClear(pixels) ? [{ name, pixels }] : []; });
    const missed = ({ results }: ProgramBoxOutcome): { readonly point: number; readonly why: string }[] => (isLast
      ? [...missedByScript(points, sofar, results), ...things.flatMap(({ name, pixels }) => results.flatMap((one) => {
        const how = isShown(one) && one.laid ? spoiledIn(pixels, pixelsOf(one), one.laid) : null;
        return how ? [{ point: plan[0]![0]!, why: how === 'squeezed' ? `“${name}” has other proportions in “${one.name}” than it was saved with: lay it with \`stand\`, which keeps them.` : `Something was laid over “${name}” in “${one.name}”: give it a place of its own.` }] : [];
      }))]
      : stillLeans(points, now, results));
    const failed = async (why: string, program: string): Promise<void> => { await save({ ...progress, ticks: progress.ticks.map((tick, n): Tick => (now.includes(n) ? { state: 'missed', why } : tick)), stages: [...progress.stages, { points: now, program, state: 'failed', ms: Date.now() - from }] }); };
    /** What is saved is all there is to give. */
    const asSaved = (program: string): StagesEnd => {
      const results = progress.saved.flatMap(({ height, name, width }): ProgramBoxResult[] => { const pixels = made.get(name); return pixels ? [{ kind: 'picture', name, width, height, quality: null, bytes: new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength) }] : []; });
      return { program, outcome: { answer: { did: 'done', value: null, say: `This is how far it came. ${howFar(record!)}` }, printed: '', results }, doubts: [], looks: [], memory, record };
    };
    let end: RoadEnd;
    try {
      end = await takeRoad({
        ...job, memory, look: 'always', pictures: about.pictures, wish: isLast ? wish : lookWords(points, now),
        task: { ...task, about: about.words, pictures: about.pictures.length, stage: stageWords(record, stage) },
        photo: async (name) => made.get(name) ?? photo(name), run: (text, tools) => job.run(text, tools, names), mustBe: (outcome) => missed(outcome).map(({ why }) => why),
        // Between the stages there is nothing yet that a person could keep.
        ...(isLast ? {} : { onStands: undefined }),
      });
    } catch (error) {
      if (signal.aborted || !(error instanceof ProgramBoxError || error instanceof WriterError || error instanceof NoAnswer) || !progress.saved.length) throw error;
      await failed('No program for it came to its end.', '');
      if (isLast) return asSaved('');
      continue;
    }
    const { answer, results } = end.outcome, shown = results.filter(isShown);
    if (answer?.did !== 'done' || (!isLast && !shown.length)) {
      // Nothing is saved yet, so there is nothing to go on from: what it asks or says is the answer.
      if (answer?.did === 'ask' || !progress.saved.length) return { ...end, record };
      await failed(answer?.say.trim() ?? 'It gave nothing to go on from.', end.program);
      if (isLast) return asSaved(end.program);
      continue;
    }
    const doubts = end.looks.flatMap((one) => one.doubts ?? []), marks = [...missed(end.outcome), ...doubts.filter((one) => one.isMissed).map(({ why }) => ({ point: pointFor(why, points, now), why }))];
    const ticks = progress.ticks.map((tick, n): Tick => { const why = [...new Set(marks.filter(({ point }) => point === n).map((one) => one.why))].join(' '); return why ? { state: 'missed', why } : now.includes(n) ? { state: 'done' } : tick; });
    const saved = isLast ? progress.saved : shown.map((one): SavedPicture => {
      const pixels = pixelsOf(one), base = one.name.slice(one.name.lastIndexOf('/') + 1).replace(/\.\w+$/u, ''), lay = layOf(pixels, memory);
      let name = `${base}.png`;
      for (let n = 2; made.has(name) || files.includes(name); n += 1) name = `${base} ${n.toString()}.png`;
      made.set(name, pixels);
      return { name, width: one.width, height: one.height, ...(lay ? { lay } : {}) };
    });
    await save({ files: progress.files, ticks, saved, stages: [...progress.stages, { points: now, program: end.program, state: doubts.length ? 'doubtful' : 'good', ms: Date.now() - from }] });
    if (isLast) return { ...end, outcome: withNote(end.outcome, howFar(record)), record };
  }
  throw new WriterError('no-program');
}
