import type { LibraryDocumentRef } from './types';
import type { CachedPhotoMeasurements } from './photoMeasurements';

export function photoMeasurementSourceKey(ref: LibraryDocumentRef): string {
  return JSON.stringify([ref.addedAt, ref.width, ref.height, ref.revisionAtAdd ?? null, ref.source.kind,
    ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null]);
}
export function photoMeasurementFileKey(file: File): string { return JSON.stringify([file.size, file.lastModified, file.type]); }

export function reusablePhotoMeasurements(cache: CachedPhotoMeasurements | undefined, sourceKey: string, fileKey: string): cache is CachedPhotoMeasurements {
  const e = cache?.evidence;
  return cache?.sourceKey === sourceKey && cache.fileKey === fileKey && e?.version === 1
    && Number.isFinite(e.sharpness) && Number.isFinite(e.noise) && Number.isFinite(e.exposure?.mean)
    && Number.isFinite(e.exposure?.median) && Number.isFinite(e.exposure?.highlightsClipped) && Number.isFinite(e.exposure?.shadowsClipped)
    && Number.isFinite(e.colourCast?.strength) && /^[0-9a-f]{16}$/u.test(e.hash);
}

