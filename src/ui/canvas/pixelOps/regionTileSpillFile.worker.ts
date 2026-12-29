/**
 * Undo pixels to and from their file on this device, with the handle only a worker may hold: several times faster
 * than a page's writable, which writes a second file and swaps it in. The file is the same either way.
 */
export interface SpillFileRequest { readonly id: number; readonly directory: string; readonly name: string; readonly bytes: Uint8Array<ArrayBuffer> | null }
/** The worker's first answer has id 0 and says only that it has started. */
export interface SpillFileAnswer { readonly id: number; readonly bytes?: Uint8Array<ArrayBuffer>; readonly error?: { readonly name: string; readonly message: string } }

interface SyncFile { getSize(): number; read(into: Uint8Array, at: { at: number }): number; write(from: Uint8Array, at: { at: number }): number; truncate(size: number): void; close(): void }

async function handle({ directory, name, bytes }: SpillFileRequest): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(directory);
  const entry = await folder.getFileHandle(name, { create: bytes !== null }) as FileSystemFileHandle & { createSyncAccessHandle(): Promise<SyncFile> };
  const file = await entry.createSyncAccessHandle();
  try {
    if (!bytes) {
      const read = new Uint8Array(file.getSize());
      if (file.read(read, { at: 0 }) !== read.byteLength) throw new Error('The Undo file is incomplete.');
      return read;
    }
    file.truncate(0);
    // A full disk may take a part and say so only by the count.
    if (file.write(bytes, { at: 0 }) !== bytes.byteLength) throw new DOMException('The Undo file was not written whole.', 'QuotaExceededError');
    return undefined;
  } finally { file.close(); }
}

self.onmessage = ({ data }: MessageEvent<SpillFileRequest>) => {
  handle(data).then(
    bytes => { self.postMessage({ id: data.id, ...(bytes ? { bytes } : {}) } satisfies SpillFileAnswer, { transfer: bytes ? [bytes.buffer] : [] }); },
    (error: unknown) => { const { name, message } = error instanceof Error || error instanceof DOMException ? error : new Error(String(error)); self.postMessage({ id: data.id, error: { name, message } } satisfies SpillFileAnswer); },
  );
};

self.postMessage({ id: 0 } satisfies SpillFileAnswer);
