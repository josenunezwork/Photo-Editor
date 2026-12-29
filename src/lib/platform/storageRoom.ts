/**
 * How much this app stores and may store on this device, as the browser says it. The browser answers by going through
 * every stored file and holds up the store meanwhile: 50 ms with a year of a shop's photos. So an answer with plenty of
 * room left is used again for a while, and a question about the exact figure (`fresh`) always goes to the browser. A
 * write the browser refuses is refused as before, whatever the kept answer says.
 */
export interface StorageRoom { readonly usage?: number; readonly quota?: number }

const PLENTY_BYTES = 2 * 1024 ** 3;
const GOOD_FOR_MS = 10 * 60_000;

let kept: { readonly from: StorageManager['estimate']; readonly at: number; readonly answer: StorageRoom } | null = null;
let asking: { readonly from: StorageManager['estimate']; readonly answer: Promise<StorageRoom> } | null = null;

/** Counts bytes about to be stored against the kept answer; the browser is asked again once room could be short. */
export function noteStoredBytes(bytes: number): void {
  if (!kept) return;
  const { usage = 0, quota = 0 } = kept.answer;
  const answer = { usage: usage + bytes, quota };
  kept = quota - answer.usage > PLENTY_BYTES ? { ...kept, answer } : null;
}

/** Null where the browser does not say. Rejects when it fails to. */
export function storageRoom({ fresh = false }: { readonly fresh?: boolean } = {}): Promise<StorageRoom> | null {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage as StorageManager | undefined;
  if (typeof storage?.estimate !== 'function') return null;
  const from = storage.estimate;
  if (!fresh && kept?.from === from && Date.now() - kept.at < GOOD_FOR_MS) return Promise.resolve(kept.answer);
  if (asking?.from === from) return asking.answer;
  const at = Date.now();
  const answer = (async () => {
    try {
      const said: StorageRoom = await storage.estimate();
      kept = typeof said.quota === 'number' && said.quota - (said.usage ?? 0) > PLENTY_BYTES ? { from, at, answer: said } : null;
      return said;
    } finally { asking = null; }
  })();
  asking = { from, answer };
  return answer;
}
