import { join, resolve } from 'node:path';
import { isRecord } from '@/lib/guards';
import { batchJson, batchLock, batchRead, missing, refuseHeldOutPath } from './batchJournal';
import { hash } from './identity';
import { inside } from './storage';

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

/**
 * The answer that stands for the row's present pictures. `changed`: the person answered about other pictures of this
 * photo, so they must be asked again. The newest answer wins whatever order files were read in.
 */
export function standingDecision(row: DecidableRow, decisions: readonly ReleaseDecision[]): ReleaseDecision | 'changed' | null {
  const pictures = rowPictures(row).map(picture => picture.sha256);
  const about = decisions.filter(item => item.source === row.source);
  let standing: ReleaseDecision | null = null;
  for (const item of about) {
    if (!pictures.length || item.sourceSha256 !== (row.sourceSha256 ?? null) || !samePictures(item.pictures, pictures)) continue;
    if (!standing || Date.parse(item.decidedAt) >= Date.parse(standing.decidedAt)) standing = item;
  }
  return standing ?? (about.length ? 'changed' : null);
}

export function parseReleaseDecisions(bytes: Uint8Array, label: string): ReleaseDecision[] {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { value = null; }
  if (!isRecord(value) || value.schema !== RELEASE_DECISIONS_SCHEMA || !Array.isArray(value.decisions)) {
    throw new Error(`${label} is not a readable answers file from the review sheet. It was not changed.`);
  }
  return value.decisions.map((item: unknown, index) => {
    if (!isRecord(item) || typeof item.source !== 'string' || !item.source
      || (item.decision !== 'accept' && item.decision !== 'reject')
      || !(item.sourceSha256 === null || typeof item.sourceSha256 === 'string' && SHA256_HEX.test(item.sourceSha256))
      || !Array.isArray(item.pictures) || !item.pictures.length
      || !item.pictures.every((sha): sha is string => typeof sha === 'string' && SHA256_HEX.test(sha))
      || typeof item.decidedAt !== 'string' || !Number.isFinite(Date.parse(item.decidedAt))) {
      throw new Error(`${label} has an unreadable answer (number ${index + 1}). It was not changed.`);
    }
    return { source: item.source, decision: item.decision, sourceSha256: item.sourceSha256, pictures: item.pictures, decidedAt: item.decidedAt };
  });
}

/** The answers saved in one release folder. A damaged file is an error, never "no answers". */
export async function readReleaseDecisions(folder: string): Promise<ReleaseDecision[]> {
  const path = join(folder, RELEASE_DECISIONS);
  const bytes = await batchRead(path, MAX_DECISIONS_BYTES).catch(error => { if (missing(error)) return null; throw error; });
  return bytes ? parseReleaseDecisions(bytes, path) : [];
}

export interface DecisionOutcome {
  readonly recorded: readonly string[];
  readonly refused: readonly { readonly source: string; readonly why: string }[];
}

/**
 * Saves answers beside the release they are about. Each is kept only while the picture on disk is byte for byte the one
 * it names; the others are returned as refused and the rest are still saved. Earlier answers are never removed: the
 * whole file is replaced in one step, under the lock a running release holds, so neither a crash nor a second writer
 * can lose one.
 */
export async function recordReleaseDecisions(folder: string, answers: readonly ReleaseDecision[], now = new Date()): Promise<DecisionOutcome> {
  const unlock = await batchLock(folder);
  try {
    const report = JSON.parse((await batchRead(join(folder, 'report.json'), MAX_DECISIONS_BYTES)).toString('utf8')) as
      { schema?: unknown; complete?: unknown; rows?: DecidableRow[] };
    if (report.schema !== 'catalogue-release-v1' || !Array.isArray(report.rows)) throw new Error('Not a catalogue release report: ' + join(folder, 'report.json'));
    if (report.complete !== true) throw new Error('This release is not finished. Finish it, look at its new review sheet, then answer. Nothing was saved.');
    const rows = new Map(report.rows.map(row => [row.source, row]));
    const saved = await readReleaseDecisions(folder);
    const recorded: string[] = [], refused: { source: string; why: string }[] = [], added: ReleaseDecision[] = [];
    for (const answer of answers) {
      const row = rows.get(answer.source);
      const pictures = row ? rowPictures(row) : [];
      const refuse = (why: string) => { refused.push({ source: answer.source, why }); };
      if (!row) { refuse('no such photo in this release'); continue; }
      if (!pictures.length) { refuse('there is no finished picture to answer about'); continue; }
      if (answer.sourceSha256 !== (row.sourceSha256 ?? null) || !samePictures(answer.pictures, pictures.map(picture => picture.sha256))) {
        refuse('the picture has changed since you saw it; look at it again'); continue;
      }
      let intact = true;
      for (const picture of pictures) {
        const path = resolve(folder, refuseHeldOutPath(picture.path));
        intact &&= inside(folder, path) && await batchRead(path).then(bytes => hash(bytes) === picture.sha256, () => false);
      }
      if (!intact) { refuse('the picture file is missing or was changed after the release made it'); continue; }
      // An answer dated in the future would outrank every later one.
      const decidedAt = new Date(Math.min(Date.parse(answer.decidedAt), now.getTime())).toISOString();
      const { source, decision, sourceSha256 } = answer;
      const entry: ReleaseDecision = { source, decision, sourceSha256, pictures: answer.pictures, decidedAt };
      const known = (item: ReleaseDecision) => item.source === source && item.decision === decision && item.sourceSha256 === sourceSha256
        && item.decidedAt === decidedAt && samePictures(item.pictures, entry.pictures);
      if (!saved.some(known) && !added.some(known)) added.push(entry);
      recorded.push(source);
    }
    if (added.length) await batchJson(folder, RELEASE_DECISIONS, { schema: RELEASE_DECISIONS_SCHEMA, decisions: [...saved, ...added] });
    return { recorded, refused };
  } finally { await unlock(); }
}
