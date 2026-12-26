/** Local before/after tiles retain display provenance only; checked result and delivery authority remain separate. */
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { pngAiMark } from '@/lib/export/fileAiMark';
import { embedPngExportMetadata, fileMetadata } from '@/lib/export/metadata';
import { encodeRgba8Png, type Rgba8Pixels } from '@/lib/export/pngWriter';
import { decodeRgba8Png, isRgba8Png } from '@/lib/image/pngDecoder';
import { collectionSpoolKey } from '@/lib/library/imageCollectionSchema';
import { collectionHash } from './collectionGuards';
import { GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES, maximumCollectionPngBytes } from './collectionPixelCodec';
import { parseGeneralImageCollectionItemResultReceipt } from './collectionProtocol';
import type { StoredCollectionHeader, StoredCollectionItem } from './collectionStoredRecords';

export { GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES };
const SCHEMA = 'general-image-collection-review-preview-v1' as const;
const CELL = 96;
const WIDTH = 192;
const HEIGHT = 96;
export interface GeneralImageCollectionReviewPreviewBinding {
  readonly width: number; readonly height: number; readonly sourcePixelDigest: string; readonly candidatePixelDigest: string;
}
export interface GeneralImageCollectionReviewPreviewMetadata {
  readonly schema: typeof SCHEMA;
  readonly width: 192; readonly height: 96;
  readonly beforeRect: Readonly<{ x: 0; y: 0; width: 96; height: 96 }>;
  readonly afterRect: Readonly<{ x: 96; y: 0; width: 96; height: 96 }>;
  readonly sourcePixelDigest: string; readonly candidatePixelDigest: string; readonly previewPngDigest: string;
}
export function parseCollectionReviewPreviewMetadata(value: unknown): GeneralImageCollectionReviewPreviewMetadata | null {
  const v = readExactDataRecord(value, { required: ['schema', 'width', 'height', 'beforeRect', 'afterRect', 'sourcePixelDigest', 'candidatePixelDigest', 'previewPngDigest'] });
  const before = v ? readExactDataRecord(v.beforeRect, { required: ['x', 'y', 'width', 'height'] }) : null;
  const after = v ? readExactDataRecord(v.afterRect, { required: ['x', 'y', 'width', 'height'] }) : null;
  if (!v || v.schema !== SCHEMA || v.width !== WIDTH || v.height !== HEIGHT || !before || before.x !== 0 || before.y !== 0 || before.width !== CELL || before.height !== CELL
    || !after || after.x !== CELL || after.y !== 0 || after.width !== CELL || after.height !== CELL
    || !collectionHash(v.sourcePixelDigest) || !collectionHash(v.candidatePixelDigest) || !collectionHash(v.previewPngDigest)) return null;
  return Object.freeze({ schema: SCHEMA, width: WIDTH, height: HEIGHT, beforeRect: Object.freeze({ x: 0, y: 0, width: CELL, height: CELL }),
    afterRect: Object.freeze({ x: CELL, y: 0, width: CELL, height: CELL }), sourcePixelDigest: v.sourcePixelDigest, candidatePixelDigest: v.candidatePixelDigest, previewPngDigest: v.previewPngDigest });
}
function invalid(): never { throw new Error('Invalid collection review preview pixels.'); }
async function checkedPixels(png: Blob, binding: Readonly<{ width: number; height: number }>, digest: string): Promise<Rgba8Pixels> {
  const maximum = maximumCollectionPngBytes(binding.width, binding.height);
  if (!(png instanceof Blob) || png.type !== 'image/png' || png.size < 33 || png.size > maximum) invalid();
  let bytes: Uint8Array | null = null; let pixels: Rgba8Pixels | null = null; let canonical: Uint8Array | null = null; let retained = false;
  try {
    bytes = new Uint8Array(await png.arrayBuffer());
    if (bytes.length !== png.size || bytes.length > maximum || !isRgba8Png(bytes)) invalid();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(16) !== binding.width || view.getUint32(20) !== binding.height) invalid();
    pixels = await decodeRgba8Png(bytes);
    if (pixels.width !== binding.width || pixels.height !== binding.height || pixels.data.length !== binding.width * binding.height * 4) invalid();
    const mark = pngAiMark(bytes);
    const raw = encodeRgba8Png(pixels);
    if (mark) {
      try { canonical = embedPngExportMetadata(raw, fileMetadata(undefined, mark)); } finally { raw.fill(0); }
    } else {
      canonical = raw;
    }
    if (canonical.length !== bytes.length || !canonical.every((value, index) => value === bytes![index]) || await digestGeneralImagePixelBytes(pixels.data) !== digest) invalid();
    retained = true; return pixels;
  } finally { bytes?.fill(0); canonical?.fill(0); if (!retained) pixels?.data.fill(0); }
}
/** Nearest-neighbor sampling copies straight RGBA directly, including RGB beneath zero alpha. */
function drawCell(target: Uint8Array, pixels: Rgba8Pixels, left: number): void {
  const scale = Math.min(CELL / pixels.width, CELL / pixels.height);
  const width = Math.max(1, Math.min(CELL, Math.round(pixels.width * scale))); const height = Math.max(1, Math.min(CELL, Math.round(pixels.height * scale)));
  const offsetX = left + Math.floor((CELL - width) / 2); const offsetY = Math.floor((CELL - height) / 2);
  for (let y = 0; y < height; y++) {
    const sourceY = Math.min(pixels.height - 1, Math.floor((y + 0.5) * pixels.height / height));
    for (let x = 0; x < width; x++) {
      const sourceX = Math.min(pixels.width - 1, Math.floor((x + 0.5) * pixels.width / width));
      const from = (sourceY * pixels.width + sourceX) * 4; const to = ((offsetY + y) * WIDTH + offsetX + x) * 4;
      target[to] = pixels.data[from]!; target[to + 1] = pixels.data[from + 1]!; target[to + 2] = pixels.data[from + 2]!; target[to + 3] = pixels.data[from + 3]!;
    }
  }
}
export async function createCollectionReviewPreview(sourcePng: Blob, candidatePng: Blob, value: GeneralImageCollectionReviewPreviewBinding): Promise<Readonly<{ png: Blob; metadata: GeneralImageCollectionReviewPreviewMetadata }>> {
  const input = readExactDataRecord(value, { required: ['width', 'height', 'sourcePixelDigest', 'candidatePixelDigest'] });
  if (!input || typeof input.width !== 'number' || typeof input.height !== 'number' || !collectionHash(input.sourcePixelDigest) || !collectionHash(input.candidatePixelDigest)) invalid();
  const binding = { width: input.width, height: input.height, sourcePixelDigest: input.sourcePixelDigest, candidatePixelDigest: input.candidatePixelDigest };
  maximumCollectionPngBytes(binding.width, binding.height);
  const data = new Uint8Array(WIDTH * HEIGHT * 4); let pixels: Rgba8Pixels | null = null; let encoded: Uint8Array | null = null;
  try {
    pixels = await checkedPixels(sourcePng, binding, binding.sourcePixelDigest); drawCell(data, pixels, 0); pixels.data.fill(0); pixels = null;
    pixels = await checkedPixels(candidatePng, binding, binding.candidatePixelDigest); drawCell(data, pixels, CELL); pixels.data.fill(0); pixels = null;
    encoded = encodeRgba8Png({ width: WIDTH, height: HEIGHT, data });
    if (encoded.length > GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES) invalid();
    const previewPngDigest = await sha256Bytes(encoded);
    const metadata = parseCollectionReviewPreviewMetadata({ schema: SCHEMA, width: WIDTH, height: HEIGHT, beforeRect: { x: 0, y: 0, width: CELL, height: CELL }, afterRect: { x: CELL, y: 0, width: CELL, height: CELL },
      sourcePixelDigest: binding.sourcePixelDigest, candidatePixelDigest: binding.candidatePixelDigest, previewPngDigest });
    if (!metadata) invalid();
    return Object.freeze({ png: new Blob([new Uint8Array(encoded)], { type: 'image/png' }), metadata });
  } finally { data.fill(0); pixels?.data.fill(0); encoded?.fill(0); }
}

/** Structural staging exemption only; display readers independently verify canonical PNG bytes and digest. */
export function isCollectionReviewPreviewThumbnailOnly(header: StoredCollectionHeader, item: StoredCollectionItem, value: unknown): boolean {
  try {
    const metadata = parseCollectionReviewPreviewMetadata(item.reviewPreview);
    const receipt = parseGeneralImageCollectionItemResultReceipt(item.terminal); const result = receipt?.result;
    const member = header.manifest.members[item.index];
    const spool = readExactDataRecord(value, { required: ['id', 'storageVersion', 'sourcePng', 'resultPng', 'previewPng', 'overlayPng'] });
    return !!metadata && !!receipt && !!result && member?.kind === 'image' && member.index === item.index && member.memberId === item.memberId && item.executionState === 'ready' && !item.active && item.reservedBytes === 0
      && receipt.outcome === 'ready' && receipt.taskId === item.taskId && result.attemptId === item.attemptId && result.memberId === item.memberId && result.collectionId === header.fence.collectionId
      && header.manifest.collectionId === header.fence.collectionId && result.manifestDigest === header.manifestDigest && receipt.ledgerId === header.parentReceipt?.ledgerId && receipt.ledgerRevision <= header.ledgerRevision
      && result.methodContentDigest === header.manifest.method.contentDigest && result.invocationDigest === member.invocationDigest && result.sourceOriginalSha256 === member.source.originalSha256
      && result.referenceSetDigest === (header.manifest.sharedReference ? header.reference?.referenceSetDigest : undefined) && result.sourcePixelDigest === member.source.sourcePixelDigest && result.sourcePixelDigest === metadata.sourcePixelDigest
      && result.candidatePixelDigest === metadata.candidatePixelDigest && item.previewPngDigest === metadata.previewPngDigest && !!spool
      && spool.id === collectionSpoolKey(header.fence.projectId, header.fence.collectionId, item.memberId) && spool.storageVersion === 1
      && spool.sourcePng === null && spool.resultPng === null && spool.overlayPng === null && spool.previewPng instanceof Blob
      && spool.previewPng.type === 'image/png' && spool.previewPng.size >= 33 && spool.previewPng.size <= GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES;
  } catch { return false; }
}
