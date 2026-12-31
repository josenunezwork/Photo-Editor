import { lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { read, exactFiles } from '../catalogCards/io';
import { snapshot, unchanged, localPath, outputPath, type Snapshot } from '../graphicsIntake/paths';
import { createOutput, assertOutsideOutput, writeExclusive, type OutputFolder } from '../graphicsPack/files';
import { exactKeys } from '../graphicsPack/contract';
import { parseJson } from '../studioProof/contract';
import { isRecord } from '@/lib/guards';
import { CAPS, demand, sha256, digest, json, parseJob, type Job } from './contract';
export { read, exactFiles, writeExclusive, snapshot, unchanged };
export interface Inputs { job: Job; manifest: string; manifestSha256: string; font: Buffer; fontPath: string;
  photoRoot: string; photoState: Snapshot; csv?: { path: string; sha256: string }; implementation: string }
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
/** Runtime source closure of cli.ts, including fixed dynamic text/CSV imports; checked by implementation.process.test.ts.
 * Keep commands, tests and installation tooling outside this domain unless execution actually imports them.
 */
export const IMPLEMENTATION_SOURCES = [
  'scripts/campaignEditions/core/contract.ts',
  'scripts/campaignEditions/core/io.ts',
  'scripts/campaignEditions/core/producerRuntime.ts',
  'scripts/campaignEditions/core/renderIdentity.ts',
  'scripts/campaignEditions/layouts/photo.ts',
  'scripts/campaignEditions/layouts/policy.ts',
  'scripts/campaignEditions/layouts/text.ts',
  'scripts/catalogCards/contract.ts',
  'scripts/catalogCards/io.ts',
  'scripts/dataMerge/core.mjs',
  'scripts/dataMerge/font.mjs',
  'scripts/dataMerge/render.mjs',
  'scripts/dataMerge/shaping.mjs',
  'scripts/graphicsIntake/paths.ts',
  'scripts/graphicsPack/contract.ts',
  'scripts/graphicsPack/decode.ts',
  'scripts/graphicsPack/files.ts',
  'scripts/graphicsPack/jpegAdmission.ts',
  'scripts/graphicsPack/render.ts',
  'scripts/productFeatures/cli.ts',
  'scripts/productFeatures/contract.ts',
  'scripts/productFeatures/copy.ts',
  'scripts/productFeatures/design.ts',
  'scripts/productFeatures/io.ts',
  'scripts/productFeatures/keepClear.ts',
  'scripts/productFeatures/proof.ts',
  'scripts/productFeatures/render.ts',
  'scripts/productFeatures/workflow.ts',
  'scripts/studioProof/contract.ts',
  'src/lib/color/color.ts',
  'src/lib/dimensions.ts',
  'src/lib/guards.ts',
  'src/lib/image/pngDecoder.ts',
  'src/lib/image/pngPixels.ts',
  'src/lib/marketplace/color.ts',
  'src/lib/marketplace/resample.ts',
  'src/lib/marketplace/types.ts',
  'src/lib/mathUtils.ts',
  'src/lib/shell/copyFormat.ts',
] as const;
/** Saved plans never choose executable code. Bind the fixed renderer and read fences as well as this producer. */
export async function implementation(): Promise<string> {
  const hashes = [];
  for (const path of ['package-lock.json', ...IMPLEMENTATION_SOURCES].sort()) {
    hashes.push({ path, sha256: sha256(await read(join(repo, path), 4 * CAPS.json)) });
  }
  return digest(hashes);
}
export async function load(path: string): Promise<Inputs> {
  const manifest = localPath(path), bytes = await read(manifest, CAPS.json);
  const raw = parseJsonBytes(bytes);
  let csv: Inputs['csv'];
  if (isRecord(raw) && Object.hasOwn(raw, 'rowsCsv')) {
    exactKeys(raw, ['version', 'photoRoot', 'font', 'designer', 'typography', 'rowsCsv', 'rowsCsvSha256']);
    demand(typeof raw.rowsCsv === 'string' && typeof raw.rowsCsvSha256 === 'string' && /^[a-f0-9]{64}$/u.test(raw.rowsCsvSha256), 'CSV binding required');
    const csvPath = localPath(resolve(dirname(manifest), localRelative(raw.rowsCsv))), csvBytes = await read(csvPath, CAPS.json);
    demand(sha256(csvBytes) === raw.rowsCsvSha256, 'CSV hash mismatch');
    const modulePath = '../dataMerge/core.mjs';
    const api = await import(modulePath) as { parseCsv(bytes: Buffer): string[][] };
    const [header, ...rows] = api.parseCsv(csvBytes);
    const fields = ['id', 'photo', 'sha256', 'title', 'approved', 'feature1', 'feature2'];
    demand(header?.length === fields.length && header.every((field, index) => field === fields[index]), 'exact CSV headers required');
    demand(rows.length > 0 && rows.length <= CAPS.rows, 'row count cap');
    raw.rows = rows.map(c => {
      demand(c.length === fields.length, 'CSV column count');
      demand(c[4] === 'true' || c[4] === 'false', 'CSV approved must be exactly true or false');
      return { id: c[0], photo: c[1], sha256: c[2], title: c[3], approved: c[4] === 'true', features: [parseJson(c[5]!), parseJson(c[6]!)] };
    });
    csv = { path: csvPath, sha256: raw.rowsCsvSha256 }; delete raw.rowsCsv; delete raw.rowsCsvSha256;
  }
  const job = parseJob(raw), photoRoot = localPath(resolve(dirname(manifest), localRelative(job.photoRoot)));
  const fontPath = localPath(resolve(dirname(manifest), localRelative(job.font.path))), font = await read(fontPath, CAPS.font);
  demand(font.length > 0 && sha256(font) === job.font.sha256, 'font hash mismatch');
  const photoState = await snapshot(photoRoot);
  demand(photoState.entries.length <= 4096 && photoState.entries.every(e => !e.directory && e.size <= CAPS.photo)
    && photoState.entries.reduce((sum, e) => sum + e.size, 0) <= CAPS.input, 'flat photo directory byte or entry cap');
  return { job, manifest, manifestSha256: sha256(bytes), font, fontPath, photoRoot, photoState, csv, implementation: await implementation() };
}
export function parseJsonBytes(bytes: Buffer): unknown {
  return parseJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}
/** Generated plans exceed the shared parser's depth/token caps; canonical bytes reject duplicate intent before use. */
export function parseSavedPlan(bytes: Buffer): unknown {
  const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  demand(bytes.equals(Buffer.from(json(value))), 'noncanonical saved plan');
  return value;
}
function localRelative(value: string): string { localPath(value); return value; }
export async function fence(i: Inputs): Promise<void> {
  await unchanged(i.photoRoot, i.photoState);
  demand(sha256(await read(i.manifest, CAPS.json)) === i.manifestSha256, 'manifest changed');
  demand(sha256(await read(i.fontPath, CAPS.font)) === i.job.font.sha256, 'font changed');
  if (i.csv) demand(sha256(await read(i.csv.path, CAPS.json)) === i.csv.sha256, 'CSV changed');
  demand(await implementation() === i.implementation, 'producer changed');
}
export async function fresh(path: string, inputs: Inputs, protectedRoots: string[] = []): Promise<OutputFolder> {
  const destination = localPath(path);
  for (let parent = dirname(destination);;) {
    const git = await lstat(join(parent, '.git')).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    demand(!git, 'feature artifacts must stay outside Git');
    const next = dirname(parent); if (next === parent) break; parent = next;
  }
  for (const root of [inputs.photoRoot, ...protectedRoots]) await outputPath(destination, root);
  for (const file of [inputs.manifest, inputs.fontPath, ...(inputs.csv ? [inputs.csv.path] : [])]) assertOutsideOutput(destination, file);
  await outputPath(destination, inputs.photoRoot);
  return createOutput(destination, CAPS.output);
}
