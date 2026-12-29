export type ResourcePageFileRequest =
  | { readonly type: 'open'; readonly file: FileSystemFileHandle }
  | { readonly type: 'write'; readonly buffer: ArrayBuffer; readonly at: number }
  | { readonly type: 'close' };

export interface ResourcePageFileWriter {
  /** Takes the bytes: a view of a whole buffer is empty afterwards. */
  write(data: Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

/**
 * Writes the file from a worker, whose synchronous handle takes a strip several times faster than `createWritable`: that one
 * hands every byte to the browser's file process. Null where the browser has no such worker or handle.
 */
export async function openResourcePageFileWriter(file: FileSystemFileHandle): Promise<ResourcePageFileWriter | null> {
  if (typeof Worker === 'undefined') return null;
  let worker: Worker;
  try { worker = new Worker(new URL('./resourcePageFile.worker.ts', import.meta.url), { type: 'module' }); } catch { return null; }
  const ask = (request: ResourcePageFileRequest, transfer: Transferable[] = []) => new Promise<void>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<{ error?: unknown }>) => { if (data.error === undefined) resolve(); else reject(data.error); };
    worker.onerror = () => reject(new Error('The local photo page could not be written.'));
    worker.postMessage(request, transfer);
  });
  // The open handle locks the file, so it is closed before the worker goes and the caller removes or reads the file.
  const close = async () => { try { await ask({ type: 'close' }); } finally { worker.terminate(); } };
  try { await ask({ type: 'open', file }); } catch { worker.terminate(); return null; }
  let at = 0;
  return {
    write: async data => {
      const start = at;
      at += data.byteLength;
      const buffer = data.byteLength === data.buffer.byteLength ? data.buffer : data.slice().buffer;
      await ask({ type: 'write', buffer, at: start }, [buffer]);
    },
    close,
    abort: close,
  };
}
