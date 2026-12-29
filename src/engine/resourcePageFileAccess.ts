export type ResourcePageFileRequest =
  | { readonly type: 'open'; readonly file: FileSystemFileHandle; readonly empty: boolean }
  | { readonly type: 'write'; readonly buffer: ArrayBuffer; readonly at: number }
  | { readonly type: 'read'; readonly at: number; readonly byteLength: number }
  | { readonly type: 'close' };

export interface ResourcePageFileAnswer { readonly error?: unknown; readonly buffer?: ArrayBuffer }

export interface ResourcePageFileAccess {
  /** Adds to the end. Takes the bytes: a view of a whole buffer is empty afterwards. */
  write(data: Uint8Array<ArrayBuffer>): Promise<void>;
  read(at: number, byteLength: number): Promise<ArrayBuffer>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

/**
 * Opens the file in a worker, whose synchronous handle takes and gives a strip several times faster than `createWritable`
 * and `Blob`: those hand every byte to the browser's file process. `write` empties the file first. The file is locked until
 * it is closed. Null where the browser has no such worker or handle.
 */
export async function openResourcePageFile(file: FileSystemFileHandle, purpose: 'read' | 'write'): Promise<ResourcePageFileAccess | null> {
  if (typeof Worker === 'undefined') return null;
  let worker: Worker;
  try { worker = new Worker(new URL('./resourcePageFile.worker.ts', import.meta.url), { type: 'module' }); } catch { return null; }
  // The worker answers in the order it is asked.
  const waiting: { resolve: (answer: ResourcePageFileAnswer) => void; reject: (error: unknown) => void }[] = [];
  worker.onmessage = ({ data }: MessageEvent<ResourcePageFileAnswer>) => {
    const asked = waiting.shift();
    if (data.error === undefined) asked?.resolve(data); else asked?.reject(data.error);
  };
  worker.onerror = () => { for (const { reject } of waiting.splice(0)) reject(new Error('The local photo page could not be reached.')); };
  const ask = (request: ResourcePageFileRequest, transfer: Transferable[] = []) => new Promise<ResourcePageFileAnswer>((resolve, reject) => {
    waiting.push({ resolve, reject });
    worker.postMessage(request, transfer);
  });
  // Closed before the worker goes, and before the caller removes or reads the file.
  const close = async () => { try { await ask({ type: 'close' }); } finally { worker.terminate(); } };
  try { await ask({ type: 'open', file, empty: purpose === 'write' }); } catch { worker.terminate(); return null; }
  let end = 0;
  return {
    write: async data => {
      const at = end;
      end += data.byteLength;
      const buffer = data.byteLength === data.buffer.byteLength ? data.buffer : data.slice().buffer;
      await ask({ type: 'write', buffer, at }, [buffer]);
    },
    read: async (at, byteLength) => (await ask({ type: 'read', at, byteLength })).buffer ?? new ArrayBuffer(0),
    close,
    abort: close,
  };
}
