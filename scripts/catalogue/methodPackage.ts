import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import { isRecord } from '@/lib/guards';
import { inspectPlainPngBytes } from '@/lib/image/plainPng';
import { DEFAULT_ARCHIVE_LIMITS } from '@/lib/platform/archiveLimits';
import { StreamingZipWriter } from '@/lib/project/projectArchiveZip';
import { readRegularMethodFile, writeVerifiedMethodArchive } from './methodFileIO';
import { assertMethodDestination, openCompletedMethodRun, type MethodRunRow } from './methodRun';

export interface MethodArtifactOptions {
  readonly input: string;
  readonly out: string;
  readonly file: string;
}

export async function methodArtifactPath(options: MethodArtifactOptions, extension: string) {
  if (!options.file.toLowerCase().endsWith(extension)) throw new Error(`--file must end in ${extension}.`);
  const requested = resolve(options.file);
  const file = join(await realpath(dirname(requested)), basename(requested));
  assertMethodDestination(await realpath(options.input), file);
  assertMethodDestination(await realpath(options.out), file);
  const existing = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (existing) throw new Error('Choose a new --file path. Existing files are never overwritten.');
  return file;
}

async function sourceSkus(path: string, rows: readonly MethodRunRow[]) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await readRegularMethodFile(path, 8 * 1024 * 1024));
  if (!hasNoDuplicateJsonKeys(text, 2)) throw new Error('--sku-map requires a JSON object with unique source paths.');
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw)) throw new Error('--sku-map requires a JSON object from source paths to SKUs.');
  const skus = new Map<string, string>();
  const names = new Set<string>();
  const sources = new Set(rows.map(row => row.source));
  for (const [source, sku] of Object.entries(raw)) {
    if (!sources.has(source)) throw new Error(`Unknown --sku-map source ${JSON.stringify(source)}.`);
    if (typeof sku !== 'string' || !/^[a-z\d][a-z\d_-]{0,63}$/i.test(sku)
      || /^(?:aux|con|nul|prn|com[1-9]|lpt[1-9])$/i.test(sku)) {
      throw new Error(`Invalid portable SKU for ${JSON.stringify(source)}. Use 1–64 letters, digits, hyphens or underscores.`);
    }
    const key = sku.toLowerCase();
    if (names.has(key)) throw new Error(`Duplicate --sku-map SKU ${JSON.stringify(sku)}.`);
    names.add(key);
    skus.set(source, sku);
  }
  for (const row of rows) {
    if (row.status === 'written' && !skus.has(row.source)) {
      throw new Error(`Missing --sku-map SKU for ${JSON.stringify(row.source)}.`);
    }
  }
  return skus;
}

export async function packageMethodCatalogue(options: MethodArtifactOptions & { skuMap: string }) {
  const file = await methodArtifactPath(options, '.zip');
  const run = await openCompletedMethodRun(options);
  if (!run.written) throw new Error('There are no written photos to package. Review the photos that need a check.');
  const skus = await sourceSkus(options.skuMap, run.rows);
  const writer = new StreamingZipWriter({ label: 'catalogue ZIP', limits: DEFAULT_ARCHIVE_LIMITS });
  const photos = [];
  for (const row of run.rows) {
    if (row.status !== 'written') continue;
    const output = row.outputs.find(item => item.path.endsWith('.png'))!;
    const bytes = await run.readResult(output);
    const png = inspectPlainPngBytes(bytes, {
      maxBytes: DEFAULT_ARCHIVE_LIMITS.maxEntryExpandedBytes,
      maxDimension: 16384,
    });
    if (!png) throw new Error(`Written PNG is unreadable for ${JSON.stringify(row.source)}.`);
    const name = `${skus.get(row.source)!}.png`;
    writer.add(name, { bytes });
    photos.push({ source: row.source, name, sha256: output.sha256, width: png.width, height: png.height });
  }
  return { ...await writeVerifiedMethodArchive(file, writer.finish()), methodDigest: run.methodDigest,
    count: run.rows.length, written: run.written, needsCheck: run.needsCheck, photos };
}
