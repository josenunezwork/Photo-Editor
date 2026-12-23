import { lstat, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isRecord } from '@/lib/guards';
import { batchInput, batchJson, batchLock, batchRead, missing, refuseHeldOutPath } from './batchJournal';
import { canonical, hash } from './identity';
import { inside, message } from './storage';

/**
 * A person's accept and reject answers, kept in the release folder they are about. The same format is what the review
 * sheet saves, so an answers file from another folder can be read in too: only answers about identical pictures count.
 */
export const RELEASE_DECISIONS = 'review-decisions.json';
export const RELEASE_DECISIONS_SCHEMA = 'catalogue-release-decisions-v1';
const MAX_DECISIONS_BYTES = 64 * 1024 ** 2;
const SHA256_HEX = /^[a-f0-9]{64}$/u;

export interface ReleaseDecision {
  readonly source: string;
  readonly decision: 'accept' | 'reject';
  readonly sourceSha256: string | null;
  /** SHA-256 of every picture shown for the photo, in order. The answer is about these bytes and no others. */
  readonly pictures: readonly string[];
  readonly decidedAt: string;
  /** Monotonic order in which this machine recorded the answer; absent in browser downloads and older files. */
  readonly recordedOrder?: number;
}

interface ReleaseFile { readonly path: string; readonly sha256: string }
/** The parts of a release report row that decide what a person is shown and what a package may take. */
export interface DecidableRow {
  readonly source: string;
  readonly status: 'released' | 'held';
  readonly sourceSha256?: string | null;
  readonly outputs: readonly ReleaseFile[];
  readonly draft?: { readonly stage: 'prepare' | 'method' | 'outline'; readonly outputs: readonly ReleaseFile[] };
  readonly advisory?: string;
  readonly smaller?: { readonly note: string; readonly review?: boolean };
  readonly overEnlarged?: { readonly note: string };
}

const IMAGE_OUTPUT = /\.(png|jpe?g|webp)$/iu;

/** Resolves a path recorded by a release report, refusing escapes or symlinks outside the release root. */
export async function containedReleasePath(root: string, base: string, target: string): Promise<string> {
  refuseHeldOutPath(target);
  if (!target || target.includes('\0') || target.includes('\\')) {
    throw new Error(`Release path escapes the release folder: ${target}`);
  }
  const absolute = resolve(base, target);
  if (!inside(root, absolute)) throw new Error(`Release path escapes the release folder: ${target}`);
  const real = await realpath(absolute).catch(error => {
    if (missing(error)) return absolute;
    throw error;
  });
  if (!inside(root, real)) throw new Error(`Release path escapes the release folder: ${target}`);
  refuseHeldOutPath(real);
  // Return the lexical path so batchRead's O_NOFOLLOW still refuses a symlinked file inside the release root.
  return refuseHeldOutPath(absolute);
}

/** The pictures a person judges for a photo: what was released, or the finished draft of a held photo. */
export function rowPictures(row: Pick<DecidableRow, 'status' | 'outputs' | 'draft'>): readonly ReleaseFile[] {
  return (row.status === 'released' ? row.outputs : row.draft?.outputs ?? []).filter(output => IMAGE_OUTPUT.test(output.path));
}

/** Why a released picture still needs a person's look. The review sheet and the package must agree on this. */
export function releaseReviewMarks(row: Pick<DecidableRow, 'advisory' | 'smaller' | 'overEnlarged'>): string[] {
  return [...(row.advisory ? [row.advisory] : []), ...(row.smaller?.review ? [row.smaller.note] : []),
    ...(row.overEnlarged ? [row.overEnlarged.note] : [])];
}

const samePictures = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((sha, index) => sha === b[index]);

/** Content digest of an answers file's decisions, ignoring formatting and machine-local recording order. */
export function decisionsDigest(decisions: readonly ReleaseDecision[]): string {
  return hash(canonical(decisions.map(({ source, decision, sourceSha256, pictures, decidedAt }) => ({
    source, decision, sourceSha256, pictures, decidedAt,
  }))));
}

/**
 * The answer that stands for the row's present pictures. `changed`: the person answered about other pictures of this
 * photo, so they must be asked again. Recording order wins (never the clock from the file).
 */
export function standingDecision(row: DecidableRow, decisions: readonly ReleaseDecision[]): ReleaseDecision | 'changed' | null {
  const pictures = rowPictures(row).map(picture => picture.sha256);
  let seen = false;
  let standing: ReleaseDecision | null = null;
  let standingRank = -1;
  for (let index = 0; index < decisions.length; index++) {
    const item = decisions[index]!;
    if (item.source !== row.source) continue;
    seen = true;
    if (!pictures.length || item.sourceSha256 !== (row.sourceSha256 ?? null) || !samePictures(item.pictures, pictures)) continue;
    const rank = item.recordedOrder ?? index + 1;
    if (!standing || rank >= standingRank) {
      standing = item;
      standingRank = rank;
    }
  }
  return standing ?? (seen ? 'changed' : null);
}

interface ReleaseDecisionsFile {
  readonly decisions: ReleaseDecision[];
  readonly recordedFiles: string[];
}

function parseReleaseDecisionsFile(bytes: Uint8Array, label: string): ReleaseDecisionsFile {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { value = null; }
  if (!isRecord(value) || value.schema !== RELEASE_DECISIONS_SCHEMA || !Array.isArray(value.decisions)) {
    throw new Error(`${label} is not a readable answers file from the review sheet. It was not changed.`);
  }
  if (value.recordedFiles !== undefined && (!Array.isArray(value.recordedFiles)
    || !value.recordedFiles.every((sha): sha is string => typeof sha === 'string' && SHA256_HEX.test(sha)))) {
    throw new Error(`${label} is not a readable answers file from the review sheet. It was not changed.`);
  }
  const decisions = value.decisions.map((item: unknown, index): ReleaseDecision => {
    if (!isRecord(item) || typeof item.source !== 'string' || !item.source
      || (item.decision !== 'accept' && item.decision !== 'reject')
      || !(item.sourceSha256 === null || typeof item.sourceSha256 === 'string' && SHA256_HEX.test(item.sourceSha256))
      || !Array.isArray(item.pictures) || !item.pictures.length
      || !item.pictures.every((sha): sha is string => typeof sha === 'string' && SHA256_HEX.test(sha))
      || typeof item.decidedAt !== 'string' || !Number.isFinite(Date.parse(item.decidedAt))
      || item.recordedOrder !== undefined && (typeof item.recordedOrder !== 'number' || !Number.isSafeInteger(item.recordedOrder) || item.recordedOrder < 1)) {
      throw new Error(`${label} has an unreadable answer (number ${index + 1}). It was not changed.`);
    }
    return {
      source: item.source, decision: item.decision, sourceSha256: item.sourceSha256,
      pictures: item.pictures, decidedAt: item.decidedAt,
      ...(item.recordedOrder !== undefined ? { recordedOrder: item.recordedOrder } : {}),
    };
  });
  return { decisions, recordedFiles: value.recordedFiles ? [...value.recordedFiles] : [] };
}

export function parseReleaseDecisions(bytes: Uint8Array, label: string): ReleaseDecision[] {
  return parseReleaseDecisionsFile(bytes, label).decisions;
}

async function readReleaseDecisionsFile(folder: string): Promise<ReleaseDecisionsFile> {
  const path = join(folder, RELEASE_DECISIONS);
  const bytes = await batchRead(path, MAX_DECISIONS_BYTES).catch(error => { if (missing(error)) return null; throw error; });
  return bytes ? parseReleaseDecisionsFile(bytes, path) : { decisions: [], recordedFiles: [] };
}

/** The answers saved in one release folder. A damaged file is an error, never "no answers". */
export async function readReleaseDecisions(folder: string): Promise<ReleaseDecision[]> {
  return (await readReleaseDecisionsFile(folder)).decisions;
}

export interface DecisionOutcome {
  readonly recorded: readonly string[];
  readonly refused: readonly { readonly source: string; readonly why: string }[];
}

export interface RecordDecisionsOptions {
  /** Content digest of an answers file; a replay of a file already recorded changes nothing. */
  readonly fileDigest?: string;
}

/** Keeps only the last decision in a file for each `(source, sourceSha256, pictures)` key, by recorded order. */
function latestPerPicture(answers: readonly ReleaseDecision[]): ReleaseDecision[] {
  const winners = new Map<string, { answer: ReleaseDecision; rank: number }>();
  for (let index = 0; index < answers.length; index++) {
    const answer = answers[index]!;
    const key = canonical([answer.source, answer.sourceSha256, answer.pictures]);
    const rank = answer.recordedOrder ?? index + 1;
    const prev = winners.get(key);
    if (!prev || rank >= prev.rank) winners.set(key, { answer, rank });
  }
  return [...winners.values()].map(entry => entry.answer);
}

/**
 * Saves answers beside the release they are about. Each is kept only while the picture on disk is byte for byte the one
 * it names; the others are returned as refused and the rest are still saved. Earlier answers are never removed: the
 * whole file is replaced in one step, under the lock a running release holds, so neither a crash nor a second writer
 * can lose one. What was recorded last on this machine wins; replaying a file already recorded changes nothing.
 */
export async function recordReleaseDecisions(
  folder: string,
  answers: readonly ReleaseDecision[],
  _now = new Date(),
  options: RecordDecisionsOptions = {},
): Promise<DecisionOutcome> {
  const requested = refuseHeldOutPath(resolve(folder));
  const info = await lstat(requested).catch(error => {
    if (missing(error)) throw new Error(`Release directory not found: ${requested}`);
    throw error;
  });
  if (!info.isDirectory()) throw new Error('Not a catalogue release directory: ' + requested);
  const root = await batchInput(requested);
  const unlock = await batchLock(root);
  try {
    const report = JSON.parse((await batchRead(join(root, 'report.json'), MAX_DECISIONS_BYTES)).toString('utf8')) as
      { schema?: unknown; complete?: unknown; rows?: DecidableRow[] };
    if (report.schema !== 'catalogue-release-v1' || !Array.isArray(report.rows)) throw new Error('Not a catalogue release report: ' + join(root, 'report.json'));
    if (report.complete !== true) throw new Error('This release is not finished. Finish it, look at its new review sheet, then answer. Nothing was saved.');
    const rows = new Map(report.rows.map(row => [row.source, row]));
    const saved = await readReleaseDecisionsFile(root);
    const replayedFile = options.fileDigest !== undefined && saved.recordedFiles.includes(options.fileDigest);
    const effective = options.fileDigest !== undefined ? latestPerPicture(answers) : answers;
    let nextOrder = saved.decisions.reduce((max, item, index) => Math.max(max, item.recordedOrder ?? index + 1), 0);
    const recorded: string[] = [], refused: { source: string; why: string }[] = [], added: ReleaseDecision[] = [];
    let matched = 0;
    for (const answer of effective) {
      const row = rows.get(answer.source);
      const pictures = row ? rowPictures(row) : [];
      const refuse = (why: string) => { refused.push({ source: answer.source, why }); };
      if (!row) { refuse('no such photo in this release'); continue; }
      if (!pictures.length) { refuse('there is no finished picture to answer about'); continue; }
      if (answer.sourceSha256 !== (row.sourceSha256 ?? null) || !samePictures(answer.pictures, pictures.map(picture => picture.sha256))) {
        refuse('the picture has changed since you saw it; look at it again'); continue;
      }
      let problem: string | null = null;
      for (const picture of pictures) {
        let path: string;
        try { path = await containedReleasePath(root, root, picture.path); }
        catch (error) {
          const text = message(error);
          if (/held-out/u.test(text)) throw error;
          problem = text;
          break;
        }
        const ok = await batchRead(path).then(bytes => hash(bytes) === picture.sha256, () => false);
        if (!ok) { problem = 'the picture file is missing or was changed after the release made it'; break; }
      }
      if (problem) { refuse(problem); continue; }
      const current = standingDecision(row, [...saved.decisions, ...added]);
      const standing = current === 'changed' ? null : current;
      const { source, decision, sourceSha256, pictures: answerPictures, decidedAt } = answer;
      const exactMatch = (item: ReleaseDecision) => item.source === source && item.decision === decision
        && item.sourceSha256 === sourceSha256 && item.decidedAt === decidedAt && samePictures(item.pictures, answerPictures);
      const alreadyRecorded = replayedFile || (options.fileDigest !== undefined && saved.decisions.some(exactMatch));
      if (alreadyRecorded) {
        if (standing && standing.decision !== decision) {
          refuse('this older answer was already recorded and would change a newer answer; not applied');
        }
        continue;
      }
      matched++;
      if (standing && standing.decision === decision && saved.decisions.some(exactMatch)) {
        recorded.push(source);
        continue;
      }
      added.push({ source, decision, sourceSha256, pictures: answerPictures, decidedAt, recordedOrder: ++nextOrder });
      recorded.push(source);
    }
    const addFileDigest = options.fileDigest !== undefined && matched > 0 && !replayedFile;
    if (added.length || addFileDigest) {
      const recordedFiles = addFileDigest ? [...saved.recordedFiles, options.fileDigest!] : saved.recordedFiles;
      await batchJson(root, RELEASE_DECISIONS, {
        schema: RELEASE_DECISIONS_SCHEMA,
        decisions: [...saved.decisions, ...added],
        ...(recordedFiles.length ? { recordedFiles } : {}),
      });
    }
    return { recorded, refused };
  } finally { await unlock(); }
}
