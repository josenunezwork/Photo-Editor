import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import type { ProjectMethodCandidateRecord } from './projectMethodTypes';

/**
 * Stored shape of a detached method candidate (docs/adr/0197-prepared-results-are-stored-compressed.md). Every pixel plane is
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

/** Input is fed in slices this size so no single stream write is a long main-thread task. */
const FEED_CHUNK_BYTES = 1 << 20;
/** No plane of a real photo comes near this; it bounds a row whose own sizes are missing or absurd. */
const MAX_PLANE_BYTES = 1 << 30;

const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export interface EncodeStoredCandidateOptions {
  /**
   * Wait for a timer after each input slice (default true) so no stream write is a long main-thread task. A worker
   * passes false: there the wait only idles (nested timers clamp to about 4 ms per MiB) and nothing needs the thread.
   */
  readonly yieldBetweenSlices?: boolean;
}

async function feed(bytes: Uint8Array, transform: CompressionStream | DecompressionStream, yieldBetweenSlices = true): Promise<void> {
  const writer = transform.writable.getWriter();
  try {
    for (let offset = 0; offset < bytes.byteLength; offset += FEED_CHUNK_BYTES) {
      await writer.ready;
      // Not awaiting the write itself: it settles when the reader takes the data, and the reader runs alongside.
      void writer.write(bytes.subarray(offset, Math.min(offset + FEED_CHUNK_BYTES, bytes.byteLength)) as Uint8Array<ArrayBuffer>).catch(() => undefined);
      if (yieldBetweenSlices) await yieldToEventLoop();
    }
    await writer.close();
  } catch {
    await writer.abort().catch(() => undefined);
  }
}

async function pipe(bytes: Uint8Array, transform: CompressionStream | DecompressionStream, limit: number,
  yieldBetweenSlices = true): Promise<Uint8Array | null> {
  // Writing and reading run together: awaiting the whole feed first would deadlock on backpressure.
  const fed = feed(bytes, transform, yieldBetweenSlices);
  const out = await drain(transform.readable, limit);
  await fed;
  return out;
}

async function encodePlane(plane: Uint8Array | Float32Array, yieldBetweenSlices: boolean): Promise<CompactCandidatePlane> {
  const raw = new Uint8Array(plane.buffer, plane.byteOffset, plane.byteLength);
  const deflateRaw = await pipe(raw, new CompressionStream('deflate-raw'), Number.MAX_SAFE_INTEGER, yieldBetweenSlices);
  if (!deflateRaw) throw new Error('Could not compress a prepared result.');
  return { deflateRaw, byteLength: raw.byteLength };
}

/** Raw size a plane of `pixels` pixels and `bytesPerPixel` implies, when the row's own dimensions are usable. */
function impliedBytes(width: unknown, height: unknown, bytesPerPixel: number): number | undefined {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && (width as number) > 0 && (height as number) > 0
    ? (width as number) * (height as number) * bytesPerPixel : undefined;
}

async function decodeBytes(plane: unknown, expected?: number): Promise<Uint8Array | null> {
  if (!plane || typeof plane !== 'object') return null;
  const { deflateRaw, byteLength } = plane as Partial<CompactCandidatePlane>;
  if (!(deflateRaw instanceof Uint8Array) || !Number.isSafeInteger(byteLength) || byteLength! < 0) return null;
  if (byteLength! > MAX_PLANE_BYTES || (expected !== undefined && byteLength! > expected)) return null;
  const raw = await pipe(deflateRaw, new DecompressionStream('deflate-raw'), byteLength!);
  return raw && raw.byteLength === byteLength ? raw : null;
}

/** Swaps the cleaned plane of a deferred raster; a raster without one keeps no `cleanedRgba` key. */
function withCleaned<R extends { readonly cleanedRgba?: unknown }, P>(raster: R, cleaned: P | null): Omit<R, 'cleanedRgba'> & { readonly cleanedRgba?: P } {
  const { cleanedRgba: _previous, ...rest } = raster;
  return { ...rest, ...(cleaned ? { cleanedRgba: cleaned } : {}) };
}

const planeBytes = (plane: CompactCandidatePlane | null | undefined) => plane?.deflateRaw.byteLength ?? 0;

/** The eight pixel planes of a record in one fixed order; an absent plane is null. */
type CandidatePlanes<P> = readonly [source: P, mask: P, shadowAlpha: P | null, logo: P | null, preview: P,
  cleaned: P | null, foreground: P | null, alpha: P | null];

function rawPlanes(record: ProjectMethodCandidateRecord): CandidatePlanes<Uint8Array | Float32Array> {
  const c = record.candidate;
  return [c.source.rgba, c.mask, c.shadowAlpha ?? null, c.logo?.rgba ?? null, c.preview.rgba, c.deferredRaster?.cleanedRgba ?? null,
    record.nativePixels?.foreground ?? null, record.nativePixels?.alpha ?? null];
}

/** Builds the stored row from the record's own fields and already compressed planes, in `rawPlanes` order. */
function assembleStoredCandidate(record: ProjectMethodCandidateRecord, planes: CandidatePlanes<CompactCandidatePlane>): EncodedStoredCandidate {
  const { logo, deferredRaster, ...c } = record.candidate;
  const [sourceRgba, mask, shadowAlpha, logoRgba, previewRgba, cleaned, foreground, alpha] = planes;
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
  const storedBytes = planes.reduce((sum, plane) => sum + planeBytes(plane), 0);
  return { row, storedBytes };
}

/** Compresses every pixel plane of a validated record. Runs outside any IndexedDB transaction: it awaits streams. */
export async function encodeStoredCandidate(
  record: ProjectMethodCandidateRecord,
  options: EncodeStoredCandidateOptions = {},
): Promise<EncodedStoredCandidate> {
  const yieldBetweenSlices = options.yieldBetweenSlices ?? true;
  const planes = await Promise.all(rawPlanes(record).map(plane => (plane ? encodePlane(plane, yieldBetweenSlices) : null)));
  return assembleStoredCandidate(record, planes as unknown as CandidatePlanes<CompactCandidatePlane>);
}

/** The longest edge of a stored held picture: a review draft's, so a run's own previews are stored as they were drawn. */
export const HELD_PICTURE_EDGE = 640;

export interface RawHeldPicture { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
export interface StoredHeldPicture { readonly width: number; readonly height: number; readonly rgba: CompactCandidatePlane }

/** Reduces and compresses the picture of a held photo; one already stored that way is returned as it is, or null when it cannot be read. */
export async function encodeHeldPicture(picture: RawHeldPicture | StoredHeldPicture, options: EncodeStoredCandidateOptions = {}): Promise<StoredHeldPicture | null> {
  if (!(picture.rgba instanceof Uint8Array)) {
    if (Math.max(picture.width, picture.height) <= HELD_PICTURE_EDGE) return picture as StoredHeldPicture;
    const raw = await decodeHeldPicture(picture);
    return raw && encodeHeldPicture(raw, options);
  }
  const { width, height, data } = downsamplePixelBuffer({ width: picture.width, height: picture.height, data: picture.rgba }, HELD_PICTURE_EDGE);
  return { width, height, rgba: await encodePlane(data, options.yieldBetweenSlices ?? true) };
}

/** The stored picture's pixels, or null when the row is unreadable or does not match its own size. */
export async function decodeHeldPicture(picture: unknown): Promise<RawHeldPicture | null> {
  if (!picture || typeof picture !== 'object') return null;
  const { width, height, rgba } = picture as Partial<StoredHeldPicture>;
  const expected = impliedBytes(width, height, 4);
  if (expected === undefined) return null;
  const raw = await decodeBytes(rgba, expected).catch(() => null);
  return raw?.byteLength === expected ? { width: width!, height: height!, rgba: raw } : null;
}

function storedPlanes(row: CompactStoredCandidate): CandidatePlanes<unknown> {
  const c = row.candidate;
  return [c.source?.rgba, c.mask, c.shadowAlpha ?? null, c.logo?.rgba ?? null, c.preview?.rgba, c.deferredRaster?.cleanedRgba ?? null,
    row.nativePixels?.foreground ?? null, row.nativePixels?.alpha ?? null];
}

/**
 * Accepts a row the batch worker compressed for this exact record, or returns null so the caller compresses locally.
 * Only the compressed planes are taken from it, and only when the row names the same candidate and every plane is
 * present exactly where the record has one with the record's raw length; every other field comes from `record`.
 */
export function adoptEncodedCandidate(record: ProjectMethodCandidateRecord, stored: unknown): EncodedStoredCandidate | null {
  try {
    const row = (stored as Partial<EncodedStoredCandidate> | null)?.row;
    if (!row || typeof row !== 'object' || row.encoding !== COMPACT_CANDIDATE_ENCODING || !row.candidate
      || row.id !== record.id || row.jobId !== record.jobId || row.ordinal !== record.ordinal
      || row.payloadDigest !== record.payloadDigest) return null;
    const raw = rawPlanes(record);
    const encoded = storedPlanes(row);
    const planes: (CompactCandidatePlane | null)[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      const rawPlane = raw[i];
      const plane = encoded[i] as Partial<CompactCandidatePlane> | null | undefined;
      if (!rawPlane) { if (plane) return null; planes.push(null); continue; }
      if (!plane || !(plane.deflateRaw instanceof Uint8Array) || plane.byteLength !== rawPlane.byteLength) return null;
      planes.push({ deflateRaw: plane.deflateRaw, byteLength: plane.byteLength });
    }
    return assembleStoredCandidate(record, planes as unknown as CandidatePlanes<CompactCandidatePlane>);
  } catch {
    return null;
  }
}

/** Every buffer of a worker-encoded row's compressed planes, for the worker's transfer list. */
export function encodedCandidateTransfers(stored: EncodedStoredCandidate): ArrayBuffer[] {
  const buffers = storedPlanes(stored.row).map(plane => (plane as CompactCandidatePlane | null)?.deflateRaw.buffer);
  return [...new Set(buffers)].filter((buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer);
}

/**
 * Hand-off from the parallel apply loop to staging without widening `stageNextMethodItem`: keyed by the record
 * object itself, so only the exact record the worker returned can find its row, and a dropped record frees it.
 */
const encodedCandidates = new WeakMap<ProjectMethodCandidateRecord, EncodedStoredCandidate>();

export function rememberEncodedCandidate(record: ProjectMethodCandidateRecord, stored: EncodedStoredCandidate): void {
  encodedCandidates.set(record, stored);
}

export function takeEncodedCandidate(record: ProjectMethodCandidateRecord): EncodedStoredCandidate | undefined {
  const stored = encodedCandidates.get(record);
  encodedCandidates.delete(record);
  return stored;
}

/** One result as the grid draws it: its small picture, and where that stands on the result's own plane. */
export interface StoredCandidateGlance {
  readonly jobId: string;
  readonly ordinal: number;
  readonly payloadDigest: string;
  readonly outputPixelDigest: string | undefined;
  readonly width: number;
  readonly height: number;
  readonly source: { readonly width: number; readonly height: number };
  readonly transform: Candidate['transform'];
  readonly preview: { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
}

/** Reads only the picture of a stored row: the photo's own planes, over 200 MB for a 24 MP photo, stay compressed. */
export async function decodeStoredCandidateGlance(row: unknown): Promise<StoredCandidateGlance | null> {
  if (!row || typeof row !== 'object') return null;
  const { encoding, candidate, jobId, ordinal, payloadDigest, receipt } = row as Partial<CompactStoredCandidate>;
  if (!candidate?.preview || !candidate.source || !jobId || ordinal === undefined || !payloadDigest || !receipt) return null;
  const { width, height, source, transform, preview } = candidate;
  const plane: unknown = preview.rgba;
  const expected = impliedBytes(preview.width, preview.height, 4);
  const rgba = encoding === undefined ? plane instanceof Uint8Array ? plane : null
    : encoding === COMPACT_CANDIDATE_ENCODING ? await decodeBytes(plane, expected).catch(() => null) : null;
  return rgba && rgba.byteLength === expected ? { jobId, ordinal, payloadDigest, outputPixelDigest: receipt.outputPixelDigest, width, height, transform,
    source: { width: source.width, height: source.height }, preview: { width: preview.width, height: preview.height, rgba } } : null;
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
    // The mask and native planes are source-sized; a shadow or cleaned plane may be candidate-sized, so it gets the larger bound.
    const sourcePixels = impliedBytes(stored.source.width, stored.source.height, 1);
    const canvasPixels = impliedBytes(stored.width, stored.height, 1);
    const shadowPixels = sourcePixels !== undefined && canvasPixels !== undefined ? Math.max(sourcePixels, canvasPixels) : undefined;
    const scaled = (n: number | undefined) => (n === undefined ? undefined : n * 4);
    const [sourceRgba, mask, shadowAlpha, logoRgba, previewRgba, cleaned, foreground, alphaBytes] = await Promise.all([
      decodeBytes(stored.source.rgba, impliedBytes(stored.source.width, stored.source.height, 4)),
      decodeBytes(stored.mask, sourcePixels),
      stored.shadowAlpha ? decodeBytes(stored.shadowAlpha, shadowPixels) : null,
      storedLogo ? decodeBytes(storedLogo.rgba, impliedBytes(storedLogo.width, storedLogo.height, 4)) : null,
      decodeBytes(stored.preview.rgba, impliedBytes(stored.preview.width, stored.preview.height, 4)),
      storedCleaned ? decodeBytes(storedCleaned, scaled(shadowPixels)) : null,
      storedNative ? decodeBytes(storedNative.foreground, scaled(sourcePixels)) : null,
      storedNative ? decodeBytes(storedNative.alpha, scaled(sourcePixels)) : null,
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
