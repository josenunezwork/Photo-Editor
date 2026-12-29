import type { ResourcePageFileRequest } from './resourcePageFileWriter';

interface SyncFile { write(data: Uint8Array, options: { at: number }): number; truncate(size: number): void; close(): void }
interface Scope { onmessage: ((event: MessageEvent<ResourcePageFileRequest>) => void) | null; postMessage(message: { error?: unknown }): void }

const scope = self as unknown as Scope;
let file: SyncFile | null = null;

async function answer(request: ResourcePageFileRequest): Promise<void> {
  if (request.type === 'open') {
    file = await (request.file as unknown as { createSyncAccessHandle(): Promise<SyncFile> }).createSyncAccessHandle();
    file.truncate(0);
  } else if (request.type === 'close') {
    file?.close();
    file = null;
  } else {
    // A full disk may take a part of the strip without a word.
    if (file?.write(new Uint8Array(request.buffer), { at: request.at }) !== request.buffer.byteLength) throw new DOMException('The local photo page is incomplete.', 'QuotaExceededError');
  }
}

scope.onmessage = ({ data }) => { answer(data).then(() => scope.postMessage({}), (error: unknown) => scope.postMessage({ error })); };
