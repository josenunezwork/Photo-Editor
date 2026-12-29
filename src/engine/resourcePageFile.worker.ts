import type { ResourcePageFileAnswer, ResourcePageFileRequest } from './resourcePageFileAccess';

interface SyncFile {
  read(data: Uint8Array, options: { at: number }): number;
  write(data: Uint8Array, options: { at: number }): number;
  truncate(size: number): void;
  close(): void;
}
interface Scope { onmessage: ((event: MessageEvent<ResourcePageFileRequest>) => void) | null; postMessage(message: ResourcePageFileAnswer, transfer?: Transferable[]): void }

const scope = self as unknown as Scope;
let file: SyncFile | null = null;

async function answer(request: ResourcePageFileRequest): Promise<ArrayBuffer | undefined> {
  if (request.type === 'open') {
    file = await (request.file as unknown as { createSyncAccessHandle(): Promise<SyncFile> }).createSyncAccessHandle();
    if (request.empty) file.truncate(0);
  } else if (request.type === 'close') {
    file?.close();
    file = null;
  } else if (request.type === 'read') {
    const buffer = new ArrayBuffer(request.byteLength);
    if (file?.read(new Uint8Array(buffer), { at: request.at }) !== request.byteLength) throw new Error('The local photo page is incomplete.');
    return buffer;
  } else {
    // A full disk may take a part of the strip without a word.
    if (file?.write(new Uint8Array(request.buffer), { at: request.at }) !== request.buffer.byteLength) throw new DOMException('The local photo page is incomplete.', 'QuotaExceededError');
  }
  return undefined;
}

scope.onmessage = ({ data }) => {
  answer(data).then(buffer => { if (buffer) scope.postMessage({ buffer }, [buffer]); else scope.postMessage({}); }, (error: unknown) => scope.postMessage({ error }));
};
