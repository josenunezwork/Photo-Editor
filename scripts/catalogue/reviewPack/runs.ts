import { lstat, rmdir } from 'node:fs/promises';
import { join, sep } from 'node:path';
import type { LogoPlace } from '@/lib/automation/generalImage/methodLocalLogoSigns';
import { isLogoPlace } from '@/lib/automation/generalImage/logoPlaceWords';
import { isRecord } from '@/lib/guards';
import { reasonCodeOf } from '@/lib/run/contract';
import { batchInput, batchLock, batchRead, missing, refuseHeldOutPath } from '../batchJournal';
import { GROUND_NOT_PLAIN_HOLD, LIFESTYLE_SOURCE_HOLD } from '../lifestyleSource';
import type { MethodRunRow } from '../methodRun';
import { readReleaseDecisions, releaseReviewMarks, standingDecision, type DecidableRow } from '../releaseDecisions';
import { refuseWorkingRelease, releaseForm, releaseRoot } from '../releaseState';
import { readReleaseShown, readShownProducts, shownFiles } from '../showProduct/record';
import { lookCandidates, readSecondOutlines, releaseCandidates } from './candidates';

export interface ReviewFile { readonly path: string; readonly sha256: string }
export interface ReviewCandidate {
  readonly files: readonly ReviewFile[];
  readonly picture: ReviewFile;
}
export interface ReviewPhoto {
  readonly source: string;
  readonly sourceSha256: string | null;
  readonly original: string;
  readonly folder: string;
  readonly state: 'ready' | 'marked' | 'stuck';
  readonly candidates: readonly ReviewCandidate[];
  readonly sound: boolean;
  /** Held as showing a person or a room: never packed. The tools give both one hold, so the two cannot be told apart here. */
  readonly personOrRoom: boolean;
  /** Held only because the tool was not sure, with nothing found wrong. */
  readonly onlyUnsure: boolean;
  readonly why: readonly string[];
  readonly methodReasons?: readonly string[];
  readonly logoPlace?: LogoPlace;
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

const showsPersonOrRoom = (reasons: readonly string[]) => reasons.some(reason => reason.startsWith(LIFESTYLE_SOURCE_HOLD) || reason.startsWith(GROUND_NOT_PLAIN_HOLD) || /\bperson\b/u.test(reason));
const onlyUnsure = (reasons: readonly string[]) => reasons.length > 0
  && reasons.every(reason => reasonCodeOf(reason) === 'outline-uncertain' || /^(?:qualification:)?logo-uncertain\b/u.test(reason));

export function soundOutline(row: Pick<MethodRunRow, 'status' | 'verdict' | 'execution'>): boolean {
  if (row.status !== 'written' || (row.verdict ?? 'pass') !== 'pass' || !isRecord(row.execution)) return false;
  const { photoComparison: compared, subject } = row.execution;
  if (isRecord(compared)) return [compared.stops, compared.seen].every(found => Array.isArray(found) && !found.length);
  return isRecord(subject) && subject.route === 'plain-background';
}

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
  readonly logoPlace?: LogoPlace;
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
    const shown = await readReleaseShown(folder);
    for (const item of report.rows as ReleaseRow[]) {
      const shownOut = item.status === 'held' ? shownFiles(shown.photos, { source: item.source, sourceSha256: item.sourceSha256 ?? null }, shown.methodDigest) : undefined;
      const row = name ? { ...item, source: `${name}/${item.source}` } : item;
      const answered = standingDecision(shownOut ? { ...row, shownOutputs: shownOut } : row, decisions);
      photos.push({ source: row.source, sourceSha256: row.sourceSha256 ?? null, original: join(input, item.source), folder,
        state: row.status === 'held' ? 'stuck' : releaseReviewMarks(row).length ? 'marked' : 'ready',
        candidates: releaseCandidates(row, shownOut), sound: row.outputs.some(({ sha256 }) => sound.has(sha256)), why: row.reasons,
        ...(Array.isArray(item.methodReasons) ? { methodReasons: item.methodReasons } : {}),
        ...(isLogoPlace(item.logoPlace) ? { logoPlace: item.logoPlace } : {}),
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

export async function openReviewRun(out: string): Promise<ReviewRun> {
  const root = await batchInput(refuseHeldOutPath(out)).catch(error => { if (missing(error)) throw new Error('There is no such folder: ' + out); throw error; });
  if (await releaseForm(root) || await has(join(root, 'report.json'))) return releasePhotos(root);
  if (await has(join(root, 'run.json'))) return lookPhotos(root);
  throw new Error(`${out} holds neither a finished catalogue:release nor a finished method run.`);
}

export async function lockedRun<T>(out: string, work: (run: ReviewRun) => Promise<T>): Promise<T> {
  const { root, kind } = await openReviewRun(out), unlock = await batchLock(root);
  try { return await work(await openReviewRun(root)); }
  finally {
    await unlock();
    if (kind === 'look') for (const name of ['.batch-locks', '.batch-pending']) await rmdir(join(root, name)).catch(() => undefined);
  }
}
