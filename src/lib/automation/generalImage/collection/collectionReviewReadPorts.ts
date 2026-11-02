import { verifyStoredCollectionQualityPage } from './collectionQualityStorage';
/**
 * Bounded collection review images are display-only. Their private issuance is
 * separate from accepted-result, canary and delivery capabilities, and no page
 * reads full-size source or result bytes. See ADR 0094.
 */
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { checkCollectionPreviewPng } from './collectionPixelCodec';
import { parseGeneralImageCollectionItemResultReceipt, parseGeneralImageCollectionManifest,
  parseGeneralImageCollectionReceipt, verifyGeneralImageCollectionResultIdentity } from './collectionProtocol';
import { GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES, parseCollectionReviewPreviewMetadata } from './collectionReviewPreview';
import { collectionItemSnapshot, readCollectionSpool, sameCollectionFence } from './collectionStoredRecords';
import type { CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionFence, GeneralImageCollectionReviewEntry, GeneralImageCollectionReviewPreview } from './collectionStoreTypes';

type Rect = GeneralImageCollectionReviewPreview['afterRect'];
interface Issuance { readonly metadata: string; readonly tokenMetadata: string }
function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    if (!(value instanceof Blob)) for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function capture(state: CollectionStoreState, fence: GeneralImageCollectionFence, memberId: string, revision: number) {
  if (!sameCollectionFence(state.header.fence, fence)) return null;
  const manifest = parseGeneralImageCollectionManifest(state.header.manifest);
  const item = state.items.find(item => item.memberId === memberId);
  const member = manifest?.members.find(member => member.memberId === memberId);
  const terminal = item?.terminal ? parseGeneralImageCollectionItemResultReceipt(item.terminal) : null;
  const result = terminal?.result;
  if (!manifest || !item || member?.kind !== 'image' || item.index !== member.index || item.revision !== revision
    || item.executionState !== 'ready' || terminal?.outcome !== 'ready' || !result || result.memberId !== memberId
    || terminal.taskId !== item.taskId || result.attemptId !== item.attemptId || result.manifestDigest !== state.header.manifestDigest
    || terminal.ledgerId !== state.header.parentReceipt?.ledgerId || terminal.ledgerRevision > state.header.ledgerRevision) return null;
  const spool = readCollectionSpool(state.rows, state.header, memberId);
  if (!spool.previewPng || !item.previewPngDigest) return null;
  const hasMetadata = Object.hasOwn(item, 'reviewPreview');
  const review = hasMetadata ? parseCollectionReviewPreviewMetadata(item.reviewPreview) : null;
  if (hasMetadata && (!review || review.sourcePixelDigest !== member.source.sourcePixelDigest
    || review.candidatePixelDigest !== result.candidatePixelDigest || review.previewPngDigest !== item.previewPngDigest
    || spool.previewPng.size > GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES)) return null;
  return { manifest, parent: state.header.parentReceipt === null ? undefined : parseGeneralImageCollectionReceipt(state.header.parentReceipt) ?? undefined,
    result, png: spool.previewPng, digest: item.previewPngDigest, review,
    metadata: JSON.stringify({ fence, manifestDigest: state.header.manifestDigest, member, revision, taskId: item.taskId,
      attemptId: item.attemptId, terminal, previewPngDigest: item.previewPngDigest, hasMetadata, review }) };
}
function tokenMetadata(token: GeneralImageCollectionReviewPreview): string {
  return JSON.stringify({ fence: token.fence, memberId: token.memberId, revision: token.revision,
    kind: token.kind, width: token.width, height: token.height, beforeRect: token.beforeRect, afterRect: token.afterRect });
}
async function displayImage(png: Blob, digest: string, paired: boolean) {
  const checked = await checkCollectionPreviewPng(png);
  if (!checked) return null;
  const bytes = new Uint8Array(await checked.arrayBuffer());
  if (await sha256Bytes(bytes) !== digest) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16), height = view.getUint32(20);
  if (paired) return width === 192 && height === 96 && bytes.length <= GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES
    ? { png: checked, kind: 'before-after' as const, width, height,
      beforeRect: { x: 0, y: 0, width: 96, height: 96 }, afterRect: { x: 96, y: 0, width: 96, height: 96 } } : null;
  const decoded = await decodeRgba8Png(bytes);
  const scale = Math.min(1, 96 / Math.max(width, height));
  const outputWidth = Math.max(1, Math.round(width * scale)), outputHeight = Math.max(1, Math.round(height * scale));
  const data = new Uint8Array(outputWidth * outputHeight * 4);
  try {
    for (let y = 0; y < outputHeight; y++) for (let x = 0; x < outputWidth; x++) {
      const sourceX = Math.min(width - 1, Math.floor((x + 0.5) * width / outputWidth));
      const sourceY = Math.min(height - 1, Math.floor((y + 0.5) * height / outputHeight));
      const from = (sourceY * width + sourceX) * 4;
      data.set(decoded.data.subarray(from, from + 4), (y * outputWidth + x) * 4);
    }
    const encoded = encodeRgba8Png({ width: outputWidth, height: outputHeight, data });
    if (encoded.length > GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES) return null;
    return { png: new Blob([new Uint8Array(encoded)], { type: 'image/png' }), kind: 'result-only' as const, width: outputWidth, height: outputHeight,
      beforeRect: null, afterRect: { x: 0, y: 0, width: outputWidth, height: outputHeight } };
  } finally { decoded.data.fill(0); data.fill(0); }
}

export function createCollectionReviewReadPorts(ports: CollectionStoreInternals) {
  const issued = new WeakMap<GeneralImageCollectionReviewPreview, Issuance>();
  async function isReviewPreviewCurrent(token: GeneralImageCollectionReviewPreview): Promise<boolean> {
    try {
      const record = issued.get(token);
      if (!record || tokenMetadata(token) !== record.tokenMetadata) return false;
      const state = capture(await ports.load(token.fence), token.fence, token.memberId, token.revision);
      return state?.metadata === record.metadata && await ports.isCurrent(token.fence, token.memberId, token.revision);
    } catch { return false; }
  }
  async function readReviewPage(value: Readonly<{ fence: GeneralImageCollectionFence; offset: number; limit: number }>): Promise<readonly GeneralImageCollectionReviewEntry[]> {
    if (!Number.isSafeInteger(value.offset) || value.offset < 0 || !Number.isSafeInteger(value.limit) || value.limit < 1 || value.limit > 25) throw new Error('Invalid collection review page.');
    const input = freeze({ fence: { ...value.fence }, offset: value.offset, limit: value.limit });
    const original = await ports.load(input.fence);
    const items = original.items.slice(input.offset, input.offset + input.limit);
    const images = new Map<string, { readonly metadata: string; readonly revision: number; readonly image: NonNullable<Awaited<ReturnType<typeof displayImage>>> }>();
    for (const item of items) {
      try {
        const state = capture(original, input.fence, item.memberId, item.revision);
        if (!state || !await verifyGeneralImageCollectionResultIdentity(state.result, state.manifest, state.parent)) continue;
        const image = await displayImage(state.png, state.digest, state.review !== null);
        if (image) images.set(item.memberId, { metadata: state.metadata, revision: item.revision, image });
      } catch { /* A missing or corrupt display tile does not hide the item metadata. */ }
    }
    let fresh: CollectionStoreState;
    try { fresh = await ports.load(input.fence); } catch { return Object.freeze([]); }
    if (!sameCollectionFence(fresh.header.fence, input.fence)) return Object.freeze([]);
    const entries: GeneralImageCollectionReviewEntry[] = [];
    await verifyStoredCollectionQualityPage(fresh, fresh.items.slice(input.offset, input.offset + input.limit));
    for (const originalItem of items) {
      const item = fresh.items.find(item => item.memberId === originalItem.memberId);
      if (!item) continue;
      let preview: GeneralImageCollectionReviewPreview | null = null;
      const image = images.get(item.memberId);
      if (image) try {
        const state = capture(fresh, input.fence, item.memberId, image.revision);
        if (state?.metadata === image.metadata && await ports.isCurrent(input.fence, item.memberId, image.revision)) {
          const beforeRect: Rect | null = image.image.beforeRect;
          preview = freeze({ fence: input.fence, memberId: item.memberId, revision: image.revision, ...image.image, beforeRect });
          issued.set(preview, { metadata: image.metadata, tokenMetadata: tokenMetadata(preview) });
        }
      } catch { /* A concurrent lifecycle or member change leaves display unavailable. */ }
      entries.push(freeze({ item: freeze(structuredClone(collectionItemSnapshot(fresh.header, item))), preview }));
    }
    return Object.freeze(entries);
  }
  return Object.freeze({ readReviewPage, isReviewPreviewCurrent });
}
