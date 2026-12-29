import {
  decodeRecoveryPixelResource,
  encodeRecoveryPixelResource,
  type DecodedRecoveryPixelResource,
  type EncodedRecoveryPixelResource,
  type RecoveryPixelEncodeInputKind,
  type RecoveryPixelResourceFormat,
} from './recoveryResourceCodec';
import {
  decodeRecoveryPixelResourceOutcomeAsync,
  encodeRecoveryPixelResourceAsync,
  verifyRecoveryPixelResourceAsync,
} from './recoveryResourceClient';
import { getRecoveryResourcePoolSize } from './recoveryResourcePoolSize';
import type {
  IndexedDbTileStore,
  LoadedRecoveryResourceRecord,
  StoredRecoveryResourceRecord,
} from './tileStore';

/** Dispatched when background verification finds a damaged recovery row whose pixels must be re-read from the live editor. */
export const RECOVERY_REPAIR_NEEDED_EVENT = 'gimpshop:recovery-repair-needed';

export interface ResourceRepairPixelInput {
  readonly kind: RecoveryPixelEncodeInputKind;
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

const inFlightByKey = new Map<string, Promise<void>>();
const allActiveChecks = new Set<Promise<void>>();

function checkKey(databaseName: string, contentHash: string): string {
  return `${databaseName}\0${contentHash}`;
}

/** Waits for any in-flight verification/repair on `(databaseName, contentHash)`. True when one was awaited. */
export async function awaitInFlightResourceVerification(databaseName: string, contentHash: string): Promise<boolean> {
  const pending = inFlightByKey.get(checkKey(databaseName, contentHash));
  if (!pending) return false;
  await pending.catch(() => undefined);
  return true;
}

/** Resolves once all scheduled background resource integrity checks have settled. */
export async function whenResourceIntegrityChecksIdle(): Promise<void> {
  while (allActiveChecks.size > 0) {
    await Promise.all([...allActiveChecks].map((promise) => promise.catch(() => undefined)));
  }
}

async function encodeRepairResource(input: ResourceRepairPixelInput): Promise<EncodedRecoveryPixelResource> {
  try {
    return await encodeRecoveryPixelResourceAsync({
      kind: input.kind,
      width: input.width,
      height: input.height,
      pixels: input.pixels,
    });
  } catch {
    return encodeRecoveryPixelResource({
      kind: input.kind,
      width: input.width,
      height: input.height,
      pixels: input.pixels,
    });
  }
}

function buildStoredRecord(
  encoded: EncodedRecoveryPixelResource,
  savedAt: number,
  asBlob: boolean,
): StoredRecoveryResourceRecord | null {
  const bytes = encoded.compressed;
  if (!bytes) return null;
  const data: Blob | Uint8Array = asBlob
    ? new Blob([new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength)])
    : bytes;
  return {
    contentHash: encoded.contentHash,
    format: encoded.format,
    ...(encoded.recordVersion !== undefined ? { recordVersion: encoded.recordVersion } : {}),
    width: encoded.width,
    height: encoded.height,
    rawByteLength: encoded.rawByteLength,
    byteLength: encoded.byteLength,
    compression: encoded.compression,
    compressedChecksum: encoded.compressedChecksum,
    data,
    savedAt,
  };
}

/**
 * Loads and decodes a stored CAS resource, distinguishing worker crashes from corrupt rows,
 * marking verified or corrupt state in `store`, and waiting once if an in-flight post-save
 * repair for that hash is already finishing.
 */
export async function decodeVerifiedCasResource(
  store: IndexedDbTileStore,
  ref: {
    readonly contentHash: string;
    readonly format: RecoveryPixelResourceFormat;
    readonly width: number;
    readonly height: number;
  },
): Promise<DecodedRecoveryPixelResource | null> {
  const tryDecode = async (): Promise<'missing' | 'mismatch' | 'corrupt' | DecodedRecoveryPixelResource> => {
    const loaded = await store.loadCasResource(ref.contentHash);
    if (!loaded) return store.isResourceCorrupt(ref.contentHash) ? 'corrupt' : 'missing';
    if (loaded.format !== ref.format || loaded.width !== ref.width || loaded.height !== ref.height) {
      return 'mismatch';
    }
    const outcome = await decodeRecoveryPixelResourceOutcomeAsync(loaded);
    if (outcome.status === 'ok') {
      store.markResourceVerified(ref.contentHash);
      return outcome.decoded;
    }
    if (outcome.status === 'worker-failed') {
      const reread = await store.loadCasResource(ref.contentHash);
      if (!reread) return store.isResourceCorrupt(ref.contentHash) ? 'corrupt' : 'missing';
      const fallback = decodeRecoveryPixelResource(reread);
      if (fallback) {
        store.markResourceVerified(ref.contentHash);
        return fallback;
      }
    }
    return 'corrupt';
  };

  let result = await tryDecode();
  if (result === 'corrupt' && await awaitInFlightResourceVerification(store.databaseName, ref.contentHash)) {
    result = await tryDecode();
  }
  if (typeof result === 'string') {
    if (result === 'corrupt') store.markResourceCorrupt(ref.contentHash);
    return null;
  }
  return result;
}

/** Synchronous verified decode for eager/sync recovery reads; marks verified or corrupt on `store`. */
export function decodeVerifiedRecoveryResourceSync(
  store: IndexedDbTileStore,
  stored: LoadedRecoveryResourceRecord,
): DecodedRecoveryPixelResource | null {
  const decoded = decodeRecoveryPixelResource(stored);
  if (decoded) store.markResourceVerified(stored.contentHash);
  else store.markResourceCorrupt(stored.contentHash);
  return decoded;
}

/**
 * Decodes an already-read recovery resource off-thread, retrying from IndexedDB inline when a
 * worker dies after receiving transferred bytes, and marking genuine content corruption on `store`.
 */
export async function decodeVerifiedRecoveryResource(
  store: IndexedDbTileStore,
  stored: LoadedRecoveryResourceRecord,
  transferInput: boolean,
): Promise<DecodedRecoveryPixelResource | null> {
  const outcome = await decodeRecoveryPixelResourceOutcomeAsync({ ...stored, transferInput });
  if (outcome.status === 'ok') {
    store.markResourceVerified(stored.contentHash);
    return outcome.decoded;
  }

  const rereadAndDecodeInline = async (): Promise<'missing' | 'corrupt' | DecodedRecoveryPixelResource> => {
    const reread = await store.loadRecoveryResource(stored.contentHash);
    if (reread === 'missing') return 'missing';
    if (reread === null) return 'corrupt';
    const decoded = decodeRecoveryPixelResource(reread);
    if (decoded) {
      store.markResourceVerified(stored.contentHash);
      return decoded;
    }
    return 'corrupt';
  };

  if (outcome.status === 'worker-failed') {
    const retried = await rereadAndDecodeInline();
    if (typeof retried !== 'string') return retried;
    if (retried === 'missing') return null;
  }

  if (await awaitInFlightResourceVerification(store.databaseName, stored.contentHash)) {
    const repaired = await rereadAndDecodeInline();
    if (typeof repaired !== 'string') return repaired;
    if (repaired === 'missing') return null;
  }

  store.markResourceCorrupt(stored.contentHash);
  return null;
}

interface ScheduleReusedVerificationOptions {
  readonly store: IndexedDbTileStore;
  readonly storage: 'cas' | 'recovery';
  readonly reusedHashes: readonly string[];
  readonly repairSources?: ReadonlyMap<string, ResourceRepairPixelInput>;
  readonly savedAt?: number;
  readonly onUnrepairedCorrupt?: (corruptHashes: readonly string[]) => void;
}

/**
 * Checks reused content-addressed rows once per session in the recovery worker after a save has
 * answered. Any row that fails verification is marked corrupt and rewritten immediately while good
 * pixels remain available, or reported via `onUnrepairedCorrupt` so the caller can re-read and rewrite it.
 */
export function scheduleReusedResourceVerification({
  store,
  storage,
  reusedHashes,
  repairSources,
  savedAt = Date.now(),
  onUnrepairedCorrupt,
}: ScheduleReusedVerificationOptions): void {
  const databaseName = store.databaseName;
  const targets: string[] = [];
  const seen = new Set<string>();
  for (const hash of reusedHashes) {
    if (!hash || seen.has(hash) || store.isResourceVerified(hash)) continue;
    if (inFlightByKey.has(checkKey(databaseName, hash))) continue;
    seen.add(hash);
    targets.push(hash);
  }
  if (targets.length === 0) return;

  const unrepairedCorrupt: string[] = [];
  const resolvers = new Map<string, () => void>();
  for (const hash of targets) {
    let done!: () => void;
    const gate = new Promise<void>((resolve) => { done = resolve; });
    inFlightByKey.set(checkKey(databaseName, hash), gate);
    resolvers.set(hash, done);
  }

  const verifyOne = async (hash: string): Promise<void> => {
    try {
      const readRow = async (): Promise<LoadedRecoveryResourceRecord | 'missing' | null> => (
        storage === 'cas'
          ? (await store.loadCasResource(hash)) ?? (store.isResourceCorrupt(hash) ? null : 'missing')
          : store.loadRecoveryResource(hash)
      );
      const loaded = await readRow();
      if (loaded === 'missing') return;

      let status: 'ok' | 'corrupt';
      if (loaded === null) {
        status = 'corrupt';
      } else {
        const outcome = await verifyRecoveryPixelResourceAsync({ ...loaded, transferInput: true });
        if (outcome === 'worker-failed') {
          const reread = await readRow();
          if (reread === 'missing') return;
          status = reread !== null && decodeRecoveryPixelResource(reread) !== null ? 'ok' : 'corrupt';
        } else {
          status = outcome;
        }
      }

      if (status === 'ok') {
        store.markResourceVerified(hash);
        return;
      }

      store.markResourceCorrupt(hash);
      const source = repairSources?.get(hash);
      if (source && source.pixels.byteLength > 0) {
        const encoded = await encodeRepairResource(source);
        if (encoded.contentHash === hash) {
          const record = buildStoredRecord(encoded, savedAt, storage === 'recovery');
          if (record) {
            const replaced = storage === 'cas'
              ? await store.replaceStoredCasResource(record)
              : await store.replaceStoredRecoveryResource(record);
            if (replaced) {
              store.markResourceVerified(hash);
              return;
            }
          }
        }
      }
      unrepairedCorrupt.push(hash);
    } catch {
      // Best-effort post-save verification; storage/teardown errors never surface as unhandled rejections.
    } finally {
      inFlightByKey.delete(checkKey(databaseName, hash));
      resolvers.get(hash)?.();
    }
  };

  const batchPromise = (async () => {
    try {
      const concurrency = Math.min(getRecoveryResourcePoolSize(), targets.length);
      let nextIndex = 0;
      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          while (nextIndex < targets.length) {
            const hash = targets[nextIndex]!;
            nextIndex += 1;
            await verifyOne(hash);
          }
        }),
      );
      if (unrepairedCorrupt.length > 0) {
        onUnrepairedCorrupt?.(unrepairedCorrupt);
      }
    } catch {
      // Ensure every per-hash waiter settles even if scheduling fails unexpectedly.
      for (const hash of targets) {
        inFlightByKey.delete(checkKey(databaseName, hash));
        resolvers.get(hash)?.();
      }
    }
  })();

  allActiveChecks.add(batchPromise);
  void batchPromise.finally(() => { allActiveChecks.delete(batchPromise); });
}
