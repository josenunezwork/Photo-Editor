/** Library v8 compatibility owns envelopes, accounting and cleanup; it never restores collection execution. */
import { isRecord } from '@/lib/guards';

export const IMAGE_COLLECTION_STORES = Object.freeze({ headers: 'imageCollections', items: 'imageCollectionItems', sources: 'imageCollectionSources', spool: 'imageCollectionSpool' });
export const IMAGE_COLLECTION_STORE_NAMES = Object.freeze(Object.values(IMAGE_COLLECTION_STORES));
export const IMAGE_COLLECTION_METADATA_LIMIT_BYTES = 4 * 1024 * 1024;
export const IMAGE_COLLECTION_DEVICE_METADATA_LIMIT_BYTES = 16 * 1024 * 1024;
export const IMAGE_COLLECTION_EDITION_PIXEL_TAG = 'collection-edition-pixels-v1' as const;
export const IMAGE_COLLECTION_ERASE_ID = 'lifecycle';
export const IMAGE_COLLECTION_REFERENCE_STORAGE_TAG = 'general-image-collection-reference-storage-v1' as const;
export const IMAGE_COLLECTION_REFERENCE_SPOOL_TAG = 'general-image-collection-reference-spool-v1' as const;
export const collectionHeaderKey = (projectId: string, collectionId: string) => JSON.stringify(['image-collection', projectId, collectionId]);
export const collectionItemKey = (projectId: string, collectionId: string, memberId: string) => JSON.stringify(['image-collection-item', projectId, collectionId, memberId]);
export const collectionSourceKey = (projectId: string, collectionId: string, memberId: string) => JSON.stringify(['image-collection-source', projectId, collectionId, memberId]);
export const collectionSpoolKey = (projectId: string, collectionId: string, memberId: string) => JSON.stringify(['image-collection-spool', projectId, collectionId, memberId]);
export const collectionForgetKey = (projectId: string) => JSON.stringify(['image-collection-fence', projectId]);
export interface ImageCollectionRows { readonly headers: readonly unknown[]; readonly items: readonly unknown[]; readonly sources: readonly unknown[]; readonly spool: readonly unknown[] }
export interface ImageCollectionStores { readonly headers: IDBObjectStore; readonly items: IDBObjectStore; readonly sources: IDBObjectStore; readonly spool: IDBObjectStore }
export const EMPTY_IMAGE_COLLECTION_ROWS: ImageCollectionRows = Object.freeze({ headers: [], items: [], sources: [], spool: [] });

function keyParts(key: unknown): readonly string[] | null {
  if (typeof key !== 'string') return null;
  try {
    const parts: unknown = JSON.parse(key);
    return Array.isArray(parts) && parts.every(part => typeof part === 'string' && part.length > 0)
      && ((parts[0] === 'image-collection' && parts.length === 3) || (parts[0] === 'image-collection-fence' && parts.length === 2)
        || (['image-collection-item', 'image-collection-source', 'image-collection-spool'].includes(parts[0]) && parts.length === 4))
      && JSON.stringify(parts) === key ? parts as string[] : null;
  } catch { return null; }
}
export const imageCollectionProjectIdFromKey = (key: unknown): string | null => keyParts(key)?.[1] ?? null;
export const imageCollectionIdFromKey = (key: unknown): string | null => keyParts(key)?.[2] ?? null;
export const imageCollectionMemberIdFromKey = (key: unknown): string | null => keyParts(key)?.[3] ?? null;
export function isOpaqueImageCollectionHandle(value: unknown): value is FileSystemHandle {
  return typeof FileSystemHandle !== 'undefined' && value instanceof FileSystemHandle;
}

/** Handles and pixels are omitted only at their declared envelope fields; metadata never hides binary values. */
export function imageCollectionMetadataBytes(value: unknown): number {
  const ancestors = new WeakSet<object>(); let nodes = 0;
  const visit = (item: unknown, depth: number): void => {
    if (++nodes > 300_000 || depth > 32) throw new Error('Collection metadata is too complex.');
    if (item === null || typeof item === 'string' || typeof item === 'boolean' || typeof item === 'number' && Number.isFinite(item)) return;
    if (!item || typeof item !== 'object' || ancestors.has(item)) throw new Error('Invalid collection metadata.');
    if (Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== Array.prototype && Object.getPrototypeOf(item) !== null) throw new Error('Invalid collection metadata.');
    if (Object.getOwnPropertySymbols(item).length) throw new Error('Invalid collection metadata.');
    ancestors.add(item);
    for (const name of Object.getOwnPropertyNames(item)) {
      if (Array.isArray(item) && name === 'length') continue;
      const descriptor = Object.getOwnPropertyDescriptor(item, name);
      if (!descriptor?.enumerable || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) throw new Error('Invalid collection metadata.');
      visit(descriptor.value, depth + 1);
    }
    ancestors.delete(item);
  };
  visit(value, 0);
  const size = new TextEncoder().encode(JSON.stringify(value)).length;
  if (size > IMAGE_COLLECTION_METADATA_LIMIT_BYTES) throw new Error('Collection metadata capacity exceeded.');
  return size;
}

/** Edition reservations and retained artifacts share the ordinary collection's pixel window. */
export function imageCollectionEditionPixelWindow(rows: ImageCollectionRows, projectId: string, collectionId: string): { items: number; pixels: number } {
  let items = 0; let pixels = 0;
  for (const row of rows.sources) {
    if (!isRecord(row) || imageCollectionProjectIdFromKey(row.id) !== projectId || imageCollectionIdFromKey(row.id) !== collectionId
      || !isRecord(row.data) || row.data.tag !== IMAGE_COLLECTION_EDITION_PIXEL_TAG) continue;
    const { width, height } = row.data;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || (width as number) < 1 || (height as number) < 1
      || (width as number) * (height as number) > 2_000_000) throw new Error('Invalid edition pixel window.');
    items++; pixels += (width as number) * (height as number);
  }
  return { items, pixels };
}

export function imageCollectionUsage(rows: ImageCollectionRows): { committedBytes: number; reservedBytes: number; metadataBytes: number; metadataReservedBytes: number; activeItems: number } {
  let committedBytes = 0; let reservedBytes = 0; let metadataBytes = 0; let metadataReservedBytes = 0; let activeItems = 0;
  const perJob = new Map<string, { actual: number; reserved: number }>();
  for (const [kind, values] of Object.entries(rows)) for (const value of values as readonly unknown[]) {
    if (!isRecord(value) || typeof value.id !== 'string') throw new Error('Invalid collection envelope.');
    if (kind === 'headers' && (value.id === IMAGE_COLLECTION_ERASE_ID || keyParts(value.id)?.[0] === 'image-collection-fence')) {
      metadataBytes += imageCollectionMetadataBytes(value); continue;
    }
    const projectId = imageCollectionProjectIdFromKey(value.id); const collectionId = imageCollectionIdFromKey(value.id);
    if (!projectId || !collectionId || value.storageVersion !== 1) throw new Error('Unrecognized collection envelope.');
    const job = collectionHeaderKey(projectId, collectionId); const usage = perJob.get(job) ?? { actual: 0, reserved: 0 };
    let metadata: Record<string, unknown> = value;
    if (kind === 'spool') {
      metadata = { ...value };
      for (const field of ['sourcePng', 'resultPng', 'previewPng', 'overlayPng']) {
        const blob = value[field];
        if (!(blob === null || blob instanceof Blob)) throw new Error('Invalid collection pixel spool.');
        if (blob instanceof Blob) committedBytes += blob.size;
        delete metadata[field];
      }
    } else if (kind === 'sources') {
      if (value.handle !== null && !isOpaqueImageCollectionHandle(value.handle)) throw new Error('Only opaque native filesystem handles may leave metadata accounting.');
      const { handle: _handle, ...rest } = value; metadata = rest;
      if (isRecord(value.data) && value.data.tag === IMAGE_COLLECTION_EDITION_PIXEL_TAG) {
        if (!Number.isSafeInteger(value.data.reservedBytes) || (value.data.reservedBytes as number) < 0) throw new Error('Invalid edition pixel reservation.');
        reservedBytes += value.data.reservedBytes as number;
      }
    }
    if (kind === 'items') {
      if (!isRecord(value.data) || typeof value.data.active !== 'boolean' || !Number.isSafeInteger(value.data.reservedBytes) || (value.data.reservedBytes as number) < 0) throw new Error('Invalid collection item accounting.');
      reservedBytes += value.data.reservedBytes as number;
      if (value.data.active) activeItems += 1;
      metadata = { ...metadata, data: { ...value.data, reservedBytes: Number.MAX_SAFE_INTEGER } };
    }
    if (kind === 'headers') {
      if (!isRecord(value.data) || !Number.isSafeInteger(value.data.metadataReservedBytes) || (value.data.metadataReservedBytes as number) < 0) throw new Error('Invalid collection metadata reservation.');
      if (Object.hasOwn(value.data, 'reference')) {
        const reference = value.data.reference;
        if (!isRecord(reference) || reference.storageTag !== IMAGE_COLLECTION_REFERENCE_STORAGE_TAG || !Number.isSafeInteger(reference.reservedBytes) || (reference.reservedBytes as number) < 0) throw new Error('Invalid collection reference reservation.');
        reservedBytes += reference.reservedBytes as number;
      }
      usage.reserved += value.data.metadataReservedBytes as number;
      metadataReservedBytes += value.data.metadataReservedBytes as number;
      metadata = { ...metadata, data: { ...value.data, metadataReservedBytes: Number.MAX_SAFE_INTEGER } };
    }
    const size = imageCollectionMetadataBytes(metadata); metadataBytes += size; usage.actual += size; perJob.set(job, usage);
  }
  if ([committedBytes, reservedBytes, metadataBytes, metadataReservedBytes].some(value => !Number.isSafeInteger(value))) throw new Error('Invalid collection accounting.');
  if ([...perJob.values()].some(value => value.actual + value.reserved > IMAGE_COLLECTION_METADATA_LIMIT_BYTES)
    || metadataBytes + metadataReservedBytes > IMAGE_COLLECTION_DEVICE_METADATA_LIMIT_BYTES) throw new Error('Collection metadata capacity exceeded.');
  return { committedBytes, reservedBytes, metadataBytes, metadataReservedBytes, activeItems };
}

export function deleteProjectImageCollectionRows(rows: ImageCollectionRows, stores: ImageCollectionStores, projectId: string, rotateFence = true): ImageCollectionRows {
  const remaining = Object.fromEntries(Object.entries(rows).map(([kind, values]) => [kind, (values as readonly unknown[]).filter(value => {
    if (isRecord(value) && imageCollectionProjectIdFromKey(value.id) === projectId) { stores[kind as keyof ImageCollectionStores].delete(value.id as IDBValidKey); return false; }
    return true;
  })])) as unknown as ImageCollectionRows;
  if (!rotateFence) return remaining;
  const fence = { id: collectionForgetKey(projectId), epoch: crypto.randomUUID() }; stores.headers.put(fence);
  return { ...remaining, headers: [...remaining.headers, fence] };
}
export function eraseImageCollectionRows(stores: ImageCollectionStores): ImageCollectionRows {
  for (const store of Object.values(stores)) store.clear();
  const lifecycle = { id: IMAGE_COLLECTION_ERASE_ID, epoch: crypto.randomUUID() }; stores.headers.put(lifecycle);
  return { ...EMPTY_IMAGE_COLLECTION_ROWS, headers: [lifecycle] };
}
