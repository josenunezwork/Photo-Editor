import { sha256Bytes } from '@/lib/automation/core/digest';
import { uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { readFileAiMark } from '@/lib/export/fileAiMark';
import { embedPngExportMetadata, fileMetadata } from '@/lib/export/metadata';
import { preparePixelsInWorker } from '@/lib/automation/generalImage/pixelPreparationClient';
import { assertCollectionSourceCurrent, COLLECTION_DECODE_REVISION, CollectionSourceError, decodeCollectionSource, type CollectionSourceCurrentness, type CollectionSourceFailure } from './collectionSourceDecode';

export interface CollectionSourceIdentity {
  readonly originalSha256: string;
  readonly encodedBytes: number;
  readonly sourcePixelDigest: string;
  readonly width: number;
  readonly height: number;
  readonly decodeRevision: typeof COLLECTION_DECODE_REVISION;
}
export interface CollectionSourceDescriptor {
  readonly memberId: string;
  readonly ordinal: number;
  readonly sourceIdentity: CollectionSourceIdentity;
}
export type CollectionCensusEntry = Readonly<{ memberId: string; ordinal: number; name: string } & (
  { status: 'ready'; descriptor: CollectionSourceDescriptor } |
  { status: 'duplicate'; descriptor: CollectionSourceDescriptor; duplicateOf: string } |
  { status: 'failed'; reason: CollectionSourceFailure; originalSha256: string | null; encodedBytes: number }
)>;
export interface CollectionSelectedSource { readonly memberId: string; readonly ordinal: number; readonly file: File; readonly read?: () => Promise<File> }
export interface CollectionStagedSource { readonly descriptor: CollectionSourceDescriptor; readonly pngBlob: Blob; release(): void }
export class CollectionSourceRequiredError extends Error {
  constructor(readonly memberId: string) { super('source-required'); this.name = 'CollectionSourceRequiredError'; }
}
class CollectionInspectionError extends Error {
  constructor(readonly originalSha256: string, readonly reason: CollectionSourceFailure) { super(reason); }
}
/** Photos inspected at once during a census; each holds one decoded raster until its digest is taken. */
const CENSUS_CONCURRENCY = 4;
function sameIdentity(left: CollectionSourceIdentity, right: CollectionSourceIdentity): boolean {
  return left.originalSha256 === right.originalSha256 && left.encodedBytes === right.encodedBytes && left.sourcePixelDigest === right.sourcePixelDigest && left.width === right.width && left.height === right.height && left.decodeRevision === right.decodeRevision;
}

/** Private browser capabilities; no File, reader or label enters the staging descriptor. */
export class CollectionSourceRegistry {
  readonly #sources = new Map<string, CollectionSelectedSource>();
  #busy = false;
  readonly #staging = new Set<string>();
  #generation = 0;
  #stagedPixels = 0;
  #stagedCount = 0;

  has(memberId: string): boolean { return this.#sources.has(memberId); }
  /** A source handoff observes attachment identity without receiving its File or reader capability. */
  captureCurrentness(memberId: string): () => boolean {
    const reference = this.#sources.has(memberId) ? new WeakRef(this.#sources.get(memberId)!) : null;
    const generation = this.#generation;
    return () => { const source = reference?.deref(); return source !== undefined && generation === this.#generation && this.#sources.get(memberId) === source; };
  }
  clear(): void { this.#generation += 1; this.#sources.clear(); }
  remove(memberId: string): void { this.#sources.delete(memberId); }

  async #exclusive<T>(options: CollectionSourceCurrentness, operation: (current: CollectionSourceCurrentness) => Promise<T>): Promise<T> {
    if (this.#busy || this.#staging.size > 0) throw new Error('source-registry-busy');
    this.#busy = true;
    const generation = this.#generation;
    const current = { signal: options.signal, isCurrent: () => generation === this.#generation && options.isCurrent() };
    try { assertCollectionSourceCurrent(current); return await operation(current); }
    finally { this.#busy = false; }
  }

  async #inspect(source: CollectionSelectedSource, current: CollectionSourceCurrentness): Promise<{ identity: CollectionSourceIdentity; pixels: Awaited<ReturnType<typeof decodeCollectionSource>>; aiMade?: ReturnType<typeof readFileAiMark> }> {
    const file = source.read ? await source.read() : source.file;
    assertCollectionSourceCurrent(current);
    if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > 32 * 1024 * 1024) throw new CollectionSourceError('file-size');
    const bytes = new Uint8Array(await file.arrayBuffer());
    assertCollectionSourceCurrent(current);
    const aiMade = readFileAiMark(bytes);
    const originalSha256 = await sha256Bytes(bytes);
    assertCollectionSourceCurrent(current);
    const snapshot = new Blob([uint8ArrayToArrayBuffer(bytes)], { type: file.type });
    let pixels: Awaited<ReturnType<typeof decodeCollectionSource>>;
    try { pixels = await decodeCollectionSource(snapshot, current); }
    catch (error) { assertCollectionSourceCurrent(current); throw new CollectionInspectionError(originalSha256, error instanceof CollectionSourceError ? error.reason : 'decode'); }
    let transferred = false;
    try {
      assertCollectionSourceCurrent(current);
      const sourcePixelDigest = await sha256Bytes(pixels.data);
      assertCollectionSourceCurrent(current);
      transferred = true;
      return { identity: Object.freeze({ originalSha256, encodedBytes: bytes.byteLength, sourcePixelDigest, width: pixels.width, height: pixels.height, decodeRevision: COLLECTION_DECODE_REVISION }), pixels, ...(aiMade ? { aiMade } : {}) };
    } finally { if (!transferred) pixels.data.fill(0); }
  }

  /** A complete inert census; unsuccessful and duplicate selections retain their host identities. */
  async census(sources: readonly CollectionSelectedSource[], options: CollectionSourceCurrentness & { readonly onProgress?: (entry: CollectionCensusEntry, completed: number, total: number) => void }): Promise<readonly CollectionCensusEntry[]> {
    if (sources.length < 1 || sources.length > 500 || this.#sources.size !== 0) throw new Error('collection-source-count');
    const selected = sources.map(source => Object.freeze({ ...source }));
    if (new Set(selected.map(source => source.memberId)).size !== selected.length || new Set(selected.map(source => source.ordinal)).size !== selected.length || selected.some(source => !source.memberId || source.memberId.length > 240 || !Number.isSafeInteger(source.ordinal) || source.ordinal < 0)) throw new Error('collection-source-identity');
    return this.#exclusive(options, async current => {
      const entries: CollectionCensusEntry[] = [];
      const seen = new Map<string, string>();
      const attached = new Map<string, CollectionSelectedSource>();
      let metadataBytes = 2;
      const inspected: Array<{ identity: CollectionSourceIdentity } | { error: unknown } | undefined> = new Array(selected.length);
      let next = 0;
      let drained = 0;
      let stopped = false;
      let failure = null as { error: unknown } | null;
      const fail = (error: unknown) => { stopped = true; failure ??= { error }; };
      /** Entries are folded strictly in selection order, so duplicates and progress match the serial census. */
      const drain = () => {
        while (!stopped && inspected[drained] !== undefined) {
          const source = selected[drained]!;
          const result = inspected[drained]!;
          inspected[drained] = undefined;
          drained += 1;
          try {
            assertCollectionSourceCurrent(current);
            const base = { memberId: source.memberId, ordinal: source.ordinal, name: source.file.name.slice(0, 240) };
            let entry: CollectionCensusEntry;
            if ('identity' in result) {
              const identity = result.identity;
              const descriptor = Object.freeze({ memberId: source.memberId, ordinal: source.ordinal, sourceIdentity: identity });
              const key = JSON.stringify([identity.width, identity.height, identity.decodeRevision, identity.sourcePixelDigest]);
              const duplicateOf = seen.get(key);
              entry = Object.freeze(duplicateOf === undefined ? { ...base, status: 'ready', descriptor } : { ...base, status: 'duplicate', descriptor, duplicateOf });
              if (duplicateOf === undefined) seen.set(key, source.memberId);
              attached.set(source.memberId, source);
            } else {
              const error = result.error;
              entry = Object.freeze({ ...base, status: 'failed', reason: error instanceof CollectionSourceError || error instanceof CollectionInspectionError ? error.reason : 'decode', originalSha256: error instanceof CollectionInspectionError ? error.originalSha256 : null, encodedBytes: source.file.size });
            }
            entries.push(entry);
            metadataBytes += new TextEncoder().encode(JSON.stringify(entry)).byteLength + (entries.length > 1 ? 1 : 0);
            if (metadataBytes > 4 * 1024 * 1024) throw new Error('collection-metadata-limit');
            options.onProgress?.(entry, entries.length, selected.length);
            assertCollectionSourceCurrent(current);
          } catch (error) { fail(error); }
        }
      };
      const runner = async () => {
        while (!stopped) {
          const index = next++;
          if (index >= selected.length) return;
          try {
            assertCollectionSourceCurrent(current);
            const { identity } = await this.#inspect(selected[index]!, current);
            inspected[index] = { identity };
          } catch (error) {
            // An abort or a superseded registry ends the census; any other failure is that photo's own entry.
            try { assertCollectionSourceCurrent(current); } catch (abort) { fail(abort); return; }
            inspected[index] = { error };
          }
          drain();
        }
      };
      await Promise.all(Array.from({ length: Math.min(CENSUS_CONCURRENCY, selected.length) }, runner));
      if (failure) throw failure.error;
      for (const [id, source] of attached) this.#sources.set(id, source);
      return Object.freeze(entries);
    });
  }

  /** Reselection proves exact bytes and decoded identity, never names or timestamps. */
  async reattach(source: CollectionSelectedSource, expected: CollectionSourceDescriptor, options: CollectionSourceCurrentness): Promise<void> {
    source = Object.freeze({ ...source });
    expected = Object.freeze({ ...expected, sourceIdentity: Object.freeze({ ...expected.sourceIdentity }) });
    return this.#exclusive(options, async current => {
      if (this.has(expected.memberId)) throw new Error('collection-source-already-attached');
      if (source.memberId !== expected.memberId || source.ordinal !== expected.ordinal || this.#sources.size >= 500 && !this.has(source.memberId)) throw new CollectionSourceRequiredError(expected.memberId);
      const { identity } = await this.#inspect(source, current);
      assertCollectionSourceCurrent(current);
      if (!sameIdentity(identity, expected.sourceIdentity)) throw new CollectionSourceRequiredError(expected.memberId);
      this.#sources.set(source.memberId, source);
    });
  }

  /** Matches explicit reselections one-to-one by exact source identity, independent of labels and order. */
  async reattachCensus(files: readonly File[], expected: readonly CollectionSourceDescriptor[], options: CollectionSourceCurrentness): Promise<readonly Readonly<{ memberId: string; status: 'restored' | 'source-required' }>[]> {
    if (files.length > 500 || expected.length > 500 || new Set(expected.map(member => member.memberId)).size !== expected.length) throw new Error('collection-source-count');
    const selected = [...files];
    const descriptors = expected.map(member => Object.freeze({ ...member, sourceIdentity: Object.freeze({ ...member.sourceIdentity }) }));
    return this.#exclusive(options, async current => {
      const restored = new Map<string, CollectionSelectedSource>();
      for (const file of selected) {
        assertCollectionSourceCurrent(current);
        let identity: CollectionSourceIdentity;
        try {
          const inspected = await this.#inspect({ memberId: '', ordinal: 0, file }, current);
          identity = inspected.identity;
        } catch {
          assertCollectionSourceCurrent(current);
          continue;
        }
        assertCollectionSourceCurrent(current);
        const matched = descriptors.find(member => !this.has(member.memberId) && !restored.has(member.memberId) && sameIdentity(identity, member.sourceIdentity));
        if (matched) restored.set(matched.memberId, Object.freeze({ memberId: matched.memberId, ordinal: matched.ordinal, file }));
      }
      assertCollectionSourceCurrent(current);
      const combinedIds = new Set([...this.#sources.keys(), ...restored.keys()]);
      if (combinedIds.size > 500) throw new Error('collection-source-count');
      for (const [id, source] of restored) this.#sources.set(id, source);
      return Object.freeze(descriptors.map(member => Object.freeze({ memberId: member.memberId, status: this.has(member.memberId) ? 'restored' as const : 'source-required' as const })));
    });
  }

  /** Transfers one freshly verified straight-RGBA buffer; the sheet renderer clears it after its cell. */
  async readSamplePixels(expected: CollectionSourceDescriptor, options: CollectionSourceCurrentness): Promise<Uint8Array> {
    expected = Object.freeze({ ...expected, sourceIdentity: Object.freeze({ ...expected.sourceIdentity }) });
    return this.#exclusive(options, async current => {
      const source = this.#sources.get(expected.memberId);
      if (!source || source.ordinal !== expected.ordinal) throw new CollectionSourceRequiredError(expected.memberId);
      if (this.#stagedCount !== 0) throw new Error('collection-staging-limit');
      let pixels: Uint8Array | null = null;
      let transferred = false;
      try {
        const inspected = await this.#inspect(source, current);
        pixels = inspected.pixels.data;
        assertCollectionSourceCurrent(current);
        if (!sameIdentity(inspected.identity, expected.sourceIdentity)) throw new CollectionSourceRequiredError(expected.memberId);
        transferred = true;
        return pixels;
      } catch (error) {
        assertCollectionSourceCurrent(current);
        this.#sources.delete(expected.memberId);
        if (error instanceof CollectionSourceRequiredError) throw error;
        throw new CollectionSourceRequiredError(expected.memberId);
      } finally { if (!transferred) pixels?.fill(0); }
    });
  }

  async stage(memberId: string, expected: CollectionSourceDescriptor, options: CollectionSourceCurrentness): Promise<CollectionStagedSource> {
    expected = Object.freeze({ ...expected, sourceIdentity: Object.freeze({ ...expected.sourceIdentity }) });
    if (this.#busy || this.#staging.has(memberId)) throw new Error('source-registry-busy');
    const source = this.#sources.get(memberId);
    if (!source || memberId !== expected.memberId || source.ordinal !== expected.ordinal) throw new CollectionSourceRequiredError(memberId);
    const count = expected.sourceIdentity.width * expected.sourceIdentity.height;
    if (!Number.isSafeInteger(count) || count < 1 || count > 2_000_000 || this.#stagedCount >= 12 || this.#stagedPixels + count > 12_000_000) throw new Error('collection-staging-limit');
    const generation = this.#generation;
    const current = { signal: options.signal, isCurrent: () => generation === this.#generation && this.#sources.get(memberId) === source && options.isCurrent() };
    this.#staging.add(memberId);
    this.#stagedPixels += count;
    this.#stagedCount += 1;
    let retained = false;
    try {
      assertCollectionSourceCurrent(current);
      const { identity, pixels, aiMade } = await this.#inspect(source, current);
      assertCollectionSourceCurrent(current);
      if (!sameIdentity(identity, expected.sourceIdentity)) throw new CollectionSourceRequiredError(memberId);
      let png: Uint8Array;
      try { png = await preparePixelsInWorker({ kind: 'collectionEncodePng', width: pixels.width, height: pixels.height, rgba: pixels.data }, [pixels.data.buffer]); }
      finally { pixels.data.fill(0); }
      if (aiMade) png = embedPngExportMetadata(png, fileMetadata(undefined, aiMade));
      assertCollectionSourceCurrent(current);
      let held: Blob | null = new Blob([uint8ArrayToArrayBuffer(png)], { type: 'image/png' });
      retained = true;
      return Object.freeze({ descriptor: expected, get pngBlob() { if (!held) throw new Error('source-stage-released'); return held; }, release: () => {
        if (held) { held = null; this.#stagedPixels -= count; this.#stagedCount -= 1; }
      } });
    } catch (error) {
      assertCollectionSourceCurrent(current);
      this.#sources.delete(memberId);
      if (error instanceof CollectionSourceRequiredError) throw error;
      throw new CollectionSourceRequiredError(memberId);
    } finally {
      this.#staging.delete(memberId);
      if (!retained) { this.#stagedPixels -= count; this.#stagedCount -= 1; }
    }
  }
}
