import { inspectPlainPngBytes } from '@/lib/image/plainPng';
import type { Size } from '@/lib/marketplace/types';
import { DEFAULT_ARCHIVE_LIMITS } from '@/lib/platform/archiveLimits';
import { StreamingZipWriter } from '@/lib/project/projectArchiveZip';
import { openMethodArtifactInput, type MethodArtifactOptions } from './methodArtifactInput';
import { readRegularMethodFile, writeVerifiedMethodArchive } from './methodFileIO';
import { namedLookAccepts } from './reviewPack/report';
import { readSkuNames } from './skuNames';

type Accepts = Awaited<ReturnType<typeof namedLookAccepts>>;

async function sourceSkus(path: string, photos: Awaited<ReturnType<typeof openMethodArtifactInput>>['photos'], byName: Accepts) {
  const needed = photos.filter(({ source, row }) => row.status === 'written' || byName.has(source)).map(photo => photo.source);
  return readSkuNames(await readRegularMethodFile(path, 8 * 1024 * 1024), new Set(photos.map(photo => photo.source)), needed);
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
