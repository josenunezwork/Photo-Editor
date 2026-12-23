import { basename, join, posix, resolve } from 'node:path';
import { batchInput, batchRead, missing, refuseHeldOutPath } from './batchJournal';
import { writeBatchTriage, type TriageAnswer, type TriagePhoto, type TriageVariant } from './batchTriage';
import { hash } from './identity';
import { containedReleasePath, decisionsDigest, parseReleaseDecisions, readReleaseDecisions, recordReleaseDecisions, releaseReviewMarks, rowPictures, standingDecision, type DecisionOutcome, type ReleaseDecision } from './releaseDecisions';
import { readRegularMethodFile } from './methodFileIO';
import { parseSpec } from './spec';
import { inside } from './storage';

/** One release folder's sheet: `review.html`, `review.json` and `.batch-thumbnails/`, all inside the folder. */
export const RELEASE_REVIEW_STEM = 'review';

const IMAGE_OUTPUT = /\.(png|jpe?g|webp)$/iu;

interface ReleaseReviewRow {
  source: string;
  status: 'released' | 'held';
  route: 'prepare' | 'method' | null;
  sourceSha256?: string | null;
  outputs: { path: string; sha256: string }[];
  draft?: { stage: 'prepare' | 'method' | 'outline'; outputs: { path: string; sha256: string }[]; width?: number; height?: number };
  reasons: string[];
  prepareReasons: string[];
  methodReasons: string[];
  advisory?: string;
  smaller?: { width?: number; height?: number; note: string; review?: true };
  overEnlarged?: { note: string };
  paidOutline?: true;
}

interface ReleaseReviewReport {
  schema: string;
  complete?: boolean;
  providerRequests: number;
  providerSpend: number;
  rows: ReleaseReviewRow[];
}

async function readJson(folder: string, name: string): Promise<unknown> {
  return JSON.parse((await batchRead(join(folder, name), 64 * 1024 ** 2)).toString('utf8'));
}

const DRAFT_STAGE = { prepare: 'Prepare', method: 'Method', outline: 'Method with a paid outline' } as const;

function action(row: ReleaseReviewRow): string {
  if (row.status === 'held') return row.draft ? `Held: not released. The draft is from ${DRAFT_STAGE[row.draft.stage]}` : 'Held';
  if (row.route === 'prepare') return 'Released by Prepare';
  return row.paidOutline ? 'Released by Method with a paid outline' : 'Released by Method';
}

/** Hashes a non-image output (Method's `.gimpshop`) against the report; it has no thumbnail to show a mismatch. */
async function changed(root: string, output: { path: string; sha256: string }): Promise<boolean> {
  try {
    const path = await containedReleasePath(root, root, output.path);
    return hash(await batchRead(path)) !== output.sha256;
  } catch { return true; }
}

/** The rows of one release folder's sheet, in report order. */
export async function releaseReviewRows(out: string): Promise<{ rows: TriagePhoto[]; report: ReleaseReviewReport }> {
  const root = await batchInput(refuseHeldOutPath(resolve(out)));
  const report = await readJson(root, 'report.json') as ReleaseReviewReport;
  if (report?.schema !== 'catalogue-release-v1' || !Array.isArray(report.rows)) throw new Error('Not a catalogue release report: ' + join(out, 'report.json'));
  const { input } = await readJson(out, 'release-run.json') as { input?: unknown };
  if (typeof input !== 'string') throw new Error('release-run.json has no input folder.');
  refuseHeldOutPath(input);
  const size = parseSpec(await readJson(out, 'spec.json')).sizes[0]!;
  const decisions = await readReleaseDecisions(out);
  const rows: TriagePhoto[] = [];
  for (const row of report.rows) {
    const images = rowPictures(row);
    // A stage may finish a picture on a smaller frame than the Look's.
    const { width, height } = (row.status === 'held' ? row.draft : row.smaller) ?? {};
    const dimensions = width && height ? { width, height } : { width: size.width, height: size.height };
    const variants: TriageVariant[] = images.map(output => ({
      size: images.length > 1 ? size.name + ' · ' + basename(output.path) : size.name,
      dimensions, issues: [], ...(row.status === 'held' ? { draft: true as const } : {}),
      candidate: { path: join(out, output.path), sha256: output.sha256 },
    }));
    const outputChanged: string[] = [];
    for (const output of row.outputs.filter(output => !IMAGE_OUTPUT.test(output.path))) {
      if (await changed(root, output)) outputChanged.push('output-changed: ' + output.path);
    }
    const extra = [...outputChanged, ...(row.advisory ? [row.advisory] : []), ...(row.smaller ? [row.smaller.note] : []), ...(row.overEnlarged ? [row.overEnlarged.note] : [])];
    const held = row.status === 'held';
    const marked = releaseReviewMarks(row).length > 0;
    const standing = standingDecision(row, decisions);
    const answered = standing === 'changed' ? null : standing;
    const note = standing === 'changed' ? ['The picture has changed since your answer. Look at it and answer again.'] : [];
    rows.push({
      photo: row.source, before: join(input, row.source), variants,
      status: held && row.reasons.includes('run-incomplete') ? 'failed' : answered?.decision === 'reject' ? 'rejected'
        : answered ? 'completed' : held || marked || note.length ? 'review' : 'completed',
      stage: row.route ?? 'held',
      action: (answered ? answered.decision === 'accept' ? 'Accepted by you: goes in the package. ' : 'Rejected by you: left out of the package. ' : '') + action(row),
      reasons: [...new Set([...note, ...row.reasons, ...extra])],
      // The card lists these: why each stage held the photo, then what the sheet itself found.
      rowReasons: [...new Set([...note, ...(held ? row.reasons : []), ...row.prepareReasons, ...row.methodReasons, ...extra])],
      severity: [held ? 1 : 0, row.reasons.length + outputChanged.length, marked || note.length ? 1 : 0],
      ...(images.length && report.complete !== false ? { answer: { source: row.source, sourceSha256: row.sourceSha256 ?? null, pictures: images.map(image => image.sha256),
        ...(answered ? { saved: { decision: answered.decision, decidedAt: answered.decidedAt } } : {}) } } : {}),
    });
  }
  return { rows, report };
}

/** Writes one release folder's sheet; returns the page path. */
async function writeFolderReview(out: string): Promise<{ folder: string; html: string; rows: number }> {
  const { rows, report } = await releaseReviewRows(out);
  await writeBatchTriage(out, 'Catalogue Release', rows,
    { providerRequests: report.providerRequests, providerSpend: report.providerSpend, fileStem: RELEASE_REVIEW_STEM });
  return { folder: out, html: join(out, RELEASE_REVIEW_STEM + '.html'), rows: rows.length };
}

const hasFile = async (path: string) => batchRead(path).then(() => true, error => { if (missing(error)) return false; throw error; });

/**
 * Writes `review.html` and `review.json` in a finished release folder, or in every folder a recursive release's
 * `release-tree.json` lists. Reads only the release's own files and its originals; writes nothing outside `out`.
 */
export async function writeReleaseReview(release: string): Promise<{ folder: string; html: string; rows: number }[]> {
  const out = await batchInput(refuseHeldOutPath(resolve(release)));
  const tree = await batchRead(join(out, 'release-tree.json')).catch(error => { if (missing(error)) return null; throw error; });
  if (!tree) return [await writeFolderReview(out)];
  const { schema, folders } = JSON.parse(tree.toString('utf8')) as { schema?: unknown; folders?: { folder?: unknown }[] };
  if (schema !== 'catalogue-release-tree-v1' || !Array.isArray(folders)) throw new Error('Not a catalogue release tree: ' + join(out, 'release-tree.json'));
  const written = [];
  for (const { folder } of folders) {
    if (typeof folder !== 'string') throw new Error('Invalid release tree folder.');
    // `'.'` is the tree root, listed only when the root itself held originals.
    const path = folder === '.' ? out : resolve(out, refuseHeldOutPath(folder));
    if (path !== out && !inside(out, path)) throw new Error('Release tree folder is outside the release: ' + folder);
    // Only a folder with a saved binding: a release with release-run.json accepts extra entries on resume
    // (release.ts runReleaseFolder), while a folder without one would refuse its next run as "not a release run".
    if (!await hasFile(join(path, 'release-run.json')) || !await hasFile(join(path, 'report.json'))) continue;
    written.push(await writeFolderReview(path));
  }
  return written;
}

export interface ReleaseAnswers {
  /** Photos named on the command line, relative to the release (`folder/photo.jpg` in a --recursive one). */
  readonly accept?: readonly string[];
  readonly reject?: readonly string[];
  /** A file saved by the review sheet, or another release's `review-decisions.json`. */
  readonly file?: string;
}

/** What the last review sheet showed for a photo, as an answer about it; a reason when it showed no such picture. */
async function shownAnswer(folder: string, source: string, decision: 'accept' | 'reject', now: Date): Promise<ReleaseDecision | string> {
  const sheet = await batchRead(join(folder, RELEASE_REVIEW_STEM + '.json')).catch(error => { if (missing(error)) return null; throw error; });
  if (!sheet) return 'there is no review sheet yet; run catalogue:review and look at the picture first';
  const { rows } = JSON.parse(sheet.toString('utf8')) as { rows?: { photo?: string; answer?: TriageAnswer; variants?: { artifactStatus?: string }[] }[] };
  const row = rows?.find(item => item.photo === source);
  if (!row) return 'the review sheet has no such photo';
  if (!row.answer || !row.variants?.length || row.variants.some(variant => variant.artifactStatus !== 'verified')) {
    return 'the review sheet shows no finished picture for it; run catalogue:review again if there is one now';
  }
  return { source, decision, sourceSha256: row.answer.sourceSha256, pictures: row.answer.pictures, decidedAt: now.toISOString() };
}

/** Records a person's answers in the release folder they are about. Answers that cannot be tied to a present picture are returned as refused. */
export async function answerRelease(release: string, answers: ReleaseAnswers, now = new Date()): Promise<DecisionOutcome> {
  const out = await batchInput(refuseHeldOutPath(resolve(release)));
  const recursive = await hasFile(join(out, 'release-tree.json'));
  const byFolder = new Map<string, ReleaseDecision[]>();
  const refused: { source: string; why: string }[] = [];
  const add = (folder: string, answer: ReleaseDecision) => { byFolder.set(folder, [...(byFolder.get(folder) ?? []), answer]); };
  let fileDigest: string | undefined;
  if (answers.file !== undefined) {
    if (recursive && !await hasFile(join(out, 'report.json'))) {
      throw new Error('An answers file is about one folder of this release. Pass that folder to --release, as the review sheet shows.');
    }
    const path = refuseHeldOutPath(resolve(answers.file));
    const parsed = parseReleaseDecisions(await readRegularMethodFile(path, 64 * 1024 ** 2), path);
    fileDigest = decisionsDigest(parsed);
    for (const answer of parsed) add(out, answer);
  }
  for (const [decision, sources] of [['accept', answers.accept ?? []], ['reject', answers.reject ?? []]] as const) {
    for (const source of sources) {
      const parent = recursive ? posix.dirname(source) : '.';
      const folder = resolve(out, refuseHeldOutPath(parent));
      const name = recursive ? posix.basename(source) : source;
      if (!inside(out, folder) || !await hasFile(join(folder, 'report.json')).catch(() => false)) { refused.push({ source, why: 'no such photo in this release' }); continue; }
      const answer = await shownAnswer(folder, name, decision, now);
      if (typeof answer === 'string') refused.push({ source, why: answer });
      else add(folder, answer);
    }
  }
  const recorded: string[] = [];
  for (const [folder, list] of byFolder) {
    const at = (source: string) => folder === out ? source : folder.slice(out.length + 1) + '/' + source;
    const outcome = await recordReleaseDecisions(folder, list, now, folder === out && fileDigest ? { fileDigest } : {});
    recorded.push(...outcome.recorded.map(at));
    refused.push(...outcome.refused.map(item => ({ ...item, source: at(item.source) })));
  }
  return { recorded, refused };
}
