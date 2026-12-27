import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';
import { readOldPhoto } from '@/lib/restoreOldPhoto/readOldPhoto';
import type { OldPhoto } from '@/lib/restoreOldPhoto/restoreTypes';

import type { RestoreWorkerRequest, RestoreWorkerResponse } from './restoreWorkerProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<RestoreWorkerRequest>) => void) | null;
  postMessage: (message: RestoreWorkerResponse, transfer?: Transferable[]) => void;
};

/** Everything large in the answer, handed over instead of copied. */
const buffersOf = ({ straight, dust, lines, stains, small }: OldPhoto): Transferable[] => [...new Set([
  straight, ...[...dust, ...lines].map(({ data }) => data), ...stains.flatMap(({ cover, extra }) => [cover, ...(extra?.map((part) => part.cover) ?? [])]), ...[small.photo, small.angle, small.dust, small.lines].map((picture) => picture?.data),
].flatMap((bytes) => (bytes ? [bytes.buffer as ArrayBuffer] : [])))];

scope.onmessage = async ({ data: { width, height, pixels, mayStraighten } }) => {
  try {
    const native = await loadTextureFillWasm();
    const old = readOldPhoto({ width, height, data: new Uint8Array(pixels) }, { native, mayStraighten, onProgress: (share) => scope.postMessage({ kind: 'progress', share }) });
    scope.postMessage({ kind: 'read', old }, buffersOf(old));
  } catch {
    scope.postMessage({ kind: 'failed' });
  }
};
