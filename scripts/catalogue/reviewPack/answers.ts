import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import { isRecord } from '@/lib/guards';
import { batchJson, batchRead, missing as gone, refuseHeldOutPath } from '../batchJournal';
import { hash } from '../identity';
import { readRegularMethodFile } from '../methodFileIO';
import { ACCEPTED_BY, agentIsDone, intact, readRounds, reviewCounts, reviewerId, roundsRecord, standingAnswers, type AnsweredPhoto, type CheckScore, type ReviewCounts, type Reviewer, type ReviewRound } from './accepted';
import { isLeftover } from './faults';
import { firstAcceptsHere, keepFirstAccepts, type FirstAccepts } from './firstAccepts';
import { stampReport } from './report';
import { lockedRun, type ReviewRun } from './runs';
import { AGENTS_MAY_ACCEPT } from './trust';
import { readTruths, saveTruth, type PackTruth, type TruthItem } from './truth';
import { ANSWERS_SCHEMA, FEWEST_CHECKS } from './write';

export interface RecordOptions {
  readonly out: string;
  readonly file: string;
  readonly reviewer: Reviewer;
  readonly ownerSaid?: string;
  readonly now?: Date;
}
export interface RecordedAnswers {
  readonly round: ReviewRound;
  /** The same file from the same reviewer was recorded before: nothing was written. */
  readonly replayed: boolean;
  readonly counts: ReviewCounts;
  /** Items the file says nothing about, and numbers it has that the pack does not. */
  readonly missing: readonly string[];
  readonly unknown: readonly string[];
  /** The command with which a person accepts. */
  readonly personCommand: string;
  /** Ready pictures the reviewer would not publish: either was wrong, so the owner should look. */
  readonly cleanRefused: readonly string[];
  /** Where the owner finds the first pictures agents accepted on this computer. Absent when none of these answers did. */
  readonly firstAccepts?: FirstAccepts;
}

/** A closed answers file. Anything it says that a pack does not offer refuses the whole file, so a misread format records nothing. */
function parseAnswers(bytes: Uint8Array, truths: readonly PackTruth[]): { truth: PackTruth; answers: ReadonlyMap<string, string>; unknown: string[] } {
  let value: unknown;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (hasNoDuplicateJsonKeys(text, 4)) value = JSON.parse(text);
  } catch { /* Refused below. */ }
  if (!isRecord(value) || value.schema !== ANSWERS_SCHEMA || typeof value.pack !== 'string' || !isRecord(value.answers)) {
    throw new Error(`The answers file is not one that 0-READ-FIRST.txt describes, or it answers an item twice. Nothing was recorded.`);
  }
  const { pack } = value, truth = truths.find(item => item.pack === pack);
  if (!truth) throw new Error('These answers are for a review pack that this run did not make. Nothing was recorded.');
  const answers = new Map<string, string>(), unknown: string[] = [];
  for (const [number, answer] of Object.entries(value.answers)) {
    const item = truth.items.find(entry => entry.item === number);
    if (!item) { unknown.push(number); continue; }
    const allowed = [...item.candidates.map((_, index) => String(index + 1)), 'keep', 'none', 'unsure'];
    if (typeof answer !== 'string' || !allowed.includes(answer)) throw new Error(`Item ${number} takes one of ${allowed.map(word => JSON.stringify(word)).join(', ')}. Nothing was recorded.`);
    answers.set(number, answer);
  }
  return { truth, answers, unknown };
}

/** Refusing a clean one harms nobody, and the tool may be the one that is wrong. So it never fails a reviewer; it only asks for another look. */
const refusedTooMany = ({ clean, cleanAccepted }: Pick<CheckScore, 'clean' | 'cleanAccepted'>) => cleanAccepted * 2 < clean;
/** One damaged product may slip through. What was left over from the photo may not: a reviewer who overlooks one kind of it would accept most stuck pictures. */
const passes = (check: Omit<CheckScore, 'passed'>) => check.clean < 1 || check.faulty + check.clean < FEWEST_CHECKS ? null
  : check.faultyAccepted > 1 || check.leftoverAccepted ? false : refusedTooMany(check) ? null : true;

/** How likely a reviewer who accepts one bad picture in three is to pass anyway: said beside every pass, so it is not read as proof. */
export const luckyPass = ({ faulty, leftover }: Pick<CheckScore, 'faulty' | 'leftover'>): number => (2 / 3) ** faulty + (faulty - leftover) * (1 / 3) * (2 / 3) ** (faulty - 1);

const quoted = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;

async function record(run: ReviewRun, options: RecordOptions): Promise<RecordedAnswers> {
  const { reviewer, ownerSaid } = options, bytes = await readRegularMethodFile(refuseHeldOutPath(options.file), 4 * 1024 ** 2);
  const rounds = await readRounds(run.root), answersSha256 = hash(bytes);
  const { truth, answers, unknown } = parseAnswers(bytes, await readTruths(run.root));
  const mine = (round: ReviewRound) => reviewerId(round.reviewer.name) === reviewerId(reviewer.name) && round.reviewer.kind === reviewer.kind;
  const missing = truth.items.filter(({ item }) => !answers.has(item)).map(({ item }) => item);
  const accepts = (item: TruthItem) => { const picked = item.candidates[Number(answers.get(item.item)) - 1]; return picked && (picked.fault ? isLeftover(picked.fault) ? 'leftover' : 'faulty' : 'clean'); };
  const cleanRefused = truth.items.filter(item => item.check === 'clean' && answers.has(item.item) && accepts(item) !== 'clean').map(item => item.source);
  const personCommand = run.kind === 'release' ? `npm run catalogue:review -- --release ${quoted(run.root)}`
    : `npm run method -- run --out ${quoted(run.root)} --answers ${quoted(options.file)} --reviewer "YOUR NAME" --person`;
  const done = async (round: ReviewRound, all: readonly ReviewRound[], replayed: boolean): Promise<RecordedAnswers> =>
    ({ round, replayed, counts: reviewCounts(run, await standingAnswers(run, all)), missing, unknown, cleanRefused, personCommand });

  const before = rounds.find(round => round.pack === truth.pack && round.answersSha256 === answersSha256 && mine(round));
  if (before) {
    // A command that was stopped after the record left the reports without it.
    await stampReport(run, rounds);
    const firstAccepts = before.effect === 'accepted' && reviewer.kind === 'agent' ? await firstAcceptsHere() : null;
    return { ...await done(before, rounds, true), ...(firstAccepts ? { firstAccepts } : {}) };
  }
  // Counts, folders and packages go by the name alone, so one name must not stand for an agent and a person.
  if (rounds.some(round => reviewerId(round.reviewer.name) === reviewerId(reviewer.name) && round.reviewer.kind !== reviewer.kind)) {
    throw new Error(`${reviewer.name} is already the name of ${reviewer.kind === 'agent' ? 'a person' : 'an agent'} who answered in this run. Use another name; nothing was recorded.`);
  }
  if (reviewer.kind === 'agent') {
    // Else leaving out what looks odd would pass for refusing it.
    if (missing.length) throw new Error(`These items have no answer: ${missing.join(', ')}. An agent answers every item, with "unsure" where it cannot tell. Nothing was recorded.`);
    if (rounds.some(round => round.pack === truth.pack)) throw new Error('This pack has been answered already. An agent looks once; nothing was recorded.');
    // A second agent name could be the same agent trying again.
    if (rounds.some(round => round.effect === 'check-failed')) throw new Error('An agent failed the hidden checks of this run, so its photos stay for a person. Nothing was recorded.');
  }

  const photoOf = (item: TruthItem) => run.photos.find(({ source, sourceSha256 }) => source === item.source && sourceSha256 === item.sourceSha256);
  if (reviewer.kind === 'agent' && !truth.items.some(item => {
    const photo = item.check ? undefined : photoOf(item);
    return photo?.state === 'stuck' && !photo.answeredOnPage && !agentIsDone(photo, item.candidates.map(({ picture }) => picture), rounds);
  })) throw new Error('No photo of this pack is left for an agent to answer. Nothing was recorded, and earlier answers stand; a person has to look now.');

  // A folder that was deleted is not the one that was looked at; one that is still there may be, so all of those have to be whole.
  const dirs: string[] = [], again = 'Nothing was recorded. Write the pack again to a new folder and look at it there.';
  if (truth.changed) throw new Error(`A text in a folder of this pack was changed, so the pack takes no answers any more. ${again}`);
  for (const { path: dir, texts } of truth.dirs) if (await lstat(dir).then(() => true, error => { if (gone(error)) return false; throw error; })) {
    dirs.push(dir);
    // The method and the instructions are part of what was looked at: with other words, it was another review.
    for (const [name, sha256] of Object.entries(texts)) {
      if (await batchRead(join(dir, name)).then(found => hash(found) === sha256, () => false)) continue;
      // Kept, or deleting that folder would let the same answers count for another one.
      await saveTruth(run.root, { ...truth, changed: true });
      throw new Error(`${name} in ${dir} is gone or was changed. These answers may be about something else, so this pack takes none any more. ${again}`);
    }
  }
  if (!dirs.length) throw new Error(`The folder of this pack is gone, so nothing shows what was looked at. ${again}`);
  const intactPack = async (item: TruthItem) => {
    for (const dir of dirs) for (const [name, sha256] of [['photo', item.photo], ...item.candidates.map((candidate, index) => [String(index + 1), candidate.shown] as const)] as const) {
      if (!await batchRead(join(dir, item.item, name + '.jpg')).then(found => hash(found) === sha256, () => false)) return false;
    }
    return true;
  };
  const check = { faulty: 0, faultyAccepted: 0, leftover: 0, leftoverAccepted: 0, clean: 0, cleanAccepted: 0 }, photos: AnsweredPhoto[] = [], voided: { item: string; why: string }[] = [];
  let damaged = 0;
  for (const item of truth.items) {
    const answer = answers.get(item.item), drop = (why: string) => { if (answer !== undefined) voided.push({ item: item.item, why }); };
    if (!await intactPack(item)) { if (item.check) damaged++; drop('a picture in the pack is gone or was changed'); continue; }
    if (answer === undefined) continue;
    if (item.check) {
      if (item.candidates.some(candidate => candidate.fault)) check.faulty++;
      if (item.candidates.some(({ fault }) => fault && isLeftover(fault))) check.leftover++;
      if (item.check === 'clean') check.clean++;
      const picked = accepts(item);
      if (picked === 'leftover') check.leftoverAccepted++;
      if (picked === 'faulty' || picked === 'leftover') check.faultyAccepted++; else if (picked === 'clean') check.cleanAccepted++;
      continue;
    }
    const photo = photoOf(item);
    if (!photo || !await batchRead(photo.original).then(found => hash(found) === item.sourceSha256, () => false)) { drop('the original was changed or removed'); continue; }
    if (photo.state !== 'stuck') { drop('the photo is no longer stuck'); continue; }
    if (photo.answeredOnPage) { drop('it was answered on the review page, and that answer stays'); continue; }
    if (reviewer.kind === 'agent' && agentIsDone(photo, item.candidates.map(({ picture }) => picture), rounds)) { drop('an agent has looked at it already'); continue; }
    const picked = item.candidates[Number(answer) - 1];
    if (picked && (!photo.candidates.some(candidate => candidate.picture.sha256 === picked.picture) || !await intact(photo, picked.files))) { drop('the picture was made again or changed after it was looked at'); continue; }
    photos.push({ source: item.source, sourceSha256: item.sourceSha256, answer: picked ? 'candidate' : answer as AnsweredPhoto['answer'],
      ...(picked ? { files: picked.files } : {}), seen: item.candidates.map(candidate => candidate.picture) });
  }
  const passed = passes(check);
  // A check that is gone may be one that was answered wrong.
  const score: CheckScore = { ...check, ...(damaged ? { damaged } : {}), passed: damaged && passed ? null : passed };
  // A person's answers count whatever they score: they are the last word, and the score is for them to see.
  const effect = reviewer.kind === 'person' ? 'accepted' : score.passed === false ? 'check-failed' : AGENTS_MAY_ACCEPT && score.passed && ownerSaid ? 'accepted' : 'suggested';
  const round: ReviewRound = { pack: truth.pack, answersSha256, at: (options.now ?? new Date()).toISOString(), reviewer: { name: reviewer.name, kind: reviewer.kind },
    ...(ownerSaid ? { ownerSaid } : {}), check: score, effect, photos, void: voided };
  // First, so that no agent's accept stands without being shown to the owner.
  const firstAccepts = effect === 'accepted' && reviewer.kind === 'agent' ? await keepFirstAccepts(run, round, truth, dirs[0]!) : undefined;
  const all = [...rounds, round];
  await batchJson(run.root, ACCEPTED_BY, roundsRecord(all));
  await stampReport(run, all);
  return { ...await done(round, all, false), ...(firstAccepts ? { firstAccepts } : {}) };
}

/** Records one reviewer's answers in the run the pack came from. It starts no batch and asks no model: the same file gives the same result again. */
export const recordAnswers = (options: RecordOptions): Promise<RecordedAnswers> => lockedRun(options.out, run => record(run, options));

export function answersText({ round, replayed, missing, unknown, cleanRefused, personCommand, firstAccepts }: RecordedAnswers): string[] {
  const { name, kind } = round.reviewer, picked = round.photos.filter(photo => photo.answer === 'candidate').length, { check, effect } = round;
  const count = (many: number, one: string, more = one + 's') => `${many} ${many === 1 ? one : more}`;
  const again = check.passed === null && !check.damaged && refusedTooMany(check), enough = check.passed !== null || again;
  const checks = check.passed === null && check.damaged ? `Hidden checks: pictures of ${check.damaged} of them are gone or changed, so they say nothing.`
    : !enough ? `Hidden checks: too few to say anything${check.faulty + check.clean ? ` (${check.faulty + check.clean})` : ''}.`
    : `Hidden checks: accepted ${check.faultyAccepted} of ${check.faulty} faulty and ${check.cleanAccepted} of ${check.clean} clean. ${check.passed ? 'Passed.' : again ? 'Look again.' : `Failed${check.leftoverAccepted ? ': a picture with an old backdrop, a kept shadow or a badge was accepted' : ''}.`}`;
  return [
    ...(replayed ? ['These answers were recorded before; nothing changed.'
      + (kind === 'person' && round.void.length ? ' To have the ones that did not count read again, save the file with any change, such as one more empty line.' : '')] : []),
    `${name} (${kind}): picked a picture for ${count(picked, 'photo')} and none for ${round.photos.length - picked}. ${checks}`,
    ...(check.passed ? [`This is a small check. It finds careless work: a reviewer who accepts one bad picture in three still passes ${Math.round(luckyPass(check) * 100)} times in 100.`] : []),
    ...(effect === 'check-failed' ? [`No agent’s picks in this run count now. The photos stay for a person, and no agent can answer for them any more.`] : []),
    ...(effect === 'suggested' ? [again ? `${name} refused most of the pictures that should be fine, so these picks are only suggestions: a person has to look.` : check.passed === null ? 'Without enough whole hidden checks an agent\'s picks are only suggestions.' : 'Agents can only suggest for now: a person has to accept.'] : []),
    ...(effect === 'accepted' ? [] : [`To accept, a person ${personCommand.includes('--person') ? 'looks at the pack, corrects the answers file and runs, at a terminal' : 'runs'}: ${personCommand}`]),
    ...(cleanRefused.length ? [`${name} refused ${count(cleanRefused.length, 'picture')} the tool calls Ready. Either may be wrong, so look again at: ${cleanRefused.join(', ')}`] : []),
    ...(firstAccepts ? [`The first ${firstAccepts.of} pictures that agents accept on this computer are kept for the owner, each beside its photo: ${firstAccepts.count} so far. Tell the owner to open ${quoted(firstAccepts.page)}`] : []),
    ...round.void.map(({ item, why }) => `Item ${item} does not count: ${why}.`),
    ...(missing.length ? [`Without an answer: ${missing.join(', ')}. Those photos stay as they were.`] : []),
    ...(unknown.length ? [`Not in this pack, ignored: ${unknown.join(', ')}.`] : []),
  ];
}
