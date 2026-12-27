import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import type { RefinementKind } from '@/lib/selection/refinementMask';
import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';
import { attachSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { useEditorStore } from '@/state/editorStore';
import type { SelectionRefinementWorkflow } from '@/ui/canvas/hooks/useSelectionRefinementWorkflow';
import { SELECTION_REFINEMENT_COPY as COPY } from '@/ui/canvas/selectionRefinementCopy';
import type { RefinementWorkerRequest, RefinementWorkerResponse } from './refinement.worker';

type RefineEdge = SelectionRefinementWorkflow['refineEdge'];

/** The mask the panel shows for this radius, from the same worker. Null when it could not be worked out. */
function refinedMask(source: Selection, kind: RefinementKind, radius: number, refineEdge: RefineEdge): Promise<Selection | null> {
  // Its own worker: the panel's answers only the panel's last request.
  const worker = new Worker(new URL('./refinement.worker.ts', import.meta.url), { type: 'module' });
  const lifetime = new AbortController();
  const request = { requestId: 1, sourceId: source.id };
  return new Promise<Selection | null>((resolve) => {
    worker.onerror = () => resolve(null);
    worker.onmessageerror = () => resolve(null);
    worker.onmessage = ({ data }: MessageEvent<RefinementWorkerResponse>) => {
      if (data.type === 'edge-seed') {
        refineEdge(source, radius, data.seed, lifetime.signal, data.hard).then((alpha) => {
          if (alpha) worker.postMessage({ type: 'finish-edge', ...request, alpha } satisfies RefinementWorkerRequest, [alpha.buffer]);
          else resolve(null);
        }).catch(() => resolve(null));
        return;
      }
      if (data.result) attachSelectionBlockSummary(data.result, data.summary);
      resolve(data.result);
    };
    worker.postMessage({ ...request, source, kind, radius } satisfies RefinementWorkerRequest);
  }).finally(() => { lifetime.abort(); worker.terminate(); });
}

function refused(code: string, reason: string) {
  return { code, reason, status: 'no-op' } as const;
}

/** Refines the selection by a radius that is already known: what Apply in the panel does, without the panel. */
export async function runSelectionRefinement({ kind, radius, before, isFree, refineEdge }: {
  kind: RefinementKind;
  radius: number;
  before: Document | null;
  /** The editor takes a change to its selection now: no open draft, no tab on its way. */
  isFree: () => boolean;
  refineEdge: RefineEdge;
}) {
  if (!before?.selection?.bounds) {
    return refused('run-empty-result', 'Nothing is selected. Run editor.select.subject or editor.select.color-range first.');
  }
  // Until the full photo is in, Refine Edge would read a reduced one.
  const notFull = fullResolutionBlockReason(before.id);
  if (notFull) return refused('run-canvas-unavailable', notFull);
  if (!isFree()) return refused('run-no-op', COPY.busy);
  const mask = await refinedMask(before.selection, kind, radius, refineEdge);
  const change = `${COPY.operations[kind]} ${radius.toString()} px`;
  if (!mask) return refused('run-canvas-unavailable', `${change} could not be worked out for this photo. Try a smaller radius.`);
  if (!mask.bounds) {
    const { w, h } = before.selection.bounds;
    return refused('run-empty-result', `${change} would leave nothing selected: the selection is ${w.toString()} × ${h.toString()} px. Use a smaller radius, or run editor.select.grow first.`);
  }
  const state = useEditorStore.getState();
  if (state.document !== before || !isFree()) return refused('run-no-op', 'The photo changed while the selection was worked out. Run the command again.');
  state.setSelectionDirect(mask, `${COPY.operations[kind]} selection`);
  return {
    documentRevisionAfter: useEditorStore.getState().document?.revision ?? before.revision,
    documentRevisionBefore: before.revision,
    sideEffect: 'document',
    status: 'applied',
  } as const;
}
