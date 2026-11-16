const MAX_ACTIVE_DECODES = 2;
let activeDecodes = 0;

type WaitingDecode = {
  readonly signal: AbortSignal | undefined;
  readonly admit: () => void;
  readonly abort: () => void;
};
const waiting: WaitingDecode[] = [];

function acquire(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (activeDecodes < MAX_ACTIVE_DECODES) {
    activeDecodes += 1;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const entry: WaitingDecode = {
      signal,
      admit: resolve,
      abort: () => {
        const index = waiting.indexOf(entry);
        if (index !== -1) waiting.splice(index, 1);
        signal?.removeEventListener('abort', entry.abort);
        reject(signal?.reason);
      },
    };
    waiting.push(entry);
    signal?.addEventListener('abort', entry.abort, { once: true });
  });
}

function release() {
  activeDecodes -= 1;
  const next = waiting.shift();
  if (!next) return;
  next.signal?.removeEventListener('abort', next.abort);
  activeDecodes += 1;
  next.admit();
}

/** Native decoders cannot abort mid-read; keep their slots across replacement Cull lifetimes. */
export async function withCullDecodeSlot<T>(signal: AbortSignal | undefined, decode: () => Promise<T>): Promise<T> {
  await acquire(signal);
  try {
    signal?.throwIfAborted();
    return await decode();
  } finally {
    release();
  }
}
