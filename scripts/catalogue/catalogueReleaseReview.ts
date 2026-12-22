import { basename, join, resolve } from 'node:path';
import { batchInput, batchRead, missing, refuseHeldOutPath } from './batchJournal';
import { writeBatchTriage, type TriagePhoto, type TriageVariant } from './batchTriage';
import { hash } from './identity';
import { parseSpec } from './spec';
import { inside } from './storage';

/** One release folder's sheet: `review.html`, `review.json` and `.batch-thumbnails/`, all inside the folder. */
export const RELEASE_REVIEW_STEM = 'review';

/** How far below the Look's share of the frame a released product may fall before the sheet asks for a look. */
const SMALLER_REVIEW_GAP = 0.04;

const IMAGE_OUTPUT = /\.(png|jpe?g|webp)$/iu;

interface ReleaseReviewRow {
  source: string;
  status: 'released' | 'held';
  route: 'prepare' | 'method' | null;
  outputs: { path: string; sha256: string }[];
  reasons: string[];
  prepareReasons: string[];
  methodReasons: string[];
  advisory?: string;
  smaller?: { note: string; fill?: number };
  paidOutline?: true;
}

interface ReleaseReviewReport {
  schema: string;
  providerRequests: number;
  providerSpend: number;
  rows: ReleaseReviewRow[];
}

async function readJson(folder: string, name: string): Promise<unknown> {
  return JSON.parse((await batchRead(join(folder, name), 64 * 1024 ** 2)).toString('utf8'));
}

function action(row: ReleaseReviewRow): string {
  if (row.status === 'held') return 'Held';
  if (row.route === 'prepare') return 'Released by Prepare';
  return row.paidOutline ? 'Released by Method with a paid outline' : 'Released by Method';
}

/** Hashes a non-image output (Method's `.gimpshop`) against the report; it has no thumbnail to show a mismatch. */
async function changed(out: string, output: { path: string; sha256: string }): Promise<boolean> {
  const path = resolve(out, output.path);
  if (!inside(out, path)) return true;
  try { return hash(await batchRead(path)) !== output.sha256; } catch { return true; }
}

/** The rows of one release folder's sheet, in report order. */
export async function releaseReviewRows(out: string): Promise<{ rows: TriagePhoto[]; report: ReleaseReviewReport }> {
  const report = await readJson(out, 'report.json') as ReleaseReviewReport;
  if (report?.schema !== 'catalogue-release-v1' || !Array.isArray(report.rows)) throw new Error('Not a catalogue release report: ' + join(out, 'report.json'));
  const { input } = await readJson(out, 'release-run.json') as { input?: unknown };
  if (typeof input !== 'string') throw new Error('release-run.json has no input folder.');
  refuseHeldOutPath(input);
  const spec = parseSpec(await readJson(out, 'spec.json'));
  const size = spec.sizes[0]!, lookFill = 1 - 2 * spec.framing.margin;
  const rows: TriagePhoto[] = [];
  for (const row of report.rows) {
    const images = row.outputs.filter(output => IMAGE_OUTPUT.test(output.path));
    const variants: TriageVariant[] = images.map(output => ({
      size: images.length > 1 ? size.name + ' · ' + basename(output.path) : size.name,
      dimensions: { width: size.width, height: size.height }, issues: [],
      candidate: { path: join(out, output.path), sha256: output.sha256 },
    }));
    const outputChanged: string[] = [];
    for (const output of row.outputs.filter(output => !IMAGE_OUTPUT.test(output.path))) {
      if (await changed(out, output)) outputChanged.push('output-changed: ' + output.path);
    }
    const extra = [...outputChanged, ...(row.advisory ? [row.advisory] : []), ...(row.smaller ? [row.smaller.note] : [])];
    const small = row.smaller?.fill !== undefined && row.smaller.fill < lookFill - SMALLER_REVIEW_GAP;
    const held = row.status === 'held';
    rows.push({
      photo: row.source, before: join(input, row.source), variants,
      status: held && row.reasons.includes('run-incomplete') ? 'failed' : held || row.advisory || small ? 'review' : 'completed',
      stage: row.route ?? 'held', action: action(row),
      reasons: [...new Set([...row.reasons, ...extra])],
      // The card lists these: why each stage held the photo, then what the sheet itself found.
      rowReasons: [...new Set([...row.prepareReasons, ...row.methodReasons, ...extra])],
      severity: [held ? 1 : 0, row.reasons.length + outputChanged.length, row.advisory || small ? 1 : 0],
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
