import { lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { read, exactFiles } from '../catalogCards/io';
import { snapshot, unchanged, localPath, outputPath, type Snapshot } from '../graphicsIntake/paths';
import { createOutput, assertOutsideOutput, writeExclusive, type OutputFolder } from '../graphicsPack/files';
import { CAPS, demand, sha256, digest, parseJob, type Job } from './contract';
export { read, exactFiles, writeExclusive, snapshot, unchanged };
export interface Inputs { job: Job; manifest: string; manifestSha256: string; font: Buffer; fontPath: string;
  photoRoot: string; photoState: Snapshot; csv?: { path: string; sha256: string }; implementation: string }
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dependencies = ['package-lock.json', 'src/lib/marketplace/resample.ts', 'src/lib/marketplace/layout.ts',
  'src/lib/marketplace/color.ts', 'src/lib/marketplace/types.ts', 'src/lib/guards.ts', 'src/lib/image/pngDecoder.ts',
  'src/lib/dimensions.ts', 'src/lib/shell/copyFormat.ts',
  'scripts/campaignEditions/core/io.ts', 'scripts/campaignEditions/core/contract.ts'];
/** Saved plans never choose executable code. Bind the fixed renderer and read fences as well as this producer. */
export async function implementation(): Promise<string> {
  const paths: string[] = [];
  for (const folder of ['scripts/productFeatures', 'scripts/graphicsPack', 'scripts/graphicsIntake', 'scripts/catalogCards',
    'scripts/campaignEditions/layouts', 'scripts/dataMerge']) {
    const state = await snapshot(join(repo, folder));
    for (const e of state.entries) if (!e.directory && /\.(ts|mjs)$/u.test(e.name) && !/\.test\.|prototype|qualification|board/u.test(e.name)) paths.push(`${folder}/${e.name}`);
  }
  paths.push(...dependencies);
  const hashes = [];
  for (const path of paths.sort()) hashes.push({ path, sha256: sha256(await read(join(repo, path), 4 * CAPS.json)) });
  return digest(hashes);
}
export async function load(path: string): Promise<Inputs> {
  const manifest = localPath(path), bytes = await read(manifest, CAPS.json);
  const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  let csv: Inputs['csv'];
  if (raw && Object.hasOwn(raw, 'rowsCsv')) {
    demand(!Object.hasOwn(raw, 'rows') && typeof raw.rowsCsv === 'string' && /^[a-f0-9]{64}$/u.test(raw.rowsCsvSha256), 'CSV binding required');
    const csvPath = localPath(resolve(dirname(manifest), localRelative(raw.rowsCsv))), csvBytes = await read(csvPath, CAPS.json);
    demand(sha256(csvBytes) === raw.rowsCsvSha256, 'CSV hash mismatch');
    const modulePath = '../dataMerge/core.mjs';
    const api = await import(modulePath) as { parseCsv(bytes: Buffer): string[][] };
    const [header, ...rows] = api.parseCsv(csvBytes);
    demand(header?.join(',') === 'id,photo,sha256,title,approved,feature1,feature2', 'exact CSV headers required');
    raw.rows = rows.map(c => {
      demand(c.length === 7, 'CSV column count');
      return { id: c[0], photo: c[1], sha256: c[2], title: c[3], approved: c[4] === 'true', features: [JSON.parse(c[5]!), JSON.parse(c[6]!)] };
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
