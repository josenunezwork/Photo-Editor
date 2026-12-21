import { refineSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { edgeRefinementGrid, edgeRefinementSeed, limitEdgeRefinement, refinementMask } from '@/lib/selection/refinementMask';
import type { RefinementKind } from '@/lib/selection/refinementMask';
import { createSelectionFromNormalizedMask, type Selection, type SelectionBounds } from '@/model/Selection';
import { ensureSelectionBlockSummary, type SelectionBlockSummary } from '@/model/selectionBlockSummary';

export type RefinementWorkerRequest =
  | {
    readonly type?: 'refine';
    readonly requestId: number;
    readonly sourceId: string;
    readonly source?: Selection;
    readonly kind: RefinementKind;
    readonly radius: number;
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
  | { readonly type: 'edge-seed'; readonly requestId: number; readonly seed: Uint8Array }
  | { readonly type: 'result'; readonly requestId: number; readonly result: Selection; readonly summary: SelectionBlockSummary }
  | { readonly type: 'result'; readonly requestId: number; readonly result: null };

let cachedSourceId: string | null = null;
let cachedSource: Selection | null = null;
/** The seed and radius of the last Refine Edge request, for its finishing pass. */
let pendingEdge = null as { requestId: number; seed: Uint8Array; radius: number } | null;

/** GPU and CPU refiners agree within 1 level; a difference this small is not image evidence. */
const EDGE_EVIDENCE_LEVELS = 2;

/**
 * Keeps only the part of the refined edge the image explains. Without colour evidence the refiner
 * still blurs a hard seed (a flat-colour rectangle grew 5 px a side), so its answer for the same seed
 * on a featureless image, from the CPU twin of the GPU pass on the same grid, is subtracted.
 */
function imageExplainedEdge(source: Selection, seed: Uint8Array, radius: number, refined: Uint8Array, area?: SelectionBounds | null): Selection {
  const { width, height } = source;
  const featureless = refineSubjectCutout({ width, height, rgba: new Uint8Array(width * height * 4) }, seed, edgeRefinementGrid(width, height, radius));
  const data = source.data.slice();
  for (let index = 0; index < data.length; index += 1) {
    const evidence = refined[index]! - featureless[index]!;
    if (evidence > EDGE_EVIDENCE_LEVELS || evidence < -EDGE_EVIDENCE_LEVELS) {
      data[index] = Math.min(1, Math.max(0, data[index]! + evidence / 255));
    }
  }
  if (area) return limitEdgeRefinement(source, index => data[index]!, area);
  return createSelectionFromNormalizedMask(width, height, data);
}

self.onmessage = (event: MessageEvent<RefinementWorkerRequest>) => {
  if (event.data.type === 'release') {
    cachedSourceId = null;
    cachedSource = null;
    pendingEdge = null;
    return;
  }
  const request = event.data;
  const { requestId, sourceId } = request;
  const failed = { type: 'result', requestId, result: null } satisfies RefinementWorkerResponse;
  try {
    if (request.type !== 'finish-edge' && request.source) {
      cachedSourceId = sourceId;
      cachedSource = request.source;
    }
    if (!cachedSource || cachedSourceId !== sourceId) {
      self.postMessage(failed);
      return;
    }

    let computed: Selection;
    if (request.type === 'finish-edge') {
      const edge = pendingEdge;
      pendingEdge = null;
      if (!edge || edge.requestId !== requestId || request.alpha.length !== cachedSource.data.length) {
        self.postMessage(failed);
        return;
      }
      computed = imageExplainedEdge(cachedSource, edge.seed, edge.radius, request.alpha, request.area);
    } else {
      const { kind, radius } = request;
      computed = refinementMask(cachedSource, kind === 'edge' ? 'feather' : kind, radius);
      // Only the compositor needs the byte seed. The native float mask stays in the worker.
      // At 0 px there is no edge band to refine: the result is the selection itself (Apply is off there).
      if (kind === 'edge' && radius > 0) {
        const seed = edgeRefinementSeed(computed);
        pendingEdge = { requestId, seed: seed.slice(), radius };
        self.postMessage({ type: 'edge-seed', requestId, seed } satisfies RefinementWorkerResponse, { transfer: [seed.buffer] });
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
