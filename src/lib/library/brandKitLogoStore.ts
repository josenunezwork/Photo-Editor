/**
 * The pixels of brand kit logos: one plain PNG per row in this browser's IndexedDB, under an id that is never reused,
 * so a replaced logo is a new row and a half-finished save can only leave a row no kit points at. Nothing reads this
 * database except Brand Kits and Place Logo; project backups, cloud backup, kit files and Ask never do.
 */
import { inspectPlainPngBytes } from '@/lib/image/plainPng';
import { createIndexedDbEnvelope, idbRequestResult, type IndexedDbEnvelope } from '@/lib/platform/indexedDb';
import { isQuotaExceededError } from '@/lib/platform/errorLog';

import { BRAND_KIT_LIMITS, type BrandKitLogoRef } from './brandKitStore';

/** Listed in `localStores.ts`, so erasing this device's data erases the logos too. */
const DATABASE = 'gimpshop-brand-kits';
const STORE = 'logos';
/** Another tab writes its logo a moment before the kit that points at it; a row this old is nobody's. */
const ORPHAN_AGE_MS = 60 * 60_000;

interface LogoRow {
  readonly id: string;
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly savedAt: number;
}

export type BrandKitLogoWrite =
  | { readonly status: 'saved'; readonly ref: BrandKitLogoRef }
  | { readonly status: 'invalid' | 'full' | 'failed' };

export interface BrandKitLogoStore {
  /** `id`: the one the logo has already, so that a kit is the same kit on every computer. */
  save(png: Uint8Array, now?: number, id?: string): Promise<BrandKitLogoWrite>;
  /** The PNG, or null when the row is gone or no longer the image the kit recorded. */
  read(ref: BrandKitLogoRef): Promise<Uint8Array<ArrayBuffer> | null>;
  /** False when a row could not be deleted; `sweep` takes it out later. */
  remove(ids: readonly string[]): Promise<boolean>;
  /** Deletes rows older than an hour whose id is not in `keep`. */
  sweep(keep: readonly string[], now?: number): Promise<void>;
}

const LIMITS = { maxBytes: BRAND_KIT_LIMITS.maxLogoBytes, maxDimension: BRAND_KIT_LIMITS.maxLogoDimension };

function newLogoId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return `bl-${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

export function createBrandKitLogoStore(indexedDb?: IDBFactory): BrandKitLogoStore {
  const messages = {
    unavailable: 'Brand logo storage is unavailable.',
    openFailed: 'Brand logo storage could not be opened.',
    blocked: 'Brand logo storage is in use by another tab.',
    timeout: 'Brand logo storage took too long to open.',
    transactionAborted: 'Brand logo storage stopped.',
    transactionFailed: 'Brand logo storage failed.',
  };
  const database: IndexedDbEnvelope = createIndexedDbEnvelope({
    databaseName: DATABASE,
    version: 1,
    indexedDb,
    syncOpenFailureFallback: messages.openFailed,
    upgrade: db => { if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' }); },
    messages,
  });
  return {
    async save(png, now = Date.now(), id = newLogoId()) {
      const image = inspectPlainPngBytes(png, LIMITS);
      if (!image) return { status: 'invalid' };
      const row: LogoRow = { id, bytes: png.slice(), width: image.width, height: image.height, savedAt: now };
      try {
        await database.transact(STORE, 'readwrite', tx => idbRequestResult(tx.objectStore(STORE).put(row), messages.transactionFailed));
      } catch (error) {
        return { status: isQuotaExceededError(error) ? 'full' : 'failed' };
      }
      return { status: 'saved', ref: { id: row.id, width: row.width, height: row.height, bytes: row.bytes.byteLength } };
    },
    async read(ref) {
      try {
        const row = await database.transact(STORE, 'readonly', tx =>
          idbRequestResult(tx.objectStore(STORE).get(ref.id) as IDBRequest<LogoRow | undefined>, messages.transactionFailed));
        const image = row && ArrayBuffer.isView(row.bytes) ? inspectPlainPngBytes(new Uint8Array(row.bytes), LIMITS) : null;
        if (!image || image.width !== ref.width || image.height !== ref.height || image.byteLength !== ref.bytes) return null;
        return new Uint8Array(image.bytes);
      } catch {
        return null;
      }
    },
    async remove(ids) {
      if (!ids.length) return true;
      try {
        await database.transact(STORE, 'readwrite', async tx => {
          for (const id of ids) await idbRequestResult(tx.objectStore(STORE).delete(id), messages.transactionFailed);
        });
        return true;
      } catch {
        return false;
      }
    },
    async sweep(keep, now = Date.now()) {
      try {
        await database.transact(STORE, 'readwrite', async tx => {
          const store = tx.objectStore(STORE);
          for (const id of await idbRequestResult(store.getAllKeys(), messages.transactionFailed)) {
            if (typeof id === 'string' && keep.includes(id)) continue;
            const row = await idbRequestResult(store.get(id) as IDBRequest<Partial<LogoRow> | undefined>, messages.transactionFailed);
            if (typeof row?.savedAt === 'number' && now - row.savedAt < ORPHAN_AGE_MS) continue;
            await idbRequestResult(store.delete(id), messages.transactionFailed);
          }
        });
      } catch {
        // Leftovers take room but show nowhere; the next visit tries again.
      }
    },
  };
}
