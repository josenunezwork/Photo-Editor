import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MIN_SHARED_OVERLAY_PHOTOS, sharedOverlayRegion } from '@/lib/marketplace/sharedOverlay';
import { batchInput, batchRead, refuseHeldOutPath } from '../batchJournal';
import { hash } from '../identity';

export interface CensusPhoto {
  id: string;
  source: string;
  sourceName: string;
  sha256: string;
  pixelSize: [number, number];
  marks: Record<string, { box: [number, number, number, number] }>;
}
interface DetectorReceipt {
  statuses: Record<string, { status: string }>;
  abstentions: Record<string, string>;
  cohorts: { fits: { id: string; status: string }[] }[];
}
interface CatalogueOriginal { filename: string; sha256: string }

function counts(values: readonly string[]): Record<string, number> {
  const result = Object.create(null) as Record<string, number>;
  for (const value of values) result[value] = (result[value] ?? 0) + 1;
  return result;
}

export function summarizeSharedOverlayCoverage(photos: readonly CensusPhoto[], detector: DetectorReceipt) {
  const fits = new Map(detector.cohorts.flatMap(cohort => cohort.fits).map(fit => [fit.id, fit.status]));
  const cornerFamilies = new Set(['mailboxes-wordmark', 'mailboxes-wordmark-white', 'salsbury-pill']);
  const familySizes = counts(photos.flatMap(photo => Object.keys(photo.marks).filter(mark => cornerFamilies.has(mark))));
  const rows = photos.map(photo => {
    const [width, height] = photo.pixelSize;
    const crop = sharedOverlayRegion(width, height);
    const outside = Object.entries(photo.marks).filter(([, { box }]) => box[0] * width < crop.x || box[1] * height < crop.y).map(([art]) => art);
    const status = fits.get(photo.id) ?? detector.abstentions[photo.id] ?? detector.statuses[photo.id]?.status;
    if (!status) throw new Error('No detector evidence for ' + photo.id);
    return {
      photo: photo.sourceName, sha256: photo.sha256, status,
      outside, diagonal: outside.some(mark => mark.startsWith('custom-diagonal')),
      stacked: outside.some(mark => mark === 'custom-colors-available' || mark.startsWith('custom-configurations')),
      smallCornerFamily: Object.keys(photo.marks).filter(mark => cornerFamilies.has(mark) && familySizes[mark]! < MIN_SHARED_OVERLAY_PHOTOS),
    };
  });
  const admitted = rows.filter(row => row.status === 'ready').length;
  return {
    photos: rows.length, cornerAdmitted: admitted, noCornerAdmission: rows.length - admitted,
    noCornerAdmissionByReason: counts(rows.filter(row => row.status !== 'ready').map(row => row.status)),
    artworkOutsideCorner: rows.filter(row => row.outside.length).length,
    interiorDiagonal: rows.filter(row => row.diagonal).length,
    stackedText: rows.filter(row => row.stacked).length,
    unhandledDiagonalOrStack: rows.filter(row => row.diagonal || row.stacked).length,
    smallCornerFamilies: counts(rows.flatMap(row => row.smallCornerFamily)),
    photosWithUnhandledArtwork: rows.filter(row => row.status !== 'ready' || row.outside.length).length,
    rows,
  };
}

async function main() {
  const [sourcePath, censusPath, detectorPath, extra] = process.argv.slice(2);
  if (!sourcePath || !censusPath || !detectorPath || extra) {
    throw new Error('Usage: sharedOverlayCoverage.ts DEVELOPMENT_DIR census.json shared-overlay.json');
  }
  const source = await batchInput(sourcePath);
  if (basename(source) !== 'mailboxes' || basename(dirname(source)) !== 'catalogue-full') {
    throw new Error('Use the named development catalogue directory');
  }
  const [manifest, censusBytes, detectorBytes] = await Promise.all([
    batchRead(join(source, 'manifest.jsonl')), batchRead(censusPath), batchRead(detectorPath),
  ]);
  const originals = new Map<string, string>();
  for (const line of manifest.toString('utf8').trim().split('\n')) {
    const { filename, sha256 } = JSON.parse(line) as CatalogueOriginal;
    if (basename(refuseHeldOutPath(filename)) !== filename || originals.has(filename)) throw new Error('Invalid development manifest filename');
    originals.set(filename, sha256);
  }
  const photos = (JSON.parse(censusBytes.toString('utf8')) as CensusPhoto[]).filter(photo => dirname(photo.source) === source);
  const names = new Set<string>();
  for (const row of photos) {
    if (join(source, row.sourceName) !== refuseHeldOutPath(row.source) ||
      originals.get(row.sourceName) !== row.sha256 || names.has(row.sourceName)) throw new Error('Census binding mismatch');
    names.add(row.sourceName);
  }
  if (names.size !== originals.size) throw new Error('Census does not cover the development manifest');
  const detector = JSON.parse(detectorBytes.toString('utf8')) as DetectorReceipt;
  process.stdout.write(JSON.stringify({
    inputDigests: { manifest: hash(manifest), census: hash(censusBytes), detector: hash(detectorBytes) },
    ...summarizeSharedOverlayCoverage(photos, detector),
  }, null, 2) + '\n');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main();
}
