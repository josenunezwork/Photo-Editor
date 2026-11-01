import { sha256Bytes } from '@/lib/automation/core/digest';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png, type Rgba8Pixels } from '@/lib/export/pngWriter';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';
import { assertCollectionSourceCurrent, type CollectionSourceCurrentness } from './collectionSourceDecode';
import { GENERAL_IMAGE_COLLECTION_DECODE_REVISION, GENERAL_IMAGE_COLLECTION_LIMITS, type GeneralImageCollectionSourceIdentity } from './collectionTypes';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_LIMITS, type GeneralImageCollectionReferenceIdentity } from './collectionReferenceTypes';

const MAX_ORIGINAL_BYTES = GENERAL_IMAGE_COLLECTION_LIMITS.encodedBytesPerMember;
const MAX_PNG_BYTES = GENERAL_IMAGE_COLLECTION_REFERENCE_LIMITS.pngBytes;
const THUMBNAIL_EDGE = 256;
const MAX_THUMBNAIL_BYTES = 272 * 1024;
export const COLLECTION_PREPARED_REFERENCE_ASSET_ID = GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID;
export type GeneralImageCollectionPreparedReferenceIdentity = GeneralImageCollectionReferenceIdentity;
export interface GeneralImageCollectionPreparedReference {
  readonly identity: GeneralImageCollectionPreparedReferenceIdentity;
  readonly png: Uint8Array;
  readonly thumbnailPng: Uint8Array;
  release(): void;
}
export type CollectionReferencePrepareFailure = 'type' | 'file-size' | 'dimensions' | 'decode' | 'canonical-size' | 'source-required';
export class CollectionReferencePrepareError extends Error {
  constructor(readonly reason: CollectionReferencePrepareFailure) { super(reason); this.name = 'CollectionReferencePrepareError'; }
}
const issued = new WeakSet<GeneralImageCollectionPreparedReference>();
export function isPreparedGeneralImageCollectionReference(value: GeneralImageCollectionPreparedReference): boolean { return issued.has(value); }
function refuse(reason: CollectionReferencePrepareFailure): never { throw new CollectionReferencePrepareError(reason); }

/** Uses the cohort intake's nearest-neighbor convention without a premultiplied canvas round trip. */
function thumbnail(pixels: Rgba8Pixels): Uint8Array {
  const scale = Math.min(1, THUMBNAIL_EDGE / Math.max(pixels.width, pixels.height));
  const width = Math.max(1, Math.round(pixels.width * scale));
  const height = Math.max(1, Math.round(pixels.height * scale));
  const data = new Uint8Array(width * height * 4);
  try {
    for (let y = 0; y < height; y += 1) {
      const sourceY = Math.min(pixels.height - 1, Math.floor((y + 0.5) * pixels.height / height));
      for (let x = 0; x < width; x += 1) {
        const sourceX = Math.min(pixels.width - 1, Math.floor((x + 0.5) * pixels.width / width));
        const from = (sourceY * pixels.width + sourceX) * 4;
        data.set(pixels.data.subarray(from, from + 4), (y * width + x) * 4);
      }
    }
    const png = encodeRgba8Png({ width, height, data });
    if (png.length > MAX_THUMBNAIL_BYTES) { png.fill(0); refuse('canonical-size'); }
    return png;
  } finally { data.fill(0); }
}

/** One explicit PNG becomes inert identity plus transient private bytes; slot binding is a separate policy. */
export async function prepareGeneralImageCollectionReference(file: File, options: CollectionSourceCurrentness): Promise<GeneralImageCollectionPreparedReference> {
  assertCollectionSourceCurrent(options);
  if (file.type !== 'image/png') refuse('type');
  const encodedBytes = file.size;
  if (!Number.isSafeInteger(encodedBytes) || encodedBytes < 1 || encodedBytes > MAX_ORIGINAL_BYTES) refuse('file-size');
  let original: Uint8Array | null = null;
  let pixels: Rgba8Pixels | null = null;
  let png: Uint8Array | null = null;
  let preview: Uint8Array | null = null;
  let transferred = false;
  try {
    original = new Uint8Array(await file.arrayBuffer());
    assertCollectionSourceCurrent(options);
    if (original.length !== encodedBytes) refuse('file-size');
    const originalSha256 = await sha256Bytes(original);
    assertCollectionSourceCurrent(options);
    const snapshot = new Blob([uint8ArrayToArrayBuffer(original)], { type: 'image/png' });
    const dimensions = await probeAiExampleEncodedDimensions(snapshot, 'image/png');
    assertCollectionSourceCurrent(options);
    if (dimensions.width * dimensions.height > GENERAL_IMAGE_COLLECTION_REFERENCE_LIMITS.pixels) refuse('dimensions');
    if (!canDecodePngWithoutColorConversion(original)) refuse('decode');
    pixels = await decodePngPixels(original);
    assertCollectionSourceCurrent(options);
    if (pixels.width !== dimensions.width || pixels.height !== dimensions.height || pixels.data.length !== pixels.width * pixels.height * 4) refuse('dimensions');
    const sourcePixelDigest = await sha256Bytes(pixels.data);
    assertCollectionSourceCurrent(options);
    png = encodeRgba8Png(pixels);
    if (png.length < 1 || png.length > MAX_PNG_BYTES) refuse('canonical-size');
    const canonicalPngDigest = await sha256Bytes(png);
    assertCollectionSourceCurrent(options);
    preview = thumbnail(pixels);
    assertCollectionSourceCurrent(options);
    const source: GeneralImageCollectionSourceIdentity = Object.freeze({ originalSha256, sourcePixelDigest, width: pixels.width, height: pixels.height, encodedBytes, decodeRevision: GENERAL_IMAGE_COLLECTION_DECODE_REVISION });
    const identity = Object.freeze({ assetId: COLLECTION_PREPARED_REFERENCE_ASSET_ID, source, canonicalPngDigest, canonicalPngBytes: png.length });
    let heldPng: Uint8Array | null = png; let heldPreview: Uint8Array | null = preview;
    const token: GeneralImageCollectionPreparedReference = Object.freeze({ identity,
      get png() { if (!heldPng) throw new Error('collection-reference-released'); return heldPng; },
      get thumbnailPng() { if (!heldPreview) throw new Error('collection-reference-released'); return heldPreview; },
      release() { heldPng?.fill(0); heldPreview?.fill(0); heldPng = null; heldPreview = null; issued.delete(token); },
    });
    issued.add(token); transferred = true;
    return token;
  } catch (error) {
    assertCollectionSourceCurrent(options);
    if (error instanceof CollectionReferencePrepareError) throw error;
    return refuse('decode');
  } finally {
    original?.fill(0); pixels?.data.fill(0);
    if (!transferred) { png?.fill(0); preview?.fill(0); }
  }
}

/** Explicit reattachment must reproduce the original encoding and canonical decoded identity. */
export async function reattachGeneralImageCollectionReference(file: File, expected: GeneralImageCollectionPreparedReferenceIdentity, options: CollectionSourceCurrentness): Promise<GeneralImageCollectionPreparedReference> {
  const identity = Object.freeze({ ...expected, source: Object.freeze({ ...expected.source }) });
  const prepared = await prepareGeneralImageCollectionReference(file, options);
  let accepted = false;
  try {
    assertCollectionSourceCurrent(options);
    const actual = prepared.identity;
    if (actual.assetId !== identity.assetId || actual.canonicalPngBytes !== identity.canonicalPngBytes || actual.canonicalPngDigest !== identity.canonicalPngDigest
      || actual.source.originalSha256 !== identity.source.originalSha256 || actual.source.sourcePixelDigest !== identity.source.sourcePixelDigest
      || actual.source.width !== identity.source.width || actual.source.height !== identity.source.height || actual.source.encodedBytes !== identity.source.encodedBytes || actual.source.decodeRevision !== identity.source.decodeRevision) refuse('source-required');
    accepted = true; return prepared;
  } finally { if (!accepted) prepared.release(); }
}
