import type { LibraryDocumentRef, SnapshotFidelity } from '@/lib/library/types';
import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import { isVersionShelfFull } from '@/lib/library/libraryVersionActions';

export interface AskSetStorageTarget {
  readonly ref: LibraryDocumentRef | null;
  readonly backgroundFill: boolean;
  readonly hasOperations: boolean;
}

/** Raw upper bounds avoid promising compression savings before the full-size result exists. Saves use the shared lossless snapshot codec. */
export function askSetStorageFit(targets: readonly AskSetStorageTarget[], fidelity: SnapshotFidelity, availableBytes: number): number {
  let remaining = availableBytes;
  let fits = 0;
  for (const { ref, backgroundFill, hasOperations } of targets) {
    if (!ref) { fits += 1; continue; }
    if (ref.source.kind === 'placeholder' || (ref.source.kind === 'snapshot' && isVersionShelfFull(ref, MAX_DOCUMENT_VERSIONS))) continue;
    const { width, height } = ref;
    if (!width || !height || width < 1 || height < 1) continue;
    // A flattened capture has one composite. Editable captures can also need a new raster;
    // unchanged snapshot sources are shared, and an identical raster/composite is stored once.
    const frames = fidelity === 'flattened' ? 1 : backgroundFill ? (hasOperations ? 2 : 1)
      : ref.source.kind === 'snapshot' ? 1 : 1 + Math.max(1, ref.layerCount ?? 1);
    const required = width * height * 4 * frames + 65_536;
    if (required > remaining) continue;
    remaining -= required;
    fits += 1;
  }
  return fits;
}
