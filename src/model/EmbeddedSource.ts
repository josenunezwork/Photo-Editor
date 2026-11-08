/** Opaque, immutable imported source bytes. These do not grant edit or decode authority. */
export const EMBEDDED_SOURCE_MAX_BYTES = 32 * 1024 * 1024;
export const EMBEDDED_SOURCES_MAX_ASSETS = 1024;
export const EMBEDDED_SOURCES_MAX_BYTES = 64 * 1024 * 1024;
export type DocumentEmbeddedSources = Readonly<Record<string, Blob>>;

export function isEmbeddedSourceId(value: unknown): value is string {
  return typeof value === 'string' && /^embedded-[a-zA-Z0-9-]{1,100}$/.test(value);
}

export function cloneEmbeddedSources(value: DocumentEmbeddedSources | null | undefined): DocumentEmbeddedSources {
  const result: Record<string, Blob> = Object.create(null) as Record<string, Blob>;
  let total = 0;
  if (Object.keys(value ?? {}).length > EMBEDDED_SOURCES_MAX_ASSETS) throw new Error('Too many embedded source assets.');
  for (const [id, blob] of Object.entries(value ?? {})) {
    if (!isEmbeddedSourceId(id) || !(blob instanceof Blob) || blob.size === 0 || blob.size > EMBEDDED_SOURCE_MAX_BYTES) {
      throw new Error('Invalid embedded source asset.');
    }
    total += blob.size;
    if (total > EMBEDDED_SOURCES_MAX_BYTES) throw new Error('Embedded source assets exceed the document limit.');
    result[id] = blob;
  }
  return Object.freeze(result);
}

export function embeddedSourceBytes(value: DocumentEmbeddedSources | null | undefined): number {
  return Object.values(value ?? {}).reduce((sum, blob) => sum + blob.size, 0);
}

export function assertEmbeddedSourceBindings(layers: ReadonlyArray<{ smartObject?: { originalSourceId?: string } }>, sources: DocumentEmbeddedSources): void {
  for (const layer of layers) {
    const id = layer.smartObject?.originalSourceId;
    if (id && !Object.hasOwn(sources, id)) throw new Error('Embedded source binding is missing its asset.');
  }
}
