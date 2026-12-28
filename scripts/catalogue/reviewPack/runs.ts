import { lstat, rmdir } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { isRecord } from '@/lib/guards';
import { reasonCodeOf } from '@/lib/run/contract';
import { batchInput, batchLock, batchRead, missing, refuseHeldOutPath } from '../batchJournal';
import { LIFESTYLE_SOURCE_HOLD } from '../lifestyleSource';
import type { MethodRunRow } from '../methodRun';
import { readReleaseDecisions, releaseReviewMarks, standingDecision, type DecidableRow } from '../releaseDecisions';
import { refuseWorkingRelease, releaseForm, releaseRoot } from '../releaseState';
import { readShownProducts, shownFiles } from '../showProduct/record';
import { lookCandidates, readSecondOutlines, releaseCandidates } from './candidates';

export interface ReviewFile { readonly path: string; readonly sha256: string }
/** One picture a reviewer may pick, and every file that is delivered when they do. All paths are relative to the photo's folder. */
export interface ReviewCandidate {
  readonly files: readonly ReviewFile[];
  readonly picture: ReviewFile;
}
export interface ReviewPhoto {
  /** The photo's name in the whole run. */
  readonly source: string;
  readonly sourceSha256: string | null;
  readonly original: string;
  /** The folder its files' paths are relative to. */
  readonly folder: string;
  /** `marked`: made and released, but the report asks for a look. It is neither packed nor used for a check. */
  readonly state: 'ready' | 'marked' | 'stuck';
  readonly candidates: readonly ReviewCandidate[];
  /** Good enough for a check that a careful reviewer must accept (`soundOutline`). */
  readonly sound: boolean;
  /** Held as showing a person or a room: never packed. The tools give both one hold, so the two cannot be told apart here. */
  readonly personOrRoom: boolean;
  /** Held only because the tool was not sure, with nothing found wrong. */
  readonly onlyUnsure: boolean;
  /** Why it is stuck, in the tool's own words, the deciding one first. */
  readonly why: readonly string[];
  /** Method's own hold reasons on a release row, when present. */
  readonly methodReasons?: readonly string[];
  readonly answeredOnPage?: 'accept' | 'reject';
}
export interface ReviewRun {
  readonly kind: 'release' | 'look';
  readonly root: string;
  readonly inputs: readonly string[];
  readonly photos: readonly ReviewPhoto[];
}

const MAX_REPORT_BYTES = 64 * 1024 ** 2;
const readJson = async (path: string): Promise<unknown> => JSON.parse((await batchRead(path, MAX_REPORT_BYTES)).toString('utf8'));
const NOT_FINISHED = 'This run is not finished. Run the same command again to finish it; nothing was changed.';

const showsPersonOrRoom = (reasons: readonly string[]) => reasons.some(reason => reason.startsWith(LIFESTYLE_SOURCE_HOLD) || /\bperson\b/u.test(reason));
/** The holds that say "not sure" and name no fault: the outline model's doubts, and a logo that could not be confirmed. */
const onlyUnsure = (reasons: readonly string[]) => reasons.length > 0
  && reasons.every(reason => reasonCodeOf(reason) === 'outline-uncertain' || /^(?:qualification:)?logo-uncertain\b/u.test(reason));

/**
 * Whether a Ready picture may stand for "a careful reviewer accepts this". Ready is not enough: about a third of the
 * Ready pictures of one random sample were not fit to publish. The comparison with the photo has to have found nothing;
 * in a run from before that comparison, the photo's ground was plain and the outline came from it, not from a model.
 */
export function soundOutline(row: Pick<MethodRunRow, 'status' | 'verdict' | 'execution'>): boolean {
  if (row.status !== 'written' || (row.verdict ?? 'pass') !== 'pass' || !isRecord(row.execution)) return false;
  const { photoComparison: compared, subject } = row.execution;
  if (isRecord(compared)) return [compared.stops, compared.seen].every(found => Array.isArray(found) && !found.length);
  return isRecord(subject) && subject.route === 'plain-background';
}

/** SHA-256 of every sound picture that the saved-Look stage of a release made. Prepare says nothing of its outlines, so none of its pictures is one. */
async function soundPictures(folder: string, rows: readonly DecidableRow[]): Promise<ReadonlySet<string>> {
  const stages = new Set(rows.flatMap(row => row.outputs.flatMap(({ path }) => /^(?:method|method-updates\/\d+)(?=\/)/u.exec(path)?.[0] ?? [])));
  const found = await Promise.all([...stages].map(async stage => {
    const receipt = await readJson(join(folder, stage, 'receipt.json')).catch(() => null);
    return isRecord(receipt) && Array.isArray(receipt.rows) ? (receipt.rows as MethodRunRow[]).filter(soundOutline).flatMap(row => row.outputs.map(({ sha256 }) => sha256)) : [];
  }));
  return new Set(found.flat());
}

interface ReleaseRow extends DecidableRow {
  readonly route: string | null;
  readonly reasons: readonly string[];
  readonly methodReasons?: readonly string[];
  readonly personCheck?: { readonly verdict: string };
}

async function releasePhotos(root: string): Promise<ReviewRun> {
  const whole = await releaseRoot(root);
  if (whole !== root) throw new Error(`This folder is one part of the recursive release in ${whole}. Use that folder as --out.`);
  await refuseWorkingRelease(root);
  const tree = await releaseForm(root) === 'recursive' ? await readJson(join(root, 'release-tree.json')) as { folders: { folder: string }[] } : null;
  const decisions = await readReleaseDecisions(root), inputs: string[] = [], photos: ReviewPhoto[] = [];
  for (const name of tree ? tree.folders.map(({ folder }) => folder === '.' ? '' : folder) : ['']) {
    const folder = refuseHeldOutPath(join(root, name));
    const report = await readJson(join(folder, 'report.json')), run = await readJson(join(folder, 'release-run.json'));
    if (!isRecord(report) || report.schema !== 'catalogue-release-v1' || !Array.isArray(report.rows) || !isRecord(run) || typeof run.input !== 'string') throw new Error('Not a catalogue release: ' + folder);
    if (report.complete !== true) throw new Error(NOT_FINISHED);
    const input = refuseHeldOutPath(run.input);
    inputs.push(input);
    const sound = await soundPictures(folder, report.rows as ReleaseRow[]);
    const shown = await readShownProducts(folder);
    let methodDigest: string | undefined;
    if (Object.keys(shown).length) {
      const parsedLook = parseStoredGeneralImageMethodDefinition(await readJson(join(folder, 'remove-logo.look.json')).catch(() => null));
      if (parsedLook) methodDigest = await digestGeneralImageMethodDefinition(parsedLook);
    }
    for (const item of report.rows as ReleaseRow[]) {
      const row = name ? { ...item, source: `${name}/${item.source}` } : item;
      const answered = standingDecision(row, decisions);
      photos.push({ source: row.source, sourceSha256: row.sourceSha256 ?? null, original: join(input, item.source), folder,
        state: row.status === 'held' ? 'stuck' : releaseReviewMarks(row).length ? 'marked' : 'ready',
        candidates: releaseCandidates(row, shownFiles(shown, item, methodDigest)), sound: row.outputs.some(({ sha256 }) => sound.has(sha256)), why: row.reasons,
        ...(Array.isArray(item.methodReasons) ? { methodReasons: item.methodReasons } : {}),
        personOrRoom: showsPersonOrRoom(row.reasons) || row.personCheck?.verdict === 'person', onlyUnsure: onlyUnsure(row.reasons),
        ...(answered && answered !== 'changed' ? { answeredOnPage: answered.decision } : {}) });
    }
  }
  return { kind: 'release', root, inputs, photos };
}

async function lookPhotos(root: string): Promise<ReviewRun> {
  const run = await readJson(join(root, 'run.json')), receipt = await readJson(join(root, 'receipt.json')).catch(error => { if (missing(error)) throw new Error(NOT_FINISHED); throw error; });
  if (!isRecord(run) || run.schema !== 'local-method-journal-v1' || typeof run.input !== 'string'
    || !isRecord(receipt) || receipt.schema !== 'local-method-files-v1' || receipt.methodDigest !== run.methodDigest || !Array.isArray(receipt.rows)) throw new Error('Not a finished saved-Look run: ' + root);
  // A receipt from before a stopped second run is older than the photos beside it.
  const record = await readJson(join(root, 'run-v1', 'run.json')).catch(error => { if (missing(error)) return null; throw error; });
  if (isRecord(record) && record.state !== 'finished') throw new Error(NOT_FINISHED);
  const input = refuseHeldOutPath(run.input), second = await readSecondOutlines(root), shown = await readShownProducts(root);
  return { kind: 'look', root, inputs: [input], photos: (receipt.rows as MethodRunRow[]).map((row): ReviewPhoto => {
    const reasons = [...(row.holdReason ? [row.holdReason] : []), ...row.failures];
    return { source: row.source.split(sep).join('/'), sourceSha256: row.sourceSha256, original: join(input, row.source), folder: root,
      state: row.status !== 'written' ? 'stuck' : row.verdict === 'look' ? 'marked' : 'ready',
      candidates: lookCandidates(row, second, shownFiles(shown, row, receipt.methodDigest)), sound: soundOutline(row), why: reasons, personOrRoom: showsPersonOrRoom(reasons), onlyUnsure: onlyUnsure(reasons) };
  }) };
}

const has = (path: string) => lstat(path).then(() => true, error => { if (missing(error)) return false; throw error; });

/** A finished release or saved-Look run, whichever the folder holds. */
export async function openReviewRun(out: string): Promise<ReviewRun> {
  const root = await batchInput(refuseHeldOutPath(out)).catch(error => { if (missing(error)) throw new Error('There is no such folder: ' + out); throw error; });
  if (await releaseForm(root) || await has(join(root, 'report.json'))) return releasePhotos(root);
  if (await has(join(root, 'run.json'))) return lookPhotos(root);
  throw new Error(`${out} holds neither a finished catalogue:release nor a finished method run.`);
}

/** Works under the run's own lock, so no batch changes the photos meanwhile. */
export async function lockedRun<T>(out: string, work: (run: ReviewRun) => Promise<T>): Promise<T> {
  const { root, kind } = await openReviewRun(out), unlock = await batchLock(root);
  try { return await work(await openReviewRun(root)); }
  finally {
    await unlock();
    // As `method run` leaves its folder; a release keeps these.
    if (kind === 'look') for (const name of ['.batch-locks', '.batch-pending']) await rmdir(join(root, name)).catch(() => undefined);
  }
}
