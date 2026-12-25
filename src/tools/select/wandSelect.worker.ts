import { sourceSelectionToDocumentOwned } from '@/lib/layer/layerTransform';
import { applyFeatherRadius, type Selection } from '@/model/Selection';
import { buildSelectionBlockSummary } from '@/model/selectionBlockSummary';

import { selectByColorSamples } from './colorSamples';
import { computeWandSelection } from './fuzzy';
import type {
  WandSelectJobIdentity,
  WandSelectWorkerRequest,
  WandSelectWorkerResponse,
} from './wandSelectWorkerProtocol';

interface WandSelectWorkerScope {
  addEventListener?: (type: 'message', listener: (event: MessageEvent) => void) => void;
  postMessage: (message: WandSelectWorkerResponse, transfer: Transferable[]) => void;
}

interface RetainedWorkerSource {
  readonly sourceKey: string;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

function isIdentity(value: unknown): value is WandSelectJobIdentity {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<WandSelectJobIdentity>;
  return Number.isInteger(candidate.requestId)
    && Number.isInteger(candidate.generation)
    && typeof candidate.documentId === 'string'
    && Number.isInteger(candidate.revision);
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function createWandSelectWorkerSession(): (
  raw: unknown,
  post: (message: WandSelectWorkerResponse, transfer: Transferable[]) => void,
) => void {
  let retainedSource: RetainedWorkerSource | null = null;

  return (raw, post) => {
    if (typeof raw !== 'object' || raw === null) return;
    const request = raw as Partial<WandSelectWorkerRequest>;
    if (request.kind !== 'run' || !isIdentity(request.identity)) return;
    const { identity } = request;

    if (typeof request.sourceKey !== 'string' || !request.operation || typeof request.operation !== 'object') {
      post({ kind: 'failed', identity, reason: 'bad-request' }, []);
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
        post({ kind: 'failed', identity, reason: 'bad-request' }, []);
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
      post({ kind: 'failed', identity, reason: 'missing-source' }, []);
      return;
    }

    const totalStart = nowMs();

    try {
      const sourceBuffer = {
        width: retainedSource.width,
        height: retainedSource.height,
        data: retainedSource.data,
      };

      const fillStart = nowMs();
      let selection: Selection;
      const op = request.operation;

      if (op.kind === 'wand') {
        selection = computeWandSelection(sourceBuffer, op.x, op.y, op.options);
      } else if (op.kind === 'color-range') {
        selection = selectByColorSamples(sourceBuffer, op.reference, op.samples, {
          antialias: op.antialias,
          criterion: op.criterion,
          threshold: op.threshold,
        });
      } else {
        post({ kind: 'failed', identity, reason: 'bad-request' }, []);
        return;
      }
      const fillMs = nowMs() - fillStart;

      let transformMs = 0;
      if (op.kind === 'wand' && op.layerToDocument) {
        const transformStart = nowMs();
        selection = sourceSelectionToDocumentOwned(
          selection,
          op.layerToDocument.layer,
          {
            width: op.layerToDocument.documentWidth,
            height: op.layerToDocument.documentHeight,
          },
        );
        transformMs = nowMs() - transformStart;
      }

      let featherMs = 0;
      if (op.featherRadius > 0) {
        const featherStart = nowMs();
        selection = applyFeatherRadius(selection, op.featherRadius, true);
        featherMs = nowMs() - featherStart;
      }

      let summaryMs = 0;
      let blockSummaryPayload: { cols: number; rows: number; statesBuffer: ArrayBuffer } | null = null;
      const transferList: Transferable[] = [];

      const maskArray = selection.data.buffer instanceof ArrayBuffer
        && selection.data.byteOffset === 0
        && selection.data.byteLength === selection.data.buffer.byteLength
        ? selection.data
        : selection.data.slice();
      const maskBuffer = maskArray.buffer as ArrayBuffer;
      transferList.push(maskBuffer);

      if (op.buildBlockSummary) {
        const summaryStart = nowMs();
        const summary = buildSelectionBlockSummary(
          selection.width,
          selection.height,
          maskArray,
          selection.bounds,
        );
        summaryMs = nowMs() - summaryStart;
        const statesBuffer = summary.states.buffer as ArrayBuffer;
        blockSummaryPayload = {
          cols: summary.cols,
          rows: summary.rows,
          statesBuffer,
        };
        transferList.push(statesBuffer);
      }

      const totalMs = nowMs() - totalStart;
      post({
        kind: 'ok',
        identity,
        width: selection.width,
        height: selection.height,
        feather: selection.feather,
        bounds: selection.bounds,
        maskBuffer,
        blockSummary: blockSummaryPayload,
        timings: {
          fillMs,
          transformMs,
          featherMs,
          summaryMs,
          totalMs,
        },
      }, transferList);
    } catch {
      post({ kind: 'failed', identity, reason: 'kernel-threw' }, []);
    }
  };
}

const scope = globalThis as unknown as WandSelectWorkerScope;
const session = createWandSelectWorkerSession();

if (typeof scope.addEventListener === 'function' && !('document' in globalThis)) {
  scope.addEventListener('message', (event: MessageEvent) => {
    session(event.data, (message, transfer) => {
      scope.postMessage(message, transfer);
    });
  });
}
