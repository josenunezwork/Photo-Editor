import { refinementMask } from '@/lib/selection/refinementMask';
import type { RefinementKind } from '@/lib/selection/refinementMask';
import type { Selection } from '@/model/Selection';
import { ensureSelectionBlockSummary, type SelectionBlockSummary } from '@/model/selectionBlockSummary';

export type RefinementWorkerRequest =
  | {
    readonly type?: 'refine';
    readonly requestId: number;
    readonly sourceId: string;
    readonly source?: Selection;
    readonly kind: Exclude<RefinementKind, 'edge'>;
    readonly radius: number;
  }
  | {
    readonly type: 'release';
  };

export interface RefinementWorkerResponse {
  readonly requestId: number;
  readonly result: Selection | null;
  readonly summary?: SelectionBlockSummary;
}

let cachedSourceId: string | null = null;
let cachedSource: Selection | null = null;

self.onmessage = (event: MessageEvent<RefinementWorkerRequest>) => {
  if (event.data.type === 'release') {
    cachedSourceId = null;
    cachedSource = null;
    return;
  }
  const { requestId, sourceId, source, kind, radius } = event.data;
  try {
    if (source) {
      cachedSourceId = sourceId;
      cachedSource = source;
    }
    if (!cachedSource || cachedSourceId !== sourceId) {
      self.postMessage({ requestId, result: null } satisfies RefinementWorkerResponse);
      return;
    }

    const computed = refinementMask(cachedSource, kind, radius);
    const summary = ensureSelectionBlockSummary(computed);
    const safeData = computed.data.buffer === cachedSource.data.buffer
      ? computed.data.slice()
      : computed.data;
    const result: Selection = safeData === computed.data
      ? computed
      : { ...computed, data: safeData };
    const summaryPayload: SelectionBlockSummary = {
      width: summary.width,
      height: summary.height,
      cols: summary.cols,
      rows: summary.rows,
      states: summary.states,
    };
    const transfer: Transferable[] = [result.data.buffer];
    if (summaryPayload.states.buffer !== result.data.buffer) {
      transfer.push(summaryPayload.states.buffer);
    }
    self.postMessage(
      { requestId, result, summary: summaryPayload } satisfies RefinementWorkerResponse,
      { transfer },
    );
  } catch {
    self.postMessage({ requestId, result: null } satisfies RefinementWorkerResponse);
  }
};
