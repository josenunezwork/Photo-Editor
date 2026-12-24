import { hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import { isRecord } from '@/lib/guards';
import { inspectPlainPngBytes } from '@/lib/image/plainPng';
import type { Size } from '@/lib/marketplace/types';
import { DEFAULT_ARCHIVE_LIMITS } from '@/lib/platform/archiveLimits';
import { StreamingZipWriter } from '@/lib/project/projectArchiveZip';
import { openMethodArtifactInput, type MethodArtifactOptions } from './methodArtifactInput';
import { readRegularMethodFile, writeVerifiedMethodArchive } from './methodFileIO';
import { namedLookAccepts } from './reviewPack/report';

type Accepts = Awaited<ReturnType<typeof namedLookAccepts>>;

async function sourceSkus(path: string, photos: Awaited<ReturnType<typeof openMethodArtifactInput>>['photos'], byName: Accepts) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await readRegularMethodFile(path, 8 * 1024 * 1024));
  if (!hasNoDuplicateJsonKeys(text, 2)) throw new Error('--sku-map requires a JSON object with unique source paths.');
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw)) throw new Error('--sku-map requires a JSON object from source paths to SKUs.');
  const skus = new Map<string, string>();
  const names = new Set<string>();
  const sources = new Set(photos.map(photo => photo.source));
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
  for (const { source, row } of photos) {
    if ((row.status === 'written' || byName.has(source)) && !skus.has(source)) {
      throw new Error(`Missing --sku-map SKU for ${JSON.stringify(source)}.`);
    }
  }
  return skus;
}

export async function packageMethodCatalogue(options: MethodArtifactOptions & { skuMap: string; requireTargetSize?: Size }) {
  const input = await openMethodArtifactInput(options, '.zip');
  const byName = await namedLookAccepts(input.photos);
  if (!input.written && !byName.size) throw new Error('There are no written photos to package. Review the photos that need a check.');
  const skus = await sourceSkus(options.skuMap, input.photos, byName);
  const writer = new StreamingZipWriter({ label: 'catalogue ZIP', limits: DEFAULT_ARCHIVE_LIMITS });
  const photos = [];
  const dimensions: Record<string, number> = {};
  for (const { source, row, run } of input.photos) {
    const named = byName.get(source);
    if (row.status !== 'written' && !named) continue;
    const output = (named?.files ?? row.outputs).find(item => item.path.endsWith('.png'))!;
    const bytes = await run.readResult({ ...output, verified: true });
    const png = inspectPlainPngBytes(bytes, {
      maxBytes: DEFAULT_ARCHIVE_LIMITS.maxEntryExpandedBytes,
      maxDimension: 16384,
    });
    if (!png) throw new Error(`Written PNG is unreadable for ${JSON.stringify(source)}.`);
    const size = `${png.width}x${png.height}`;
    dimensions[size] = (dimensions[size] ?? 0) + 1;
    const name = `${named ? named.filedIn + '/' : ''}${skus.get(source)!}.png`;
    writer.add(name, { bytes });
    photos.push({ source, name, sha256: output.sha256, width: png.width, height: png.height, ...(named ? { acceptedBy: named.by.name } : {}) });
  }
  if (options.requireTargetSize) {
    const { width, height } = options.requireTargetSize;
    const target = `${width}x${height}`;
    if (dimensions[target] !== photos.length) {
      const histogram = JSON.stringify(Object.fromEntries(Object.entries(dimensions).sort()));
      throw new Error(`Package requires every PNG to be ${target}. Dimensions: ${histogram}. No ZIP written.`);
    }
  }
  return { ...await writeVerifiedMethodArchive(input.file, writer.finish()), ...input.binding,
    count: input.photos.length, written: input.written,
    ...(byName.size ? { accepted: byName.size } : {}), needsCheck: input.needsCheck - byName.size, dimensions, photos };
}
