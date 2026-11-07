import { isDeepStrictEqual } from 'node:util';
import { limitedUnzipSync } from '@/lib/platform/archiveLimits';
import { ARCHIVE_LIMITS, parseManifest } from '../archive';
import { demand } from '../../productFeatures/contract';

export function compareArchive(actual: Uint8Array, expected: Uint8Array) {
  const members = limitedUnzipSync(actual, 'working-set project', ARCHIVE_LIMITS);
  const reference = limitedUnzipSync(expected, 'working-set project', ARCHIVE_LIMITS);
  demand(isDeepStrictEqual(Object.keys(members).sort(), Object.keys(reference).sort()), 'archive extra or missing members');
  for (const [path, bytes] of Object.entries(reference)) {
    if (path === 'manifest.json') {
      const a = parseManifest(members[path]!), b = parseManifest(bytes);
      demand(typeof a.savedAt === 'string' && Number.isFinite(Date.parse(a.savedAt)), 'native saved timestamp');
      delete a.savedAt; delete b.savedAt;
      demand(isDeepStrictEqual(a, b), 'archive native sidecars or geometry mismatch');
    } else demand(Buffer.from(members[path]!).equals(Buffer.from(bytes)), 'archive native raster mismatch');
  }
}
