import type { PhotoshopEmbeddedSourceProof } from './photoshopEmbeddedSourceEnvelope';
import type { LinkedFile } from 'ag-psd';
import { EMBEDDED_SOURCE_MAX_BYTES, EMBEDDED_SOURCES_MAX_ASSETS, EMBEDDED_SOURCES_MAX_BYTES } from '@/model/EmbeddedSource';
import { createId } from '@/model/Layer';

export interface PhotoshopSourceRegistry {
  assets: Record<string, Blob>;
  bind(id: string | undefined): { originalSourceId?: string; loss?: string };
}

/** Bind only unique embedded records; external paths are never inspected or loaded. */
export function photoshopSourceRegistry(files: readonly LinkedFile[], reserve: (bytes: number) => boolean, input?: Uint8Array, proofs?: ReadonlyMap<string, PhotoshopEmbeddedSourceProof | null>): PhotoshopSourceRegistry {
  const byId = new Map<string, LinkedFile[]>();
  for (const file of files) {
    const rows = byId.get(file.id) ?? [];
    rows.push(file);
    byId.set(file.id, rows);
  }
  const assets: Record<string, Blob> = Object.create(null) as Record<string, Blob>;
  const bound = new Map<string, string>();
  let total = 0;
  return {
    assets,
    bind(id) {
      if (!id) return { loss: 'the placed source ID is missing' };
      const rows = byId.get(id);
      if (!rows?.length) return { loss: 'no embedded source matches its ID' };
      if (rows.length !== 1) return { loss: 'the source ID matches multiple records' };
      const previous = bound.get(id);
      if (previous) return { originalSourceId: previous };
      const file = rows[0]!;
      if (file.linkedFile) return { loss: 'the source is externally linked' };
      const data = file.data;
      if (!data?.byteLength) return { loss: 'the embedded source bytes are missing' };
      if (input) {
        const proof = proofs?.get(id);
        if (!proof || data.buffer !== input.buffer || data.byteOffset !== input.byteOffset + proof.offset || data.byteLength !== proof.length) return { loss: 'the embedded source record could not be verified' };
      }
      if (bound.size >= EMBEDDED_SOURCES_MAX_ASSETS || data.byteLength > EMBEDDED_SOURCE_MAX_BYTES || total + data.byteLength > EMBEDDED_SOURCES_MAX_BYTES || !reserve(data.byteLength)) {
        return { loss: 'the embedded source exceeds the local memory or retention limit' };
      }
      const originalSourceId = createId('embedded');
      assets[originalSourceId] = new Blob([data as BlobPart]);
      total += data.byteLength;
      bound.set(id, originalSourceId);
      return { originalSourceId };
    },
  };
}
