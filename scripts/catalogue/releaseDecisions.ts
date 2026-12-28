import { lstat, readdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isRecord } from '@/lib/guards';
import { batchInput, batchJson, batchLock, batchRead, missing, refuseHeldOutPath } from './batchJournal';
import { canonical, hash } from './identity';
import { refuseWorkingRelease, RELEASE_STAGES } from './releaseState';
import { readReleaseShown, shownFiles } from './showProduct/record';
import { inside, message } from './storage';

/**
 * A person's accept and reject answers: one record at the root of the release, flat or recursive. The same format is what
 * the review sheet saves, so an answers file from another release can be read in too: only answers about identical pictures count.
 */
export const RELEASE_DECISIONS = 'review-decisions.json';
export const RELEASE_DECISIONS_SCHEMA = 'catalogue-release-decisions-v1';
/** `savedBy` in a file the review page saved. Only such a file can say which answers it was given over. */
export const REVIEW_PAGE = 'review-page';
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
  /** Two answers whose order nobody recorded disagreed, so this reject counts until the person looks again. */
  readonly disputed?: true;
  /** In a review-page download only: the `answerId` of every answer this one was given over, '' for none. Never saved. */
  readonly over?: readonly string[];
}

interface ReleaseFile { readonly path: string; readonly sha256: string }
/** The parts of a release report row that decide what a person is shown and what a package may take. */
export interface DecidableRow {
  readonly source: string;
  readonly status: 'released' | 'held';
  readonly sourceSha256?: string | null;
  readonly outputs: readonly ReleaseFile[];
  readonly draft?: { readonly stage: 'prepare' | 'method' | 'outline' | 'second-outline' | 'first-outline'; readonly outputs: readonly ReleaseFile[] };
  /** Files from `method show` kept in `shown-products.json` for this row; populated in memory by readers. */
  readonly shownOutputs?: readonly ReleaseFile[];
  readonly advisory?: string;
  readonly smaller?: { readonly note: string; readonly review?: boolean };
  readonly overEnlarged?: { readonly note: string };
  readonly paidOutline?: boolean;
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

/** The outputs that stand for a row: released outputs, or for a held row its kept `method show` files or draft. */
export function rowOutputs(row: Pick<DecidableRow, 'status' | 'outputs' | 'draft' | 'shownOutputs'>): readonly ReleaseFile[] {
  return row.status === 'released' ? row.outputs : row.shownOutputs?.length ? row.shownOutputs : row.draft?.outputs ?? [];
}

/** The pictures a person judges for a photo: what was released, or the finished picture/draft of a held photo. */
export function rowPictures(row: Pick<DecidableRow, 'status' | 'outputs' | 'draft' | 'shownOutputs'>): readonly ReleaseFile[] {
  return rowOutputs(row).filter(output => IMAGE_OUTPUT.test(output.path));
}

/** What a person is told about a `disputed` answer. */
export const DISPUTED = 'two of your earlier answers about this picture disagree, and nothing says which came last; it stays out until you look and answer again';

/** What a person must look for in a picture cut out with a model's outline: Method checks the outline, not that it holds the whole product. */
export const MODEL_OUTLINE_NOTE = 'an online model drew the outline: check that the whole product is there';

/** Older reports count such a picture as released and say nothing else about it. A new one is the draft of a held photo. */
export const oldModelOutline = (row: Pick<DecidableRow, 'status' | 'paidOutline'>): string[] =>
  row.status === 'released' && row.paidOutline ? [MODEL_OUTLINE_NOTE] : [];

/** Why a released picture still needs a person's look. The review sheet and the package must agree on this. */
export function releaseReviewMarks(row: Pick<DecidableRow, 'status' | 'advisory' | 'smaller' | 'overEnlarged' | 'paidOutline'>): string[] {
  return [...oldModelOutline(row), ...(row.advisory ? [row.advisory] : []), ...(row.smaller?.review ? [row.smaller.note] : []),
    ...(row.overEnlarged ? [row.overEnlarged.note] : [])];
}

const samePictures = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((sha, index) => sha === b[index]);

/**
 * What an answer is about: the original's bytes and the pictures shown, never the name, which may move to another photo.
 * Only an answer that recorded no original is told apart by name.
 */
const subject = (about: { source: string; sourceSha256?: string | null }, pictures: readonly string[]) =>
  canonical([about.sourceSha256 ? { sha256: about.sourceSha256 } : { source: about.source }, pictures]);

const isAbout = (item: ReleaseDecision, row: DecidableRow, pictures: readonly string[]) => pictures.length > 0 && samePictures(item.pictures, pictures)
  && (item.sourceSha256 ? item.sourceSha256 === row.sourceSha256 : item.source === row.source);

/** One answer: what it is about, the decision, and when the person gave it. */
const sameAnswer = (a: ReleaseDecision, b: ReleaseDecision) => a.decision === b.decision && a.decidedAt === b.decidedAt
  && subject(a, a.pictures) === subject(b, b.pictures);

/** How `over` names an answer about the same pictures. The review page's script builds the same text. */
const answerId = (answer: ReleaseDecision) => answer.decision + ' ' + answer.decidedAt;

/**
 * The answer that stands for the row's present original and pictures, whatever the photo was called when it was given.
 * `changed`: there is none, but the person answered about other pictures of this original, or about a photo that had this
 * name, so they must be asked again. Recording order wins (never the clock from the file).
 */
export function standingDecision(row: DecidableRow, decisions: readonly ReleaseDecision[]): ReleaseDecision | 'changed' | null {
  const pictures = rowPictures(row).map(picture => picture.sha256);
  let seen = false;
  let standing: ReleaseDecision | null = null;
  let standingRank = -1;
  for (let index = 0; index < decisions.length; index++) {
    const item = decisions[index]!;
    seen ||= item.source === row.source || !!item.sourceSha256 && item.sourceSha256 === row.sourceSha256;
    if (!isAbout(item, row, pictures)) continue;
    const rank = item.recordedOrder ?? index + 1;
    if (!standing || rank > standingRank || rank === standingRank && item.decision === 'reject') {
      standing = item;
      standingRank = rank;
    }
  }
  return standing ?? (seen ? 'changed' : null);
}

export function parseReleaseDecisions(bytes: Uint8Array, label: string): ReleaseDecision[] {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { value = null; }
  if (!isRecord(value) || value.schema !== RELEASE_DECISIONS_SCHEMA || !Array.isArray(value.decisions)) {
    throw new Error(`${label} is not a readable answers file from the review sheet. It was not changed.`);
  }
  const fromPage = value.savedBy === REVIEW_PAGE;
  return value.decisions.map((item: unknown, index): ReleaseDecision => {
    if (!isRecord(item) || typeof item.source !== 'string' || !item.source
      || (item.decision !== 'accept' && item.decision !== 'reject')
      || !(item.sourceSha256 === null || typeof item.sourceSha256 === 'string' && SHA256_HEX.test(item.sourceSha256))
      || !Array.isArray(item.pictures) || !item.pictures.length
      || !item.pictures.every((sha): sha is string => typeof sha === 'string' && SHA256_HEX.test(sha))
      || typeof item.decidedAt !== 'string' || !Number.isFinite(Date.parse(item.decidedAt))
      || item.recordedOrder !== undefined && (typeof item.recordedOrder !== 'number' || !Number.isSafeInteger(item.recordedOrder) || item.recordedOrder < 1)
      || item.over !== undefined && (!Array.isArray(item.over) || !item.over.every((id): id is string => typeof id === 'string'))) {
      throw new Error(`${label} has an unreadable answer (number ${index + 1}). It was not changed.`);
    }
    return {
      source: item.source, decision: item.decision, sourceSha256: item.sourceSha256,
      pictures: item.pictures, decidedAt: item.decidedAt,
      ...(item.recordedOrder !== undefined ? { recordedOrder: item.recordedOrder } : {}),
      ...(!fromPage && item.disputed === true ? { disputed: true as const } : {}),
      ...(fromPage && item.over !== undefined ? { over: item.over } : {}),
    };
  });
}

/** A release's one answers record. Photos are named by their path in the release. */
interface AnswersRecord {
  readonly decisions: readonly ReleaseDecision[];
  /** The answers files of single folders, from before there was one record, that are already in it. */
  readonly readIn: readonly string[];
}

/** The answers files recursive releases once kept in each folder, also in folders whose photos have left the release. */
async function folderAnswers(root: string): Promise<{ id: string; decisions: ReleaseDecision[] }[]> {
  const found: { id: string; decisions: ReleaseDecision[] }[] = [];
  const visit = async (folder: string) => {
    const at = refuseHeldOutPath(join(root, folder));
    const entries = await readdir(at, { withFileTypes: true });
    if (folder && entries.some(entry => entry.name === RELEASE_DECISIONS)) {
      const path = join(at, RELEASE_DECISIONS), bytes = await batchRead(path, MAX_DECISIONS_BYTES);
      found.push({ id: hash(folder + '\0' + hash(bytes)), decisions: parseReleaseDecisions(bytes, path).map(item => rowIn(folder, item)) });
    }
    const stages = entries.some(entry => entry.name === 'release-run.json');
    for (const { name } of entries.filter(entry => entry.isDirectory()).sort((a, b) => a.name < b.name ? -1 : 1)) {
      if (!name.startsWith('.') && !(stages && RELEASE_STAGES.has(name))) await visit(folder ? folder + '/' + name : name);
    }
  };
  await visit('');
  return found;
}

/**
 * Reads the record, with any folder's old answers file taken in after it. Such files share no order, so when the last
 * answers of two of them about the same picture differ, the reject counts and is marked `disputed`. Writes nothing.
 */
async function readAnswers(root: string): Promise<AnswersRecord> {
  const path = join(root, RELEASE_DECISIONS);
  const bytes = await batchRead(path, MAX_DECISIONS_BYTES).catch(error => { if (missing(error)) return null; throw error; });
  const own = bytes ? parseReleaseDecisions(bytes, path) : [];
  const saved: unknown = bytes ? (JSON.parse(bytes.toString('utf8')) as { readIn?: unknown }).readIn : undefined;
  const readIn = Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
  const fresh = (await folderAnswers(root)).filter(({ id }) => !readIn.includes(id));
  if (!fresh.length) return { decisions: own, readIn };
  const decisions: ReleaseDecision[] = [], last = new Map<string, ReleaseDecision[]>();
  for (const list of [own, ...fresh.map(file => file.decisions)]) {
    const ordered = list.map((item, index) => ({ item, rank: item.recordedOrder ?? index + 1 }))
      .sort((a, b) => a.rank - b.rank || Number(a.item.decision === 'reject') - Number(b.item.decision === 'reject'));
    const mine = new Map<string, ReleaseDecision>();
    for (const { item } of ordered) {
      decisions.push({ ...item, recordedOrder: decisions.length + 1 });
      mine.set(subject(item, item.pictures), item);
    }
    for (const [key, item] of mine) last.set(key, [...(last.get(key) ?? []), item]);
  }
  for (const answers of last.values()) {
    const reject = answers.find(item => item.decision === 'reject');
    if (reject && answers.some(item => item.decision === 'accept')) decisions.push({ ...reject, disputed: true, recordedOrder: decisions.length + 1 });
  }
  return { decisions, readIn: [...readIn, ...fresh.map(({ id }) => id)] };
}

/** Every answer of a release, given its root (`releaseRoot`). A damaged file is an error, never "no answers". */
export async function readReleaseDecisions(root: string): Promise<readonly ReleaseDecision[]> {
  return (await readAnswers(root)).decisions;
}

/** A row or answer under the name its photo has in the whole release. */
export const rowIn = <T extends { readonly source: string }>(folder: string, row: T): T => folder ? { ...row, source: folder + '/' + row.source } : row;

export interface DecisionOutcome {
  readonly recorded: readonly string[];
  readonly refused: readonly { readonly source: string; readonly why: string }[];
}

/**
 * One answer for each picture in a list. Of an accept and a reject the higher recording order counts, and any order counts
 * over none: a saved file only gains answers with an order after its older ones without. When the orders do not say, the
 * reject counts (`unclear`), so a picture somebody rejected is never packaged on a guess.
 */
function onePerPicture(answers: readonly ReleaseDecision[], about: (answer: ReleaseDecision) => string): { answer: ReleaseDecision; unclear: boolean }[] {
  const groups = new Map<string, ReleaseDecision[]>();
  for (const answer of answers) {
    const key = about(answer);
    groups.set(key, [...(groups.get(key) ?? []), answer]);
  }
  return [...groups.values()].map(group => {
    const last = Math.max(...group.map(item => item.recordedOrder ?? 0));
    const newest = last ? group.filter(item => item.recordedOrder === last) : group;
    const rejected = newest.filter(item => item.decision === 'reject').at(-1);
    return { answer: rejected ?? newest.at(-1)!, unclear: !!rejected && newest.some(item => item.decision === 'accept') };
  });
}

/**
 * Saves answers at the root of the release they are about. Each is kept only while the picture on disk is byte for byte the one
 * it names; the others are returned as refused, are not remembered, and can be tried again. Earlier answers are never
 * removed: the whole file is replaced in one step, under the lock a running release holds, so neither a crash nor a
 * second writer can lose one.
 *
 * `named` answers, about photos the person names in a command, replace an earlier one. An answer from a `file` fills a
 * photo without one, and replaces only an answer listed in its `over`: without that, nothing shows the person had seen
 * the present answer, and a rejected photo could be packaged. An answer already saved here is never applied again.
 * `decidedAt` identifies an answer and never orders two: it is a file's clock.
 */
export async function recordReleaseDecisions(
  release: string,
  answers: readonly ReleaseDecision[],
  origin: 'named' | 'file' = 'named',
): Promise<DecisionOutcome> {
  const requested = refuseHeldOutPath(resolve(release));
  const info = await lstat(requested).catch(error => {
    if (missing(error)) throw new Error(`Release directory not found: ${requested}`);
    throw error;
  });
  if (!info.isDirectory()) throw new Error('Not a catalogue release directory: ' + requested);
  const root = await batchInput(requested);
  const unlock = await batchLock(root);
  try {
    await refuseWorkingRelease(root);
    const tree = await batchRead(join(root, 'release-tree.json'), MAX_DECISIONS_BYTES).catch(error => { if (missing(error)) return null; throw error; });
    const folders = tree ? (JSON.parse(tree.toString('utf8')) as { folders: { folder: string }[] }).folders.map(({ folder }) => folder === '.' ? '' : folder) : [''];
    const rows = new Map<string, DecidableRow>(), bases = new Map<string, string>();
    for (const folder of folders) {
      const base = await containedReleasePath(root, root, folder || '.'), path = join(base, 'report.json');
      const report = JSON.parse((await batchRead(path, MAX_DECISIONS_BYTES)).toString('utf8')) as { schema?: unknown; complete?: unknown; rows?: DecidableRow[] };
      if (report.schema !== 'catalogue-release-v1' || !Array.isArray(report.rows)) throw new Error('Not a catalogue release report: ' + path);
      if (report.complete !== true) throw new Error('This release is not finished. Finish it, look at its new review sheet, then answer. Nothing was saved.');
      const shownInFolder = await readReleaseShown(base);
      for (const item of report.rows) {
        const shownOut = item.status === 'held' ? shownFiles(shownInFolder.photos, { source: item.source, sourceSha256: item.sourceSha256 ?? null }, shownInFolder.methodDigest) : undefined;
        const row = rowIn(folder, shownOut ? { ...item, shownOutputs: shownOut } : item);
        rows.set(row.source, row); bases.set(row.source, base);
      }
    }
    // The photo may have another name since the person saw it; of two identical photos, the one they named.
    const shown = (answer: ReleaseDecision) => [...rows.has(answer.source) ? [rows.get(answer.source)!] : [], ...rows.values()]
      .find(row => isAbout(answer, row, rowPictures(row).map(picture => picture.sha256)));
    const { decisions: saved, readIn } = await readAnswers(root);
    let nextOrder = saved.reduce((max, item, index) => Math.max(max, item.recordedOrder ?? index + 1), 0);
    const recorded: string[] = [], refused: { source: string; why: string }[] = [], added: ReleaseDecision[] = [];
    for (const { answer, unclear } of onePerPicture(answers, item => subject(shown(item) ?? item, item.pictures))) {
      const row = shown(answer) ?? rows.get(answer.source);
      const pictures = row ? rowPictures(row) : [];
      const refuse = (why: string) => { refused.push({ source: answer.source, why }); };
      if (!row) { refuse('no such photo in this release'); continue; }
      if (!pictures.length) { refuse('there is no finished picture to answer about'); continue; }
      if (!isAbout(answer, row, pictures.map(picture => picture.sha256))) {
        refuse('the picture has changed since you saw it; look at it again'); continue;
      }
      let problem: string | null = null;
      for (const picture of pictures) {
        let path: string;
        try { path = await containedReleasePath(root, bases.get(row.source)!, picture.path); }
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
      if (unclear) refuse('the file has both an accept and a reject for it and does not say which is newer; the accept was not used');
      const current = standingDecision(row, saved);
      const standing = current === 'changed' ? null : current;
      const known = saved.some(item => sameAnswer(item, answer));
      if (standing && (known || origin === 'file' && !answer.over?.includes(answerId(standing)))) {
        if (standing.decision !== answer.decision) {
          refuse(`${known ? `this ${answer.decision} was already recorded, and you changed it since` : `your ${standing.decision} is kept, because this ${answer.decision} does not show it was given after seeing it`}; not applied. To change it, look at the picture and pass --${answer.decision} with this name`);
        }
        continue;
      }
      const { decision, sourceSha256, decidedAt } = answer;
      added.push({ source: row.source, decision, sourceSha256, pictures: answer.pictures, decidedAt, recordedOrder: ++nextOrder });
      recorded.push(row.source);
    }
    if (added.length) await batchJson(root, RELEASE_DECISIONS, { schema: RELEASE_DECISIONS_SCHEMA, ...(readIn.length ? { readIn } : {}), decisions: [...saved, ...added] });
    return { recorded, refused };
  } finally { await unlock(); }
}
