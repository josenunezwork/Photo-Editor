import { mkdir, readFile, realpath, readdir, stat, writeFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { isRecord } from '@/lib/guards';
import { SEGMENTATION_REVISION } from '../marketplaceBatch/segmentation';
import type { Options } from './args';
import { canonical, hash, parseListings, planImages, selectImages, shouldResume, type Listing, type PlannedImage } from './identity';
import { preflight } from './preflight';
import { consistency, imageSummary, manifestCsv, summary, type ImageRow, type Manifest, type ExceptionRow } from './report';
import { CatalogueUsageError, parseSpec, type PresentationSpec } from './spec';
import { builtinStages, encodeFinal, markOutput, sizeOutputs, StageFailure, type StageContext } from './stages';
import { assetPath, atomic, candidate, directory, environmentError, inside, json, lock, message, outputPath } from './storage';

const REVISION = 'catalogue-prepare-v1';
async function readJson(path: string, maxBytes = 32 * 1024 ** 2): Promise<unknown> {
  if ((await stat(path)).size > maxBytes) throw new CatalogueUsageError('JSON input exceeds ' + maxBytes + ' bytes: ' + path);
  try { return JSON.parse(await readFile(path, 'utf8')) as unknown; }
  catch (error) {
    if (error instanceof SyntaxError) throw new CatalogueUsageError('Invalid JSON in ' + path + ': ' + error.message + '. Fix this file and rerun the same command.');
    throw error;
  }
}

async function sourceFor(assets: string, item: PlannedImage, specSha256: string) {
  let source: Buffer | null = null, sourceError: string | null = null;
  try {
    const path = await assetPath(assets, item.image.path);
    if ((await stat(path)).size > 32 * 1024 ** 2) throw new Error('source-exceeds-32-MiB');
    source = await readFile(path);
  } catch (error) { if (environmentError(error)) throw error; sourceError = message(error); }
  const sourceSha256 = source ? hash(source) : null;
  const fingerprint = hash(canonical({ revision: REVISION, separationRevision: SEGMENTATION_REVISION, sourceSha256, sourceError, specSha256, listing: item.listing, image: item.image, filenames: item.filenames }));
  return { source, sourceError, sourceSha256, fingerprint };
}

async function previousRows(root: string): Promise<{ rows: ImageRow[]; listingSnapshots: Record<string, Listing> }> {
  let saved: unknown;
  try { saved = await readJson(join(root, 'manifest.json'), 512 * 1024 ** 2); }
  catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { rows: [], listingSnapshots: {} }; throw error; }
  if (!isRecord(saved) || saved.schema !== 'catalogue-manifest-v1' || !Array.isArray(saved.rows) || !isRecord(saved.listingSnapshots)) throw new CatalogueUsageError('Cannot resume: manifest schema mismatch');
  for (const row of saved.rows) {
    if (!isRecord(row) || typeof row.imageId !== 'string' || typeof row.fingerprint !== 'string' || typeof row.complete !== 'boolean' || !Array.isArray(row.outputs)
      || !Array.isArray(row.exceptions) || !isRecord(row.timingsMs) || !isRecord(row.presentationSpec)
      || typeof row.listingSnapshotSha256 !== 'string' || !Object.hasOwn(saved.listingSnapshots, row.listingSnapshotSha256)) throw new CatalogueUsageError('Cannot resume: invalid row');
    for (const output of row.outputs) if (!isRecord(output) || typeof output.path !== 'string' || typeof output.sha256 !== 'string' || !inside(root, join(root, output.path))) throw new CatalogueUsageError('Cannot resume: invalid output binding');
  }
  return { rows: saved.rows as ImageRow[], listingSnapshots: saved.listingSnapshots as Record<string, Listing> };
}

async function intact(root: string, row: ImageRow): Promise<boolean> {
  for (const output of row.outputs) {
    try {
      const path = await realpath(join(root, output.path));
      if (!inside(root, path) || hash(await readFile(path)) !== output.sha256) return false;
    } catch { return false; }
  }
  return true;
}

function rowFor(item: PlannedImage, fingerprint: string, sourceSha256: string | null, spec: PresentationSpec): ImageRow {
  return { imageId: item.id, listingId: item.listing.id, sourceImage: item.image.path, originalFilename: item.originalFilename, imageOrder: item.index + 1,
    url: item.listing.pageUrl ?? item.listing.url ?? null, listingSnapshotSha256: hash(canonical(item.listing)), image: item.image, fingerprint, sourceSha256,
    presentationSpec: spec, status: 'error', complete: false, outputs: [], exceptions: [], marketplace: null, evidenceDirectory: '', timingsMs: {}, approvedForRelease: false };
}
function exception(row: ImageRow, stage: string, reason: string, evidence: unknown, blocking = true): void {
  row.exceptions.push({ imageId: row.imageId, listingId: row.listingId, sourceImage: row.sourceImage, stage, reason, blocking, evidence });
}

async function processRow(item: PlannedImage, row: ImageRow, source: Buffer | null, sourceError: string | null, root: string, markBytes: Buffer | null): Promise<void> {
  if (!source || sourceError) { exception(row, 'source', sourceError ?? 'source-unavailable', null); row.complete = true; return; }
  const rowRoot = join(root, 'stages', row.imageId);
  await directory(rowRoot);
  const attempts = (await readdir(rowRoot)).filter(name => /^attempt-\d{6}$/u.test(name)).map(name => Number(name.slice(8)));
  const attempt = 'attempt-' + String(Math.max(0, ...attempts) + 1).padStart(6, '0');
  const work = join(rowRoot, attempt);
  await mkdir(work);
  row.evidenceDirectory = relative(root, work);
  const candidateRoot = join(root, 'candidates', row.fingerprint);
  await directory(candidateRoot);
  const candidateAttempt = join(candidateRoot, attempt);
  await mkdir(candidateAttempt);
  const sourceFile = join(work, 'source' + extname(item.image.path).toLowerCase());
  await writeFile(sourceFile, source, { flag: 'wx' });
  let markFile: string | null = null;
  if (markBytes) { markFile = join(work, 'supplied-mark.png'); await writeFile(markFile, markBytes, { flag: 'wx' }); }
  const context: StageContext = { directory: work, source: sourceFile, spec: row.presentationSpec, markFile };
  let stage = 'tone';
  const timed = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const start = performance.now(); stage = name;
    try { return await fn(); } finally { row.timingsMs[name] = (row.timingsMs[name] ?? 0) + performance.now() - start; }
  };
  try {
    if (!['.png', '.jpg', '.jpeg'].includes(extname(item.image.path).toLowerCase())) throw new StageFailure('source', 'unsupported-extension', { supported: ['png', 'jpg', 'jpeg'] });
    const tone = builtinStages.tone.get(row.presentationSpec.stages.tone)!;
    const separation = builtinStages.separation.get(row.presentationSpec.stages.separation)!;
    const toned = await timed('tone', () => tone.run(sourceFile, context));
    const separated = await timed('marketplace', () => separation.run(toned, context));
    row.marketplace = separated.output;
    for (const rule of separated.output.verdict.rules) if (rule.verdict !== 'pass') exception(row, 'qc', rule.rule + ':' + rule.verdict,
      { rule, report: row.evidenceDirectory + '/marketplace/report.json', segmentation: separated.evidence.segmentation }, row.presentationSpec.blockingQc.includes(rule.rule));
    const sized = await timed('graphics', () => sizeOutputs(separated.source, context));
    for (let index = 0; index < sized.length; index++) {
      const itemOutput = sized[index]!;
      if (!itemOutput.source) { exception(row, 'graphics', 'size-withheld:' + itemOutput.size, itemOutput.evidence); continue; }
      try {
        const marked = await timed('mark', () => markOutput(itemOutput, context));
        const final = await timed('format', () => encodeFinal(marked.source, row.presentationSpec));
        const path = join(candidateAttempt, item.filenames[index]!);
        await candidate(root, path, final.bytes);
        row.outputs.push({ size: itemOutput.size, path: relative(root, path), sha256: final.sha256, encoder: final.encoder, evidence: marked.evidence });
      } catch (error) {
        if (environmentError(error)) throw error;
        exception(row, error instanceof StageFailure ? error.stage : stage, error instanceof StageFailure ? error.reason : message(error),
          error instanceof StageFailure ? error.evidence : { directory: row.evidenceDirectory, size: itemOutput.size });
      }
    }
    row.status = row.outputs.length === 0 ? 'error' : row.outputs.length < sized.length || row.exceptions.some(e => e.blocking) ? 'held' : 'prepared';
  } catch (error) {
    if (environmentError(error)) throw error;
    exception(row, error instanceof StageFailure ? error.stage : stage, error instanceof StageFailure ? error.reason : message(error),
      error instanceof StageFailure ? error.evidence : { directory: row.evidenceDirectory });
  }
  row.complete = true;
}

export async function runCatalogue(options: Options, log: (line: string) => void = console.log): Promise<Manifest | null> {
  const input = await readJson(options.listings), spec = parseSpec(await readJson(options.spec));
  const listings = parseListings(input), planned = planImages(listings, spec), selected = selectImages(planned, options);
  const assets = await realpath(options.assets), root = await outputPath(options.out);
  const specFile = await realpath(options.spec), listingsFile = await realpath(options.listings);
  if (inside(assets, root) || inside(root, assets) || inside(root, specFile) || inside(root, listingsFile)) throw new CatalogueUsageError('--out must be separate from assets, listings and spec');
  const ready = await preflight(spec, specFile, log);
  if (ready.markFile && inside(root, ready.markFile)) throw new CatalogueUsageError('--out must be separate from the supplied mark');
  const markBytes = ready.markFile ? await readFile(ready.markFile) : null;
  const specSha256 = hash(canonical({ spec, markSha256: markBytes ? hash(markBytes) : null }));
  log(`${listings.length} listings; ${planned.length} images; ${selected.length} selected; ${spec.sizes.length} sizes. Provider requests/spend: 0/0.`);
  let existing = false;
  try { await stat(root); existing = true; } catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error; }
  if (existing && !options.resume && !options.only.length) throw new CatalogueUsageError('--out exists; use --resume, --only, or a fresh directory');
  if (existing) {
    const marker = await readJson(join(root, 'catalogue.json'));
    if (!isRecord(marker) || marker.schema !== REVISION || marker.assets !== assets) throw new CatalogueUsageError('Output is not a catalogue for this assets root; use a fresh --out');
  }
  if (options.dryRun) {
    const saved = existing ? (await previousRows(root)).rows : [];
    log('Dry run: no outputs written. Sources are hashed, not decoded; image quality and codec admission are unchecked.');
    log('Presentation: ' + json({ background: spec.background, framing: spec.framing, sizes: spec.sizes, format: spec.format, quality: spec.quality, stages: spec.stages }).trim());
    for (const item of selected) {
      const source = await sourceFor(assets, item, specSha256), previous = saved.find(row => row.imageId === item.id);
      const reuse = shouldResume(options.resume, options.only, item.listing.id, source.fingerprint, previous) && previous && await intact(root, previous);
      log(JSON.stringify({ listingId: item.listing.id, imageId: item.id, source: item.image.path,
        action: reuse ? 'reuse' : source.sourceError ? 'source-error' : previous ? 'retry' : 'prepare',
        reason: source.sourceError ?? (reuse ? 'unchanged candidate and verified output hashes' : previous?.status === 'error' ? 'previous attempt failed' : 'new, changed, forced or damaged output'),
        filenames: item.filenames, outputs: reuse ? previous.outputs.map(output => output.path) : [] }));
    }
    return null;
  }
  if (!existing) { await mkdir(root, { recursive: true }); await writeFile(join(root, 'catalogue.json'), json({ schema: REVISION, assets }), { flag: 'wx' }); }
  const release = await lock(root);
  try {
    await directory(join(root, 'stages')); await directory(join(root, 'candidates'));
    const saved = existing ? await previousRows(root) : { rows: [], listingSnapshots: {} };
    const snapshots: Record<string, Listing> = { ...saved.listingSnapshots };
    for (const listing of listings) snapshots[hash(canonical(listing))] = listing;
    const rows = new Map(saved.rows.filter(row => planned.some(item => item.id === row.imageId)).map(row => [row.imageId, row]));
    let skipped = 0;
    const currentRows = (): ImageRow[] => planned.flatMap(item => rows.get(item.id) ?? []);
    const manifest = (): Manifest => {
      const selectedRows = currentRows();
      const listingSnapshots = Object.fromEntries([...new Set(selectedRows.map(row => row.listingSnapshotSha256))].map(key => [key, snapshots[key]!]));
      return { schema: 'catalogue-manifest-v1', localOnly: true, providerRequests: 0, providerSpend: 0, spec, specSha256, input, rows: selectedRows, listingSnapshots };
    };
    const checkpoint = async (): Promise<void> => {
      const text = json(manifest());
      if (Buffer.byteLength(text) > 512 * 1024 ** 2) throw new CatalogueUsageError('Persisted manifest exceeds 512 MiB; split listings into separate output shards');
      await atomic(root, 'manifest.json', text);
      await atomic(root, 'summary.json', imageSummary(currentRows(), selected.length, skipped));
    };
    await checkpoint();
    for (const item of selected) {
      const start = performance.now();
      const { source, sourceError, sourceSha256, fingerprint } = await sourceFor(assets, item, specSha256);
      const previous = rows.get(item.id);
      if (shouldResume(options.resume, options.only, item.listing.id, fingerprint, previous) && previous && await intact(root, previous)) { skipped++; continue; }
      const row = rowFor(item, fingerprint, sourceSha256, spec);
      await processRow(item, row, source, sourceError, root, markBytes);
      row.timingsMs.total = performance.now() - start;
      if (row.evidenceDirectory) await writeFile(join(root, row.evidenceDirectory, 'row.json'), json(row), { flag: 'wx' });
      rows.set(item.id, row); await checkpoint();
      log(`${item.listing.id} image ${item.index + 1}: ${row.status}; ${row.outputs.length} outputs; ${row.exceptions.length} exceptions`);
    }
    const result = manifest(), exceptions: ExceptionRow[] = result.rows.flatMap(row => row.exceptions);
    await atomic(root, 'summary.json', imageSummary(result.rows, selected.length, skipped));
    await atomic(root, 'exceptions.json', { schema: 'catalogue-exceptions-v1', convention: 'exit 0 with image exceptions; exit 2 for usage/environment errors', rows: exceptions });
    await atomic(root, 'manifest.csv', manifestCsv(result.rows));
    await atomic(root, 'consistency.json', { scope: 'marketplace outputs before mark/JPEG; no semantic checks', result: consistency(result.rows) });
    await atomic(root, 'summary.md', summary(result.rows, selected.length, skipped));
    await atomic(root, 'preflight.json', ready.rows);
    log(`Manifest: ${join(root, 'manifest.json')}\nSummary: ${join(root, 'summary.md')}\n${exceptions.length} exceptions; exit 0 under report-and-continue.`);
    return result;
  } finally { await release(); }
}
