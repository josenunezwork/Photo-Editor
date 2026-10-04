/**
 * Blob-backed named selections for tiled crash checkpoints. Inventory reads
 * retain immutable coverage without materializing arrays. Restoration admits
 * the complete descriptor set before reading any Blob, then validates native
 * records without expanding float masks. Invalid present payloads throw rather
 * than silently restoring an empty collection; see sessionRecovery.
 */
import { isRecord } from '@/lib/guards';
import { recoverySavedSelectionsCopy } from './recoverySavedSelectionsCopy';
import {
  isSavedSelectionEncoding,
  MAX_SAVED_SELECTION_BYTES,
  MAX_SAVED_SELECTION_DOCUMENT_BYTES,
  MAX_SAVED_SELECTION_NAME_LENGTH,
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  normalizeSavedSelectionName,
  validateSavedSelection,
  type SavedSelection,
} from '@/model/SavedSelection';

export interface RecoverySavedSelectionDescriptor extends Omit<SavedSelection, 'data'> {
  readonly coverage: Blob;
}

function invalidPayload(): Error {
  return new Error(recoverySavedSelectionsCopy.invalidPayload);
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function nonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Validate scalar metadata against the saved dimensions, which may predate a canvas resize. */
function descriptorMetadata(value: unknown, byteLength: number): Omit<SavedSelection, 'data'> {
  if (!isRecord(value) || !isRecord(value.bounds)) throw invalidPayload();
  const bounds = value.bounds;
  if (typeof value.id !== 'string' || value.id.length === 0
    || typeof value.name !== 'string' || value.name.length > MAX_SAVED_SELECTION_NAME_LENGTH
    || normalizeSavedSelectionName(value.name) !== value.name
    || !positiveInteger(value.width) || !positiveInteger(value.height)
    || !nonnegativeInteger(bounds.x) || !nonnegativeInteger(bounds.y)
    || !positiveInteger(bounds.w) || !positiveInteger(bounds.h)
    || bounds.x + bounds.w > value.width || bounds.y + bounds.h > value.height
    || !Number.isSafeInteger(bounds.x + bounds.w) || !Number.isSafeInteger(bounds.y + bounds.h)
    || !Number.isSafeInteger(bounds.w * bounds.h)
    || typeof value.feather !== 'number' || !Number.isFinite(value.feather) || value.feather < 0
    || !isSavedSelectionEncoding(value.encoding)
    || !positiveInteger(byteLength) || byteLength > MAX_SAVED_SELECTION_BYTES) throw invalidPayload();

  const area = bounds.w * bounds.h;
  if (value.encoding === 'raw8' ? byteLength !== area
    : byteLength % 2 !== 0 || byteLength / 2 > area || byteLength / 2 * 255 < area) throw invalidPayload();

  return {
    id: value.id,
    name: value.name,
    width: value.width,
    height: value.height,
    bounds: { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h },
    feather: value.feather,
    encoding: value.encoding,
  };
}

function admitCollectionEntry(ids: Set<string>, id: string, totalBytes: number): void {
  if (ids.has(id) || !Number.isSafeInteger(totalBytes) || totalBytes > MAX_SAVED_SELECTION_DOCUMENT_BYTES) {
    throw invalidPayload();
  }
  ids.add(id);
}

/** Snapshot the entire native collection synchronously; the caller owns its document/currentness witness. */
export function captureRecoverySavedSelections(
  records: readonly SavedSelection[],
): RecoverySavedSelectionDescriptor[] {
  if (!Array.isArray(records) || records.length > MAX_SAVED_SELECTIONS_PER_DOCUMENT) throw invalidPayload();
  const ids = new Set<string>();
  let totalBytes = 0;
  const metadata = records.map((record) => {
    if (!record || !(record.data instanceof Uint8Array)) throw invalidPayload();
    const descriptor = descriptorMetadata(record, record.data.byteLength);
    totalBytes += record.data.byteLength;
    admitCollectionEntry(ids, descriptor.id, totalBytes);
    return descriptor;
  });

  return records.map((record, index) => {
    const validated = validateSavedSelection({ ...metadata[index], data: record.data });
    if (!validated) throw invalidPayload();
    // Native coverage normally owns a fixed ArrayBuffer. Copy foreign backing
    // stores only when Blob's ArrayBuffer contract requires it.
    const data = validated.data;
    const coverage = new Blob([data.buffer instanceof ArrayBuffer
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : data.slice()]);
    return { ...metadata[index], coverage };
  });
}

/** Blob.size is charged separately because JSON metadata serialization does not include coverage bytes. */
export function recoverySavedSelectionsBytes(records: readonly RecoverySavedSelectionDescriptor[]): number {
  return records.reduce((total, record) => total + record.coverage.size, 0);
}

/**
 * Only an absent property means an older checkpoint. A present undefined/null
 * value is malformed. Keep this off inventory filtering so refusal preserves
 * the offered checkpoint. Native setLoadedDocument owns live/replay admission.
 */
export async function hydrateRecoverySavedSelections(
  session: { readonly savedSelections?: unknown },
): Promise<SavedSelection[]> {
  if (!Object.prototype.hasOwnProperty.call(session, 'savedSelections')) return [];
  const payload: unknown = session.savedSelections;
  if (!Array.isArray(payload) || payload.length > MAX_SAVED_SELECTIONS_PER_DOCUMENT) throw invalidPayload();
  const descriptors: RecoverySavedSelectionDescriptor[] = [];
  const ids = new Set<string>();
  let totalBytes = 0;
  for (const value of payload) {
    if (!isRecord(value) || !(value.coverage instanceof Blob)) throw invalidPayload();
    const metadata = descriptorMetadata(value, value.coverage.size);
    totalBytes += value.coverage.size;
    admitCollectionEntry(ids, metadata.id, totalBytes);
    descriptors.push({ ...metadata, coverage: value.coverage });
  }

  const records: SavedSelection[] = [];
  for (const descriptor of descriptors) {
    const data = new Uint8Array(await descriptor.coverage.arrayBuffer());
    if (data.byteLength !== descriptor.coverage.size) throw invalidPayload();
    const record = validateSavedSelection({ ...descriptor, data });
    if (!record) throw invalidPayload();
    records.push(record);
  }
  return records;
}
