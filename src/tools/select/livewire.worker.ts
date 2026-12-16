import {
  buildCostMap,
  computeLivewireLinkField,
  regionExceedsBudget,
  type LivewireRegion,
  type LivewireWorkerRequest,
  type LivewireWorkerResponse,
} from './livewire';

interface LivewireWorkerScope {
  addEventListener?: (type: 'message', listener: (event: MessageEvent) => void) => void;
  postMessage: (message: LivewireWorkerResponse, transfer: Transferable[]) => void;
}

interface RetainedLivewireSource {
  readonly sourceKey: string;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

function isValidRegion(value: unknown): value is LivewireRegion {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<LivewireRegion>;
  return Number.isInteger(candidate.x)
    && Number.isInteger(candidate.y)
    && Number.isInteger(candidate.width)
    && Number.isInteger(candidate.height)
    && (candidate.width ?? 0) > 0
    && (candidate.height ?? 0) > 0;
}

function isValidAnchor(value: unknown): value is { x: number; y: number } {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { x?: unknown; y?: unknown };
  return typeof candidate.x === 'number'
    && Number.isFinite(candidate.x)
    && typeof candidate.y === 'number'
    && Number.isFinite(candidate.y);
}

/**
 * Stateful worker message handler for Magnetic Lasso livewire solves.
 *
 * Retains one uploaded RGBA source buffer per `sourceKey` and computes
 * `buildCostMap` + `computeLivewireLinkField` off the main thread, transferring
 * back only the `Int8Array` link field so `traceLivewirePath` stays synchronous.
 */
export function createLivewireWorkerSession(): (
  raw: unknown,
  post: (message: LivewireWorkerResponse, transfer: Transferable[]) => void,
) => void {
  let retainedSource = null as RetainedLivewireSource | null;

  return (raw, post) => {
    if (typeof raw !== 'object' || raw === null) return;
    const request = raw as Partial<LivewireWorkerRequest>;
    if (
      request.kind !== 'compute'
      || !Number.isInteger(request.requestId)
      || !Number.isInteger(request.generation)
    ) {
      return;
    }

    const requestId = request.requestId!;
    const generation = request.generation!;

    if (
      typeof request.sourceKey !== 'string'
      || !isValidAnchor(request.anchor)
      || !isValidRegion(request.region)
      || typeof request.contrast !== 'number'
      || !Number.isFinite(request.contrast)
    ) {
      post({ kind: 'failed', requestId, generation, reason: 'bad-request' }, []);
      return;
    }

    if (request.uploadSource) {
      const upload = request.uploadSource;
      if (
        typeof upload.sourceKey !== 'string'
        || !Number.isInteger(upload.width)
        || !Number.isInteger(upload.height)
        || upload.width <= 0
        || upload.height <= 0
        || !(upload.pixels instanceof ArrayBuffer)
        || upload.pixels.byteLength !== upload.width * upload.height * 4
      ) {
        post({ kind: 'failed', requestId, generation, reason: 'bad-request' }, []);
        return;
      }

      retainedSource = {
        sourceKey: upload.sourceKey,
        width: upload.width,
        height: upload.height,
        data: new Uint8Array(upload.pixels),
      };
    }

    if (!retainedSource || retainedSource.sourceKey !== request.sourceKey) {
      post({ kind: 'failed', requestId, generation, reason: 'missing-source' }, []);
      return;
    }

    if (regionExceedsBudget(request.region)) {
      post({ kind: 'failed', requestId, generation, reason: 'over-budget' }, []);
      return;
    }

    try {
      const map = buildCostMap(retainedSource, request.region, { contrast: request.contrast });
      const field = computeLivewireLinkField(map, request.anchor);
      const linkArray = field.link.buffer instanceof ArrayBuffer
        && field.link.byteOffset === 0
        && field.link.byteLength === field.link.buffer.byteLength
        ? field.link
        : field.link.slice();
      const linkBuffer = linkArray.buffer as ArrayBuffer;

      post({
        kind: 'ok',
        requestId,
        generation,
        region: field.map,
        seed: field.seed,
        linkBuffer,
      }, [linkBuffer]);
    } catch {
      post({ kind: 'failed', requestId, generation, reason: 'kernel-threw' }, []);
    }
  };
}

const scope = globalThis as unknown as LivewireWorkerScope;
const session = createLivewireWorkerSession();

if (typeof scope.addEventListener === 'function' && !('document' in globalThis)) {
  scope.addEventListener('message', (event: MessageEvent) => {
    session(event.data, (message, transfer) => {
      scope.postMessage(message, transfer);
    });
  });
}
