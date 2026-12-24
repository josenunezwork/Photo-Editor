import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { batchRead, missing } from '../batchJournal';
import { hash, slug } from '../identity';
import type { ReviewFile, ReviewPhoto, ReviewRun } from './runs';

/**
 * What named reviewers answered about a run's stuck photos, one round per answers file, never edited afterwards. The run's
 * own report keeps the photo held, so a reader that does not know this file leaves the photo out. Never merge these with
 * `review-decisions.json`: older copies of the tool would read an agent's pick there as the person's own accept.
 */
export const ACCEPTED_BY = 'accepted-by.json';
const SCHEMA = 'accepted-by-v1';
const MAX_BYTES = 64 * 1024 ** 2;

export type ReviewerKind = 'agent' | 'person';
export interface Reviewer { readonly name: string; readonly kind: ReviewerKind }
export type ReviewAnswer = 'candidate' | 'keep' | 'none' | 'unsure';
export interface AnsweredPhoto {
  readonly source: string;
  readonly sourceSha256: string;
  readonly answer: ReviewAnswer;
  /** The picked candidate's delivered files, relative to the photo's folder in the run. */
  readonly files?: readonly ReviewFile[];
  /** SHA-256 of every delivered picture the reviewer had in front of them for this photo. */
  readonly seen: readonly string[];
}
export interface CheckScore {
  readonly faulty: number;
  readonly faultyAccepted: number;
  /** Of the faulty ones, those with something left over from the photo. */
  readonly leftover: number;
  readonly leftoverAccepted: number;
  readonly clean: number;
  readonly cleanAccepted: number;
  /** Checks whose pack pictures were gone or changed when the answers came. With one of them nobody can pass. */
  readonly damaged?: number;
  /** Null when the checks say nothing: too few, or some were damaged. */
  readonly passed: boolean | null;
}
export interface ReviewRound {
  readonly pack: string;
  readonly answersSha256: string;
  readonly at: string;
  readonly reviewer: Reviewer;
  /** The owner's words the agent said it was given. A statement, not a proof. */
  readonly ownerSaid?: string;
  readonly check: CheckScore;
  /** Fixed when recorded: a later change of the rules never turns a suggestion into an accept. */
  readonly effect: 'accepted' | 'suggested' | 'check-failed';
  readonly photos: readonly AnsweredPhoto[];
  /** Answers that count for nothing, and why. */
  readonly void: readonly { readonly item: string; readonly why: string }[];
}

export interface Standing { readonly state: 'accepted' | 'suggested'; readonly by: Reviewer; readonly at: string; readonly files: readonly ReviewFile[] }

/** Reads the record. A damaged one is an error, never "nobody answered". */
export async function readRounds(root: string): Promise<readonly ReviewRound[]> {
  const path = join(root, ACCEPTED_BY);
  const bytes = await batchRead(path, MAX_BYTES).catch(error => { if (missing(error)) return null; throw error; });
  if (!bytes) return [];
  let value: unknown;
  try { value = JSON.parse(bytes.toString('utf8')); } catch { /* Refused below. */ }
  const files = (list: unknown) => Array.isArray(list) && list.length > 0 && list.every(file => isRecord(file) && typeof file.path === 'string' && typeof file.sha256 === 'string');
  if (!isRecord(value) || value.schema !== SCHEMA || !Array.isArray(value.rounds) || !value.rounds.every(round => isRecord(round)
    && typeof round.pack === 'string' && typeof round.at === 'string' && isRecord(round.check) && ['accepted', 'suggested', 'check-failed'].includes(String(round.effect))
    && isRecord(round.reviewer) && typeof round.reviewer.name === 'string' && (round.reviewer.kind === 'agent' || round.reviewer.kind === 'person')
    && Array.isArray(round.photos) && round.photos.every(photo => isRecord(photo) && typeof photo.source === 'string' && typeof photo.sourceSha256 === 'string'
      && Array.isArray(photo.seen) && (photo.answer === 'candidate' ? files(photo.files) : photo.files === undefined)))) {
    throw new Error(`${path} cannot be read. It was not changed.`);
  }
  return value.rounds as unknown as ReviewRound[];
}
export const roundsRecord = (rounds: readonly ReviewRound[]) => ({ schema: SCHEMA, rounds });

/**
 * Two spellings of one name are one reviewer, and one folder of the package. A name with letters that a slug drops keeps a
 * mark of its own, or all names in another script would be one reviewer.
 */
export function reviewerId(name: string): string {
  const plain = name.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/gu, '');
  return slug(plain) + (/^[a-z0-9 .-]*$/u.test(plain) ? '' : '-' + hash(plain).slice(0, 8));
}
export const acceptedFolder = (name: string): string => 'accepted-by-' + reviewerId(name);

/** By their bytes: a later run may keep the same files in another of its folders. */
const sameFiles = (a: readonly ReviewFile[], b: readonly ReviewFile[]) => a.length === b.length && a.every((file, index) => file.sha256 === b[index]!.sha256);
const entriesAbout = (photo: ReviewPhoto, rounds: readonly ReviewRound[]) => rounds.flatMap(round => round.photos
  .filter(entry => entry.source === photo.source && entry.sourceSha256 === photo.sourceSha256).map(entry => ({ round, entry })));

/** How often anyone answered about this original, and the pictures of it an agent has already seen. */
export function looksAt(photo: ReviewPhoto, rounds: readonly ReviewRound[]): { looks: number; seenByAgent: ReadonlySet<string> } {
  const about = entriesAbout(photo, rounds);
  return { looks: about.length, seenByAgent: new Set(about.flatMap(({ round, entry }) => round.reviewer.kind === 'agent' ? entry.seen : [])) };
}

/** One look by an agent and one by a person. */
export const MOST_LOOKS = 2;
/** Whether an agent's answer about these pictures of a photo could not count any more. */
export function agentIsDone(photo: ReviewPhoto, pictures: readonly string[], rounds: readonly ReviewRound[]): boolean {
  const { looks, seenByAgent } = looksAt(photo, rounds);
  return looks >= MOST_LOOKS || pictures.every(picture => seenByAgent.has(picture));
}

/**
 * The answer that stands for a stuck photo, by the records alone. A person beats an agent, whichever came first, and the
 * review page beats both. Once an agent failed the checks no agent has picks in the run: two names may be one agent. A pick counts only while it is
 * still one of the photo's candidates.
 */
export function standingFor(photo: ReviewPhoto, rounds: readonly ReviewRound[]): Standing | null {
  if (photo.state !== 'stuck' || photo.answeredOnPage) return null;
  const failed = rounds.some(round => round.effect === 'check-failed');
  let agent = null as Standing | null, person = null as Standing | 'refused' | null;
  for (const { round, entry } of entriesAbout(photo, rounds)) {
    const { reviewer: by, at, effect } = round;
    const picked = entry.files && photo.candidates.find(candidate => sameFiles(candidate.files, entry.files!))?.files;
    if (by.kind === 'person') {
      if (picked) person = { state: 'accepted', by, at, files: picked };
      else if (photo.candidates.some(candidate => entry.seen.includes(candidate.picture.sha256))) person = 'refused';
    } else if (picked && effect !== 'check-failed' && !failed && !(agent?.state === 'accepted' && effect === 'suggested')) {
      agent = { state: effect, by, at, files: picked };
    }
  }
  return person === 'refused' ? null : person ?? agent;
}

/** What stands for each stuck photo of a run whose files are still byte for byte the ones the reviewer saw. */
export async function standingAnswers(run: ReviewRun, rounds: readonly ReviewRound[]): Promise<ReadonlyMap<string, Standing>> {
  const standing = new Map<string, Standing>();
  for (const photo of rounds.length ? run.photos : []) {
    const answer = standingFor(photo, rounds);
    if (answer && await intact(photo, answer.files)) standing.set(photo.source, answer);
  }
  return standing;
}
export async function intact(photo: ReviewPhoto, files: readonly ReviewFile[]): Promise<boolean> {
  for (const file of files) if (!await batchRead(join(photo.folder, file.path)).then(bytes => hash(bytes) === file.sha256, () => false)) return false;
  return true;
}

export interface ReviewCounts {
  readonly ready: number;
  readonly accepted: { readonly count: number; readonly byName: Readonly<Record<string, number>> };
  readonly suggested: { readonly count: number; readonly byName: Readonly<Record<string, number>> };
  /** Answered on the review page, which takes no name. */
  readonly onPage: { readonly accepted: number; readonly rejected: number };
  /** Neither Ready nor answered; the suggested ones are among them. */
  readonly left: number;
}
export function reviewCounts(run: Pick<ReviewRun, 'photos'>, standing: ReadonlyMap<string, Standing>): ReviewCounts {
  const of = (state: Standing['state']) => {
    const byName: Record<string, number> = {};
    for (const { by } of [...standing.values()].filter(item => item.state === state)) byName[by.name] = (byName[by.name] ?? 0) + 1;
    return { count: Object.values(byName).reduce((sum, count) => sum + count, 0), byName };
  };
  const page = (answer: 'accept' | 'reject') => run.photos.filter(photo => photo.answeredOnPage === answer).length;
  const ready = run.photos.filter(photo => photo.state === 'ready' && !photo.answeredOnPage).length;
  const accepted = of('accepted'), onPage = { accepted: page('accept'), rejected: page('reject') };
  return { ready, accepted, suggested: of('suggested'), onPage, left: run.photos.length - ready - accepted.count - onPage.accepted - onPage.rejected };
}
/** Separate numbers that are never added up: proven by the device, accepted by a name, and left for a person. */
export function countsText({ ready, accepted, suggested, onPage, left }: ReviewCounts): string {
  const names = (byName: Readonly<Record<string, number>>, line: (count: number, name: string) => string) =>
    Object.entries(byName).sort(([a], [b]) => a < b ? -1 : 1).map(([name, count]) => line(count, name));
  return [`${ready} Ready.`, ...names(accepted.byName, (count, name) => `${count} Accepted by ${name}.`),
    ...(onPage.accepted ? [`${onPage.accepted} accepted on the review page.`] : []), ...(onPage.rejected ? [`${onPage.rejected} rejected on the review page.`] : []),
    ...names(suggested.byName, (count, name) => `${count} suggested by ${name}, not accepted.`),
    `${left} still need you${suggested.count ? ', the suggested ones first' : ''}.`].join(' ');
}
