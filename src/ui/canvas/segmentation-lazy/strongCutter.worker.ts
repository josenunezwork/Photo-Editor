/**
 * The stronger cut-out model on this device (strongCutterModel.ts), in a worker of its own: one for the whole page, one photo
 * after the other, for it needs about 4 GB while it works. It speaks the protocol of the finder of before
 * (objectSegmentationPort.ts), so whoever asks need not know which of the two answers.
 */
import type { ObjectSegmentationControl, ObjectSegmentationReply, ObjectSegmentationRequest } from '@/lib/segmentation/objectSegmentationPort';
import type { SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import { STRONG_MODEL_FILE, STRONG_RUNTIME_FILE, type PinnedFile } from '@/lib/segmentation/strongCutterModel';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';

import { loadSalientObjectModelBytes as loadPinned, openModelCache } from './objectSegmentationRuntime';
import type { FromStrongWorker, StrongFetched, ToStrongWorker } from './strongCutterClient';
import { openStrongCutter, type StrongLook } from './strongCutterNet';

const NOT_HERE = 'The stronger cut-out model is not on this device.';
/** Nothing is fetched here but on a press: a file that is not here, or came to harm, is only missed. */
const refuse: typeof fetch = () => Promise.reject(new Error(NOT_HERE));
const say = (message: FromStrongWorker): void => { self.postMessage(message); };

/** `withSpare`: the finder of before along with it, only kept and not started. */
async function bringFiles(withSpare: boolean, signal: AbortSignal): Promise<StrongFetched> {
  let before = 0;
  const total = STRONG_MODEL_FILE.byteLength + STRONG_RUNTIME_FILE.byteLength + (withSpare ? SALIENT_OBJECT_MODEL.byteLength : 0), one = async (file: PinnedFile): Promise<void> => {
    await loadPinned({ signal, onProgress: (progress) => { if (progress) say({ progress: { loaded: before + progress.loaded, total } }); } }, file);
    before += file.byteLength;
  };
  // The small one first: where its address is closed, nobody waits for the large one.
  await one(STRONG_RUNTIME_FILE);
  await one(STRONG_MODEL_FILE);
  // It is read from the store at every start, so one that could not be stored is not here.
  const cache = await openModelCache(caches), kept = await Promise.all([STRONG_RUNTIME_FILE, STRONG_MODEL_FILE].map(({ url }) => cache?.match(url)));
  if (!kept.every(Boolean)) return 'no-room';
  // The better one is here: whatever becomes of the other, the wish goes on.
  if (withSpare) await one(SALIENT_OBJECT_MODEL).catch(() => { signal.throwIfAborted(); });
  return 'here';
}

let opened: Promise<StrongLook> | null = null;
const open = async (): Promise<StrongLook> => openStrongCutter(await loadPinned({ fetch: refuse }, STRONG_RUNTIME_FILE) as Uint8Array<ArrayBuffer>, await loadPinned({ fetch: refuse }, STRONG_MODEL_FILE) as Uint8Array<ArrayBuffer>);

/** The last masks by what was looked at: a box that takes in the whole photo gives the near look and the wide one the same picture, and a second try with other words the same part. The same picture always gives the same mask. */
const KEPT = 12, kept = new Map<string, SalientObjectProbability>();
async function lookOnce(look: StrongLook, input: Float32Array): Promise<SalientObjectProbability> {
  const key = new Uint32Array(await crypto.subtle.digest('SHA-256', input as Float32Array<ArrayBuffer>)).join(' '), made = kept.get(key) ?? await look(input);
  kept.delete(key); kept.set(key, made);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  // Who gets it may take its bytes away.
  return { ...made, alpha: made.alpha.slice() };
}

const connections = new Map<number, { readonly port: MessagePort; readonly gone: AbortController }>();
let queue: Promise<unknown> = Promise.resolve(), fetching: AbortController | null = null;

function attach(id: number, port: MessagePort): void {
  const gone = new AbortController();
  connections.set(id, { port, gone });
  port.onmessage = ({ data }: MessageEvent<ObjectSegmentationRequest>) => {
    say({ busy: 1 });
    queue = queue.then(async () => {
      if (gone.signal.aborted) return;
      let reply: ObjectSegmentationReply;
      try {
        if (data.kind !== 'object') throw new Error('This model finds things only.');
        opened ??= open();
        reply = { id: data.id, value: await lookOnce(await opened, data.input) };
      } catch (error) {
        opened = null;
        say({ broke: true });
        reply = { id: data.id, error: error instanceof Error ? error.message : NOT_HERE };
      }
      if (!gone.signal.aborted) port.postMessage(reply, 'value' in reply ? [(reply.value as SalientObjectProbability).alpha.buffer as ArrayBuffer] : []);
    }).finally(() => { say({ busy: -1 }); });
  };
}

self.onmessage = ({ data }: MessageEvent<ToStrongWorker | ObjectSegmentationControl>) => {
  if (data.kind === 'attach') attach(data.id, data.port);
  else if (data.kind === 'detach') { const one = connections.get(data.id); one?.gone.abort(); one?.port.close(); connections.delete(data.id); }
  else if (data.kind === 'stop') fetching?.abort();
  else if (data.kind === 'warm') {
    say({ busy: 1 });
    queue = queue.then(async () => { try { await (opened ??= open()); } catch { opened = null; say({ broke: true }); } }).finally(() => { say({ busy: -1 }); });
  }
  else {
    const mine = fetching = new AbortController();
    bringFiles(data.withSpare === true, mine.signal).then((fetched) => { say({ fetched }); }, () => { say({ fetched: 'failed' }); });
  }
};
