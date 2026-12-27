import type { SubjectCutoutGrid } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutGrid';
import type { ColorProfileSummary } from '@/lib/image/documentColorSettings';
import type { CutoutDetailMask } from '@/lib/marketplace/cutoutDetails';
import type { StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import type { SourceObjectEnvelope } from '@/lib/marketplace/qualification';
import type { SourceSubjectEvidence } from '@/lib/marketplace/subject';
import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import type { LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';

export interface CachedRenderAnalysis {
  readonly width: number;
  readonly height: number;
  readonly colorProfile: ColorProfileSummary;
  readonly cutoutMethod: SubjectCutoutMethod | 'alpha-input' | 'none';
  readonly seed: Uint8Array | null;
  readonly seedGrid: SubjectCutoutGrid | null;
  readonly details: CutoutDetailMask | null;
  readonly sweep: StudioSweepField | null;
  readonly sourceEnvelope: SourceObjectEnvelope | null;
  readonly segmentationStatus: 'ok' | 'uncertain';
  readonly segmentationReason: string | null;
  readonly holdReason?: typeof LIFESTYLE_SOURCE_HOLD;
  readonly sourceBorderContact: number;
  readonly subjectContrast: SourceSubjectEvidence['contrast'];
}

const MIB = 1024 ** 2;
const DEFAULT_MAX_BYTES = 768 * MIB;
const textEncoder = new TextEncoder();
export const ANALYSIS_CACHE_ENV_VAR = 'GIMPSHOP_CATALOGUE_ANALYSIS_CACHE_MB';

export function resolveAnalysisCacheMaxBytes(mib?: string): number {
  if (!mib?.trim()) return DEFAULT_MAX_BYTES;
  const bytes = Math.floor(Number(mib) * MIB);
  return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : DEFAULT_MAX_BYTES;
}

type AnalysisArray = Uint8Array | Int16Array | Int32Array | Float64Array;
type SweepArrayKey = 'grid' | 'x0T' | 'x1T' | 'fxT' | 'y0T' | 'y1T' | 'fyT' | 'cleanSweep' | 'sweepShadow';
type SweepLayout = Omit<StudioSweepField, SweepArrayKey> & Record<SweepArrayKey, number>;

interface AnalysisLayout extends Omit<CachedRenderAnalysis, 'seed' | 'details' | 'sweep'> {
  seed: number | null;
  details: Omit<CutoutDetailMask, 'alpha'> & { alpha: number } | null;
  sweep: SweepLayout | null;
}

interface PackedAnalysis {
  readonly layout: AnalysisLayout;
  readonly payload: Uint8Array<ArrayBuffer>;
  readonly payloadRawBytes: number;
  readonly compressedBytes: number;
  readonly rawBytes: number;
}

function bytesOf(array: AnalysisArray): Uint8Array<ArrayBuffer> {
  const { buffer, byteOffset, byteLength } = array;
  return buffer instanceof ArrayBuffer
    ? new Uint8Array(buffer, byteOffset, byteLength)
    : new Uint8Array(new Uint8Array(buffer, byteOffset, byteLength));
}

function byteStream(parts: readonly Uint8Array<ArrayBuffer>[]): ReadableStream<Uint8Array<ArrayBuffer>> {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index === parts.length) controller.close();
      else controller.enqueue(parts[index++]!);
    },
  });
}

export async function packCachedAnalysis(analysis: CachedRenderAnalysis): Promise<PackedAnalysis> {
  const { seed, details, sweep, ...meta } = analysis;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  function add(array: AnalysisArray): number {
    parts.push(bytesOf(array));
    return array.length;
  }

  // The codec records element counts in the same order that unpack allocates the typed arrays.
  const layout: AnalysisLayout = structuredClone({
    ...meta,
    seed: seed === null ? null : add(seed),
    details: details && { ...details, alpha: add(details.alpha) },
    sweep: sweep && {
      ...sweep,
      grid: add(sweep.grid),
      x0T: add(sweep.x0T),
      x1T: add(sweep.x1T),
      fxT: add(sweep.fxT),
      y0T: add(sweep.y0T),
      y1T: add(sweep.y1T),
      fyT: add(sweep.fyT),
      cleanSweep: add(sweep.cleanSweep),
      sweepShadow: add(sweep.sweepShadow),
    },
  });
  const payloadRawBytes = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const payload = payloadRawBytes === 0 ? new Uint8Array(0)
    : new Uint8Array(await new Response(byteStream(parts).pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  // Metadata carries a byte charge even when there is no compressed payload.
  const metadataBytes = Math.max(256, textEncoder.encode(JSON.stringify(layout)).byteLength);
  return {
    layout, payload, payloadRawBytes,
    compressedBytes: metadataBytes + payload.byteLength, rawBytes: metadataBytes + payloadRawBytes,
  };
}

export async function unpackCachedAnalysis(packed: PackedAnalysis): Promise<CachedRenderAnalysis> {
  const { seed, details, sweep, ...meta } = structuredClone(packed.layout);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  function allocate<T extends AnalysisArray>(Ctor: new (length: number) => T, length: number): T {
    const array = new Ctor(length);
    if (length > 0) parts.push(bytesOf(array));
    return array;
  }

  const analysis: CachedRenderAnalysis = {
    ...meta,
    seed: seed === null ? null : allocate(Uint8Array, seed),
    details: details && { ...details, alpha: allocate(Int16Array, details.alpha) },
    sweep: sweep && {
      ...sweep,
      grid: allocate(Float64Array, sweep.grid),
      x0T: allocate(Int32Array, sweep.x0T),
      x1T: allocate(Int32Array, sweep.x1T),
      fxT: allocate(Float64Array, sweep.fxT),
      y0T: allocate(Int32Array, sweep.y0T),
      y1T: allocate(Int32Array, sweep.y1T),
      fyT: allocate(Float64Array, sweep.fyT),
      cleanSweep: allocate(Uint8Array, sweep.cleanSweep),
      sweepShadow: allocate(Uint8Array, sweep.sweepShadow),
    },
  };

  // Scatter into the final buffers. A concatenated payload could misalign the Float64Array fields
  // and would keep a second uncompressed copy of the matte alive during render.
  let partIndex = 0;
  let partOffset = 0;
  if (packed.payload.byteLength > 0) {
    await byteStream([packed.payload]).pipeThrough(new DecompressionStream('deflate-raw')).pipeTo(new WritableStream({
      write(chunk) {
        let offset = 0;
        while (offset < chunk.byteLength) {
          const part = parts[partIndex];
          if (!part) throw new Error('Catalogue analysis decompressed past its recorded length');
          const count = Math.min(part.byteLength - partOffset, chunk.byteLength - offset);
          part.set(chunk.subarray(offset, offset + count), partOffset);
          offset += count;
          partOffset += count;
          if (partOffset === part.byteLength) {
            partIndex++;
            partOffset = 0;
          }
        }
      },
    }));
  }
  if (partIndex !== parts.length) throw new Error('Catalogue analysis was truncated');
  return analysis;
}

interface CacheEntry {
  readonly packed: PackedAnalysis;
  // A render without a preceding analyze can still be reused by a later duplicate.
  remainingRenders: number | null;
}

export function createAnalysisCache(initialMaxBytes: number) {
  const entries = new Map<string, CacheEntry>();
  let maxBytes = initialMaxBytes;
  let compressedBytes = 0;
  let rawBytes = 0;
  let generation = 0;
  const counts = {
    hits: 0, misses: 0, evicted: 0, refused: 0, stored: 0, peakEntries: 0, peakCompressedBytes: 0,
    totalStoredCompressedBytes: 0, totalStoredRawBytes: 0, maxStoredCompressedBytes: 0,
  };

  function remove(key: string) {
    const entry = entries.get(key);
    if (!entry) return;
    entries.delete(key);
    compressedBytes -= entry.packed.compressedBytes;
    rawBytes -= entry.packed.rawBytes;
  }

  function makeRoom(bytes: number) {
    while (compressedBytes + bytes > maxBytes) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      remove(oldest);
      counts.evicted++;
    }
  }

  function refuse(key: string): false {
    remove(key);
    counts.refused++;
    return false;
  }

  return {
    async put(key: string, value: CachedRenderAnalysis, expectedRender = true): Promise<boolean> {
      if (maxBytes === 0) return refuse(key);
      const started = generation;
      let packed: PackedAnalysis;
      try {
        packed = await packCachedAnalysis(value);
      } catch {
        // A codec failure is recoverable through the ordinary analysis path.
        return generation === started ? refuse(key) : false;
      }
      if (generation !== started) return false;
      if (packed.compressedBytes > maxBytes) return refuse(key);
      const previous = entries.get(key)?.remainingRenders ?? null;
      const remainingRenders = expectedRender ? (previous ?? 0) + 1 : previous;
      remove(key);
      makeRoom(packed.compressedBytes);
      entries.set(key, { packed, remainingRenders });
      compressedBytes += packed.compressedBytes;
      rawBytes += packed.rawBytes;
      counts.stored++;
      counts.totalStoredCompressedBytes += packed.compressedBytes;
      counts.totalStoredRawBytes += packed.rawBytes;
      counts.maxStoredCompressedBytes = Math.max(counts.maxStoredCompressedBytes, packed.compressedBytes);
      counts.peakCompressedBytes = Math.max(counts.peakCompressedBytes, compressedBytes);
      counts.peakEntries = Math.max(counts.peakEntries, entries.size);
      return true;
    },

    async take(key: string, size: { width: number; height: number }): Promise<CachedRenderAnalysis | null> {
      const entry = entries.get(key);
      if (!entry || entry.packed.layout.width !== size.width || entry.packed.layout.height !== size.height) {
        remove(key);
        counts.misses++;
        return null;
      }

      if (entry.remainingRenders !== null) entry.remainingRenders--;
      if (entry.remainingRenders === 0) remove(key);
      else {
        entries.delete(key);
        entries.set(key, entry);
      }

      try {
        const value = await unpackCachedAnalysis(entry.packed);
        counts.hits++;
        return value;
      } catch {
        if (entries.get(key) === entry) remove(key);
        counts.misses++;
        return null;
      }
    },

    setMaxBytes(bytes: number) {
      maxBytes = bytes;
      makeRoom(0);
    },

    clear() {
      generation++;
      entries.clear();
      compressedBytes = 0;
      rawBytes = 0;
    },

    stats() {
      return { ...counts, maxBytes, compressedBytes, rawBytes, entries: entries.size };
    },
  };
}
