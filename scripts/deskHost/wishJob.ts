/**
 * A wish of the app, done by the ladder of the command line (desktop/scripts/pydesk/ladder.ts) and told in rows: Sonnet writes and looks, and Opus goes on only
 * where that is not enough and a Claude plan pays. Each try is written anew into `tries` of the job as soon as it is there, so that a Stop or a host that dies
 * takes nothing away that was finished. The small picture that each stage leaves is told as it comes, from `views` of the job, and is never a result. What the steps themselves need lies in folders of their own, which nobody needs once the job is over.
 */
import { existsSync, realpathSync } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import { SCREEN_EDGE, TRY_MS } from '../../desktop/scripts/pydesk/deskLimits';
import type { DeskDoubtRow, DeskFile, DeskMadeBy, DeskStep, DeskTryRow, DeskWishJob } from '../../desktop/scripts/pydesk/deskRows';
import { noFile, takeSaved } from '../../desktop/scripts/pydesk/forPerson';
import { climbLadder, type RungAsker } from '../../desktop/scripts/pydesk/ladder';
import type { StagePicture, StepAt, TryChecked, TryMade } from '../../desktop/scripts/pydesk/oneGo';
import { removeLeft, takePlain } from '../../desktop/scripts/pydesk/plainFiles';
import type { AskModel } from '../../desktop/scripts/pydesk/resultEye';
import { MOST_WHY, sizeOf, toldTools, type JobPorts, type LastRow } from './programJob';
import { modelOf } from './whoAnswers';

/** What a run that broke off left of its steps. Its finished tries stay, and so does what the slow tools gave. */
const OF_STEPS = /^(?:\d+-(?:haiku|sonnet|opus)|choice-\d+|ladder\.json(?:\.new)?)$/u, TRY = /^try-(\d+)$/u;
const TOO_LONG = `It took longer than ${(TRY_MS / 60_000).toString()} minutes`;
/** The card says before Send who does the work, so this is for the ladder alone. */
const NO_TOP = 'Claude Opus goes on only where a Claude plan pays.';
const SAYS: Readonly<Record<StepAt['does'], (who: string) => string>> = {
  write: (who) => `${who} is writing the program`, run: () => 'The program is running', mend: () => 'A step stopped and is written again', goOn: () => 'Claude checks what is there so far',
  measure: () => 'Measuring the result', look: () => 'Looking at the result', redo: () => 'A step is done again',
};

interface Laid { readonly nth: number; readonly note: string; readonly code: string; readonly files: readonly DeskFile[]; readonly stayed: readonly string[]; readonly by: DeskMadeBy }

export async function runWishJob({ pays, photos, texts = [], way, wish }: DeskWishJob, { ask, folder, signal, tell, tools }: JobPorts): Promise<LastRow> {
  const from = performance.now(), handed = (name: string): string => join(folder, 'handed', name), missing = [...photos, ...texts].filter((name) => !existsSync(handed(name)));
  if (missing.length) return { is: 'stopped', by: 'trouble', why: `Never handed in: ${missing.join(', ')}.` };
  const home = realpathSync(folder), before = await readdir(home), late = AbortSignal.timeout(TRY_MS), answered = new Set<string>();
  for (const one of before) if (OF_STEPS.test(one)) await removeLeft(join(home, one));
  const triesBefore = before.includes('tries') ? await readdir(join(home, 'tries')) : [];
  let calls = 0, step: 'sonnet' | 'opus' = 'sonnet', answers = 0, usd = 0, tries = Math.max(0, ...triesBefore.map((name) => Number(TRY.exec(name)?.[1] ?? 0)));
  const madeBy = (): DeskMadeBy => ({ engine: 'python', model: modelOf({ way, step }), tools: [...answered] });
  const forPerson = (words: string): string => words.replaceAll(home, 'the folder of the job').slice(0, MOST_WHY);

  const counted: AskModel = async (question, stop) => {
    const spent = (cost: number): void => { usd += cost; tell({ is: 'spent', way, usd, answers }); };
    try { const answer = await ask(question, stop); answers += 1; spent(answer.usd); return answer; } catch (error) { const { usd: cost = 0 } = error as { readonly usd?: number }; if (cost > 0) spent(cost); throw error; }
  };
  /** Main says in words for the person why no answer came. Until the next answer that stands for the way being closed: no other model takes its place. */
  const askerOf = (isTop: boolean): RungAsker => {
    let lost = isTop && pays !== 'plan' ? NO_TOP : null;
    return {
      lost: () => lost,
      ask: async (question, stop) => {
        try { const answer = await counted(isTop ? { ...question, step: 'opus' } : question, stop); lost = null; return answer; } catch (error) { if (!stop.aborted) lost = error instanceof Error ? error.message : String(error); throw error; }
      },
    };
  };

  const onStep = (_: string, at?: StepAt): void => {
    if (!at) return;
    const row = (does: DeskStep, says: string): void => { tell({ is: 'step', does, says, stage: at.stage ?? null, of: at.of ?? null, title: at.title ?? null, why: at.why === undefined ? null : forPerson(at.why) }); };
    if (at.by === undefined) { row(at.does, SAYS[at.does](step === 'opus' ? 'Claude Opus' : 'Claude Sonnet')); return; }
    step = at.by === 'opus' ? 'opus' : 'sonnet';
    if (step === 'opus') row(at.does, 'That is not enough yet, so Claude Opus goes on');
  };

  /** By the folder that the runner keeps each in. */
  const laid = new Map<string, Promise<Laid>>();
  const lay = async (nth: number, by: DeskMadeBy, { code, files, note }: TryMade): Promise<Laid> => {
    const own = `tries/try-${nth.toString()}`, { stayed, taken } = await takeSaved(files.map((path) => [path, basename(path)] as const), join(home, own));
    const made = taken.map((name): DeskFile => { const size = sizeOf(join(home, own, name)); return { file: `${own}/${name}`, name, width: size?.width ?? null, height: size?.height ?? null }; });
    if (made.length) tell({ is: 'try', try: nth, went: 'made', files: made, note, why: null, ...by });
    return { nth, note, code, files: made, stayed, by };
  };
  const onMade = (made: TryMade): void => { const going = lay(tries += 1, madeBy(), made); going.catch(() => undefined); laid.set(dirname(made.files[0]!), going); };

  /** A file that stayed behind has taken its place out of the count. */
  const pictureOf = (files: readonly string[], made: Laid, nth: number): number | null => { const path = files[nth], at = path === undefined ? -1 : made.files.findIndex(({ name }) => name === basename(path)); return at < 0 ? null : at; };
  /** What speaks against a try, each in a row of its own. `lost`: why Claude could not go on, which says nothing of the result. */
  const tellDoubts = (made: Laid, { doubts, files, findings, lost = null, ownDoubts, remarks = [] }: TryChecked & { readonly lost?: string | null; readonly remarks?: readonly string[] }): number => {
    const doubt = (why: string, more: Partial<Pick<DeskDoubtRow, 'by' | 'picture' | 'place' | 'stage' | 'weight' | 'isUnsure' | 'isUnasked'>>): void => { tell({ is: 'doubt', by: 'work', why: forPerson(why), try: made.nth, picture: null, place: null, stage: null, weight: null, ...more }); };
    const told = [...new Set(doubts)].filter((one) => one !== NO_TOP);
    for (const why of told) {
      const found = findings.find((one) => one.why === why), picture = found ? pictureOf(files, made, found.picture) : null;
      if (found) doubt(why, { by: found.by === 'code' ? 'code' : 'look', picture, place: picture === null ? null : found.at, stage: found.stage, weight: found.weight, ...(found.isUnasked ? { isUnasked: true } : {}) });
      else if (ownDoubts.includes(why)) doubt(why, { by: 'code', isUnsure: true });
      else doubt(why, why === lost ? { by: 'way' } : /^Nobody (?:could look|looked) at /u.test(why) ? { by: 'nobody' } : {});
    }
    // A word of the writer or of a look, and no more. That alone does not make the result a doubtful one.
    for (const why of remarks) doubt(why, { by: /^Claude was asked about .* and did not answer\.$/su.test(why) ? 'nobody' : 'writer' });
    if (made.stayed.length) doubt(`Not handed over: ${made.stayed.join('; ')}.`, { by: 'code' });
    return told.length + made.stayed.length;
  };
  /** In order, and each behind the row of its try. Should all of this end at once, the card still knows what was found. */
  let checking: Promise<unknown> = Promise.resolve();
  const onChecked = (checked: TryChecked): void => {
    const going = laid.get(dirname(checked.files[0]!));
    checking = checking.then(async () => { const made = await going; if (!made?.files.length) return; tell({ is: 'try', try: made.nth, went: 'checked', files: made.files, note: made.note, why: null, ...made.by }); tellDoubts(made, checked); }).catch(() => undefined);
  };

  let pictures = before.includes('views') ? (await readdir(join(home, 'views'))).length : 0, showing: Promise<unknown> = Promise.resolve();
  /** In order. One that cannot be had holds nothing up: the work does not need it. */
  const first = photos[0] === undefined ? null : sizeOf(handed(photos[0]));
  const copied = async (path: string, file: string): Promise<ReturnType<typeof sizeOf>> => (await takePlain(path, join(home, file)) === null ? sizeOf(join(home, file)) : null);
  const onLeft = ({ height, large, name, path, stage, width }: StagePicture): void => {
    const nth = (pictures += 1).toString(), file = `views/${nth}-left.jpg`, isWhole = first?.width === width && first.height === height;
    showing = showing.then(async () => {
      const size = await copied(path, file), larger = `views/${nth}-left-large.jpg`, screen = size && isWhole && large !== undefined ? await copied(large, larger).catch(() => null) : null;
      if (size) tell({ is: 'view', of: 'stage', file, width: size.width, height: size.height, stage, name, place: null, scale: null, ...(isWhole ? { isWhole: true as const } : {}), ...(screen && Math.max(screen.width, screen.height) <= SCREEN_EDGE ? { large: larger } : {}) });
    }).catch(() => undefined);
  };

  const ended = (how: 'done' | 'in doubt' | 'refused', says: string, files: readonly DeskFile[] = [], by = madeBy(), [stages, redos]: readonly [number, number] = [0, 0]): LastRow => ({ is: 'ended', end: how, ...by, files, note: says, stages, redos, answers, usd, seconds: Math.round((performance.now() - from) / 100) / 10 });
  const ran = await climbLadder({
    wish, photos: photos.map(handed), ...(texts.length ? { texts: texts.map(handed) } : {}), folder: home, ...(first ? { largeFor: first } : {}), tools: { ...toldTools(tools, tell, () => calls += 1, (tool) => { answered.add(tool); }), close: () => undefined },
    signal: AbortSignal.any([signal, late]), onStep, onMade, onChecked, onLeft, start: 'sonnet', looker: 'sonnet', writerOf: (model) => askerOf(model === 'opus'), lookerOf: () => askerOf(false),
  }).catch((error: unknown) => { if (!late.aborted || signal.aborted) throw error; return null; });
  // Also those that nobody took: a row that came after the last one would be lost.
  const all = (await Promise.allSettled(laid.values())).flatMap((one) => (one.status === 'fulfilled' && one.value.files.length ? [one.value] : []));
  await Promise.all([checking, showing]);
  if (late.aborted) tell({ is: 'limit', limit: 'run-ms', value: TRY_MS, says: TOO_LONG });
  if (!ran) return ended('refused', `${TOO_LONG}.`);
  const { end: { doubts, files, note, question, remarks = [], unchecked }, ladder: { lost }, ownDoubts = [], record: { findings, program, redos } } = ran;
  if (question !== null) tell({ is: 'question', question: 1, by: 'program', asks: question, choices: [], answer: null, answeredBy: null });
  const made = files[0] === undefined ? null : await laid.get(dirname(files[0]))!;
  // What the program had finished before it stopped is there for the person, as a try that nobody checked.
  if (!made && unchecked?.files.length) await lay(tries += 1, madeBy(), { files: unchecked.files.map((name) => join(unchecked.folder, name)), note: forPerson(unchecked.note), code: '' });
  if (!made) return ended('refused', forPerson(question === null ? note.replace(NO_TOP, '').trim() : 'The program asks something, and an answer cannot reach it yet.'));
  if (!made.files.length) return ended('refused', forPerson(noFile(made.stayed)));

  await writeFile(join(home, 'program.py'), made.code);
  // The one that stands comes last.
  const went = ({ by, files: its, note: says, nth }: Laid, how: DeskTryRow['went']): void => { tell({ is: 'try', try: nth, went: how, files: its, note: says, why: null, ...by }); };
  for (const one of all) if (one !== made) went(one, 'dropped');
  went(made, 'kept');
  const against = tellDoubts(made, { doubts, files, findings, lost, ownDoubts, remarks });
  return ended(against > 0 ? 'in doubt' : 'done', forPerson(note), made.files, made.by, [program.length, redos.length]);
}
