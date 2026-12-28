import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';
import { mendNamedFolds } from '@/lib/restoreOldPhoto/mendNamedFolds';
import { readOldPhoto } from '@/lib/restoreOldPhoto/readOldPhoto';
import type { OldPhoto } from '@/lib/restoreOldPhoto/restoreTypes';

import type { RestoreWorkerMessage, RestoreWorkerResponse } from './restoreWorkerProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<RestoreWorkerMessage>) => void) | null;
  postMessage: (message: RestoreWorkerResponse, transfer?: Transferable[]) => void;
};

/** Everything large in the answer, handed over instead of copied. */
const buffersOf = ({ straight, dust, lines, faintLines, torn, stains, stainRims, small }: OldPhoto): Transferable[] => [...new Set([
  straight, ...[...dust, ...lines, ...faintLines, ...torn, ...stainRims].map(({ data }) => data), ...stains.flatMap(({ cover, extra }) => [cover, ...(extra?.map((part) => part.cover) ?? [])]), ...[small.photo, small.angle, small.dust, small.lines, small.faintLines, small.torn, small.stainRims].map((picture) => picture?.data),
].flatMap((bytes) => (bytes ? [bytes.buffer as ArrayBuffer] : [])))];

scope.onmessage = async ({ data }) => {
  try {
    if ('kind' in data && data.kind === 'fold') { scope.postMessage({ kind: 'folded', fold: null }); return; }
    const native = await loadTextureFillWasm(), { width, height, pixels } = data;
    if (data.kind === 'named-folds') {
      const mended = mendNamedFolds({ width, height, data: new Uint8Array(pixels) }, data.box, native);
      scope.postMessage({ kind: 'mended', mended }, mended.patches.map((patch) => patch.data.buffer as ArrayBuffer));
      return;
    }
    const old = readOldPhoto({ width, height, data: new Uint8Array(pixels) }, { native, mayStraighten: data.mayStraighten, onProgress: (share) => scope.postMessage({ kind: 'progress', share }) });
    scope.postMessage({ kind: 'read', old }, buffersOf(old));
  } catch {
    scope.postMessage({ kind: 'failed' });
  }
};
