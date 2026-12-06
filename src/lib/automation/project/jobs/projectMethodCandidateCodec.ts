import type { ProjectMethodCandidateRecord } from './projectMethodTypes';

/**
 * Stored shape of a detached method candidate (docs/adr/draft-pn2-compact-candidates.md). Every pixel plane is
 * lossless raw-deflate bytes plus its raw byte length; every other field stays where the record keeps it, so the
 * key, receipt and payload digest are read without decompressing. A row without `encoding` is the original raw
 * shape and decodes as itself; never rewrite or recompute such a row.
 */
export const COMPACT_CANDIDATE_ENCODING = 'compact-v1' as const;

export interface CompactCandidatePlane {
  readonly deflateRaw: Uint8Array;
  readonly byteLength: number;
}

type Candidate = ProjectMethodCandidateRecord['candidate'];
type StoredCandidateFields = Omit<Candidate, 'source' | 'mask' | 'shadowAlpha' | 'logo' | 'preview' | 'deferredRaster'> & {
  readonly source: Omit<Candidate['source'], 'rgba'> & { readonly rgba: CompactCandidatePlane };
  readonly mask: CompactCandidatePlane;
  readonly shadowAlpha: CompactCandidatePlane | null;
  readonly logo?: Omit<NonNullable<Candidate['logo']>, 'rgba'> & { readonly rgba: CompactCandidatePlane };
  readonly preview: Omit<Candidate['preview'], 'rgba'> & { readonly rgba: CompactCandidatePlane };
  readonly deferredRaster?: Omit<NonNullable<Candidate['deferredRaster']>, 'cleanedRgba'> & { readonly cleanedRgba?: CompactCandidatePlane };
};

export interface CompactStoredCandidate extends Omit<ProjectMethodCandidateRecord, 'candidate' | 'nativePixels'> {
  readonly encoding: typeof COMPACT_CANDIDATE_ENCODING;
  readonly candidate: StoredCandidateFields;
  readonly nativePixels: { readonly foreground: CompactCandidatePlane; readonly alpha: CompactCandidatePlane } | null;
}

export interface EncodedStoredCandidate {
  readonly row: CompactStoredCandidate;
  /** Bytes the pixel planes occupy in the row; the draft-store accounting counts this, not the raw size. */
  readonly storedBytes: number;
}

async function drain(readable: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array | null> {
  const reader = readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    // A plane larger than its recorded length is corrupt; stop before it can grow without bound.
    if (total > limit) { await reader.cancel().catch(() => undefined); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

async function pipe(bytes: Uint8Array, transform: CompressionStream | DecompressionStream, limit: number): Promise<Uint8Array | null> {
  const writer = transform.writable.getWriter();
  // Writing and reading run together: awaiting the write first would deadlock on backpressure.
  void writer.write(bytes as Uint8Array<ArrayBuffer>).catch(() => undefined);
  void writer.close().catch(() => undefined);
  return drain(transform.readable, limit);
}

async function encodePlane(plane: Uint8Array | Float32Array): Promise<CompactCandidatePlane> {
  const raw = new Uint8Array(plane.buffer, plane.byteOffset, plane.byteLength);
  const deflateRaw = await pipe(raw, new CompressionStream('deflate-raw'), Number.MAX_SAFE_INTEGER);
  if (!deflateRaw) throw new Error('Could not compress a prepared result.');
  return { deflateRaw, byteLength: raw.byteLength };
}

async function decodeBytes(plane: unknown): Promise<Uint8Array | null> {
  if (!plane || typeof plane !== 'object') return null;
  const { deflateRaw, byteLength } = plane as Partial<CompactCandidatePlane>;
  if (!(deflateRaw instanceof Uint8Array) || !Number.isSafeInteger(byteLength) || byteLength! < 0) return null;
  const raw = await pipe(deflateRaw, new DecompressionStream('deflate-raw'), byteLength!);
  return raw && raw.byteLength === byteLength ? raw : null;
}

/** Swaps the cleaned plane of a deferred raster; a raster without one keeps no `cleanedRgba` key. */
function withCleaned<R extends { readonly cleanedRgba?: unknown }, P>(raster: R, cleaned: P | null): Omit<R, 'cleanedRgba'> & { readonly cleanedRgba?: P } {
  const { cleanedRgba: _previous, ...rest } = raster;
  return { ...rest, ...(cleaned ? { cleanedRgba: cleaned } : {}) };
}

const planeBytes = (plane: CompactCandidatePlane | null | undefined) => plane?.deflateRaw.byteLength ?? 0;

/** Compresses every pixel plane of a validated record. Runs outside any IndexedDB transaction: it awaits streams. */
export async function encodeStoredCandidate(record: ProjectMethodCandidateRecord): Promise<EncodedStoredCandidate> {
  const { logo, deferredRaster, ...c } = record.candidate;
  const cleanedRgba = deferredRaster?.cleanedRgba;
  const [sourceRgba, mask, shadowAlpha, logoRgba, previewRgba, cleaned, foreground, alpha] = await Promise.all([
    encodePlane(c.source.rgba), encodePlane(c.mask), c.shadowAlpha ? encodePlane(c.shadowAlpha) : null,
    logo ? encodePlane(logo.rgba) : null, encodePlane(c.preview.rgba), cleanedRgba ? encodePlane(cleanedRgba) : null,
    record.nativePixels ? encodePlane(record.nativePixels.foreground) : null,
    record.nativePixels ? encodePlane(record.nativePixels.alpha) : null,
  ]);
  const candidate: StoredCandidateFields = {
    ...c,
    source: { ...c.source, rgba: sourceRgba },
    mask,
    shadowAlpha,
    ...(logo ? { logo: { ...logo, rgba: logoRgba! } } : {}),
    preview: { ...c.preview, rgba: previewRgba },
    ...(deferredRaster ? { deferredRaster: withCleaned(deferredRaster, cleaned) } : {}),
  };
  const row: CompactStoredCandidate = {
    ...record,
    encoding: COMPACT_CANDIDATE_ENCODING,
    candidate,
    nativePixels: foreground && alpha ? { foreground, alpha } : null,
  };
  const storedBytes = planeBytes(sourceRgba) + planeBytes(mask) + planeBytes(shadowAlpha) + planeBytes(logoRgba)
    + planeBytes(previewRgba) + planeBytes(cleaned) + planeBytes(foreground) + planeBytes(alpha);
  return { row, storedBytes };
}

/**
 * Returns the raw record for a stored row: a legacy row as itself, a compact row decompressed with every plane's raw
 * length verified. Any unreadable plane yields null, which callers treat as an unreadable candidate; nothing throws.
 */
export async function decodeStoredCandidate(row: unknown): Promise<ProjectMethodCandidateRecord | null> {
  if (!row || typeof row !== 'object') return null;
  const encoding = (row as { encoding?: unknown }).encoding;
  if (encoding === undefined) return row as ProjectMethodCandidateRecord;
  if (encoding !== COMPACT_CANDIDATE_ENCODING) return null;
  try {
    const { encoding: _encoding, candidate: storedCandidate, nativePixels: storedNative, ...rest } = row as CompactStoredCandidate;
    if (!storedCandidate || typeof storedCandidate !== 'object' || !storedCandidate.source || !storedCandidate.preview) return null;
    const { logo: storedLogo, deferredRaster: storedRaster, ...stored } = storedCandidate;
    const storedCleaned = storedRaster?.cleanedRgba;
    const [sourceRgba, mask, shadowAlpha, logoRgba, previewRgba, cleaned, foreground, alphaBytes] = await Promise.all([
      decodeBytes(stored.source.rgba), decodeBytes(stored.mask), stored.shadowAlpha ? decodeBytes(stored.shadowAlpha) : null,
      storedLogo ? decodeBytes(storedLogo.rgba) : null, decodeBytes(stored.preview.rgba),
      storedCleaned ? decodeBytes(storedCleaned) : null,
      storedNative ? decodeBytes(storedNative.foreground) : null, storedNative ? decodeBytes(storedNative.alpha) : null,
    ]);
    if (!sourceRgba || !mask || !previewRgba || (stored.shadowAlpha && !shadowAlpha) || (storedLogo && !logoRgba)
      || (storedCleaned && !cleaned) || (storedNative && (!foreground || !alphaBytes || alphaBytes.byteLength % 4 !== 0))) return null;
    const candidate: Candidate = {
      ...stored,
      source: { ...stored.source, rgba: sourceRgba },
      mask,
      shadowAlpha,
      ...(storedLogo ? { logo: { ...storedLogo, rgba: logoRgba! } } : {}),
      preview: { ...stored.preview, rgba: previewRgba },
      ...(storedRaster ? { deferredRaster: withCleaned(storedRaster, cleaned) } : {}),
    };
    return {
      ...rest,
      candidate,
      nativePixels: storedNative ? { foreground: foreground!, alpha: new Float32Array(alphaBytes!.buffer, alphaBytes!.byteOffset, alphaBytes!.byteLength / 4) } : null,
    };
  } catch {
    return null;
  }
}
