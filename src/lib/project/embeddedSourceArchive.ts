import { sha256Bytes } from '@/lib/automation/core/digest';
import { isRecord } from '@/lib/guards';
import { cloneEmbeddedSources, EMBEDDED_SOURCE_MAX_BYTES, EMBEDDED_SOURCES_MAX_ASSETS, EMBEDDED_SOURCES_MAX_BYTES, isEmbeddedSourceId, type DocumentEmbeddedSources } from '@/model/EmbeddedSource';
import type { Layer } from '@/model/Layer';

export interface EmbeddedSourceManifest { id: string; size: number; digest: string; asset: string }
export const EMBEDDED_SOURCE_PREFIX = 'embedded-sources/';
const invalid = () => new Error('This .gimpshop file contains invalid or missing embedded source data.');

export function parseEmbeddedSourceManifests(value: unknown): EmbeddedSourceManifest[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > EMBEDDED_SOURCES_MAX_ASSETS) throw invalid();
  const ids = new Set<string>();
  let total = 0;
  return value.map((item: unknown) => {
    if (!isRecord(item) || !isEmbeddedSourceId(item.id) || ids.has(item.id)
      || typeof item.size !== 'number' || !Number.isSafeInteger(item.size) || item.size < 1 || item.size > EMBEDDED_SOURCE_MAX_BYTES
      || typeof item.digest !== 'string' || !/^[a-f0-9]{64}$/.test(item.digest)
      || item.asset !== `${EMBEDDED_SOURCE_PREFIX}${item.id}.bin`) throw invalid();
    ids.add(item.id); total += item.size;
    if (total > EMBEDDED_SOURCES_MAX_BYTES) throw invalid();
    return { id: item.id, size: item.size, digest: item.digest, asset: item.asset };
  });
}

export function validateEmbeddedSourceBindings(layers: readonly Layer[], sources: DocumentEmbeddedSources): void {
  for (const layer of layers) {
    const id = layer.smartObject?.originalSourceId;
    if (id && !Object.hasOwn(sources, id)) throw invalid();
  }
}

export async function encodeEmbeddedSources(sources: DocumentEmbeddedSources): Promise<{ manifests: EmbeddedSourceManifest[]; files: Record<string, Uint8Array> }> {
  const admitted = cloneEmbeddedSources(sources);
  const files: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
  const manifests: EmbeddedSourceManifest[] = [];
  for (const [id, blob] of Object.entries(admitted)) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const asset = `${EMBEDDED_SOURCE_PREFIX}${id}.bin`;
    files[asset] = bytes;
    manifests.push({ id, size: bytes.length, digest: await sha256Bytes(bytes), asset });
  }
  return { files, manifests };
}

export async function decodeEmbeddedSources(entries: readonly EmbeddedSourceManifest[], files: Record<string, Uint8Array>): Promise<DocumentEmbeddedSources> {
  const result: Record<string, Blob> = Object.create(null) as Record<string, Blob>;
  for (const entry of entries) {
    const bytes = files[entry.asset];
    if (!bytes || bytes.length !== entry.size || await sha256Bytes(bytes) !== entry.digest) throw invalid();
    result[entry.id] = new Blob([bytes as BlobPart]);
  }
  return cloneEmbeddedSources(result);
}
