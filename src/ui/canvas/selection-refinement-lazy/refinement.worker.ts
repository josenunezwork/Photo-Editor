import { refinementMask } from '@/lib/selection/refinementMask';
import { edgeRefinementMask, edgeRefinementSeed } from '@/lib/selection/edgeRefinementMask';
import { refineHair, type HairPhoto, type HairStroke } from '@/lib/selection/hairBand';
import type { RefinementKind } from '@/lib/selection/refinementMask';
import type { Selection, SelectionBounds } from '@/model/Selection';
import { ensureSelectionBlockSummary, type SelectionBlockSummary } from '@/model/selectionBlockSummary';

export type RefinementWorkerRequest =
  | {
    readonly type?: 'refine';
    readonly requestId: number;
    readonly sourceId: string;
    readonly source?: Selection;
    readonly kind: RefinementKind;
    readonly radius: number;
    /** The hair brush is in hand: only what these strokes cover is refined. */
    readonly hair?: readonly HairStroke[] | null;
    /** What the hair brush reads, sent once for each source. */
    readonly photo?: HairPhoto;
  }
  | {
    readonly type: 'finish-edge';
    readonly requestId: number;
    readonly sourceId: string;
    readonly alpha: Uint8Array;
    readonly area?: SelectionBounds | null;
  }
  | {
    readonly type: 'release';
  };

export type RefinementWorkerResponse =
  | { readonly type: 'edge-seed'; readonly requestId: number; readonly seed: Uint8Array; readonly hard: Uint8Array }
  | { readonly type: 'result'; readonly requestId: number; readonly result: Selection; readonly summary: SelectionBlockSummary }
  | { readonly type: 'result'; readonly requestId: number; readonly result: null };

let cachedSourceId: string | null = null;
let cachedSource: Selection | null = null;
let cachedPhoto: HairPhoto | null = null;
self.onmessage = (event: MessageEvent<RefinementWorkerRequest>) => {
  if (event.data.type === 'release') {
    cachedSourceId = null;
    cachedSource = null;
    cachedPhoto = null;
    return;
  }
  const request = event.data;
  const { requestId, sourceId } = request;
  const failed = { type: 'result', requestId, result: null } satisfies RefinementWorkerResponse;
  try {
    if (request.type !== 'finish-edge' && request.source) {
      cachedSourceId = sourceId;
      cachedSource = request.source;
      cachedPhoto = null;
    }
    if (request.type !== 'finish-edge' && request.photo) cachedPhoto = request.photo;
    if (!cachedSource || cachedSourceId !== sourceId) {
      self.postMessage(failed);
      return;
    }

    let computed: Selection;
    if (request.type === 'finish-edge') {
      computed = edgeRefinementMask(cachedSource, request.alpha, request.area);
    } else if (request.kind === 'edge' && request.hair) {
      computed = cachedPhoto ? refineHair(cachedSource, cachedPhoto, request.hair) : cachedSource;
    } else {
      const { kind, radius } = request;
      computed = refinementMask(cachedSource, kind === 'edge' ? 'feather' : kind, radius);
      // Only the compositor needs the byte seed. The native float mask stays in the worker.
      // At 0 px there is no edge band to refine: the result is the selection itself (Apply is off there).
      // `hard` is the selection the refiner keeps wherever the photo is flat (no colour edge to snap to).
      if (kind === 'edge' && radius > 0) {
        const seed = edgeRefinementSeed(computed);
        const hard = edgeRefinementSeed(cachedSource);
        self.postMessage({ type: 'edge-seed', requestId, seed, hard } satisfies RefinementWorkerResponse, { transfer: [seed.buffer, hard.buffer] });
        return;
      }
    }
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
      { type: 'result', requestId, result, summary: summaryPayload } satisfies RefinementWorkerResponse,
      { transfer },
    );
  } catch {
    self.postMessage(failed);
  }
};
