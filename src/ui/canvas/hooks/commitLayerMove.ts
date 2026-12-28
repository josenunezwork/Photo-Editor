import { firstMoveOfLifted } from '@/lib/history/liftedStep';
import { markMovedTextLayers } from '@/lib/text/readableInk';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

type Offsets = Readonly<Record<string, unknown>>;

/** One Undo run of arrow keys. */
export interface LayerNudgeRun { readonly key: string; readonly layerId: string; readonly kind: 'layer' | 'mask'; readonly undoDocument: Document }

/** Puts a finished drag of the layers in `offsets` into History. */
export function commitLayerDrag(label: string, before: Document, after: Document, offsets: Offsets): void {
  markMovedTextLayers(before.layers, after.layers);
  const { commitDocumentChange, history } = useEditorStore.getState(), lifted = firstMoveOfLifted(history.undoStack.at(-1), Object.keys(offsets));
  commitDocumentChange(lifted?.label ?? label, before, after, lifted ? { coalesceKey: lifted.coalesceKey, undoDocument: before } : undefined);
}

/** Puts one press of an arrow key into History, as part of `run` while that still ends it, and answers the run it belongs to. A different set of moved layers starts a fresh one. */
export function commitLayerNudge(run: LayerNudgeRun | null, label: string, before: Document, after: Document, offsets: Offsets, layerId: string, kind: 'layer' | 'mask'): LayerNudgeRun {
  if (kind === 'layer') markMovedTextLayers(before.layers, after.layers);
  const { commitDocumentChange, history } = useEditorStore.getState(), top = history.undoStack.at(-1);
  if (run && run.key === top?.coalesceKey && run.layerId === layerId && run.kind === kind) {
    commitDocumentChange(top.label, before, after, { coalesceKey: run.key, undoDocument: run.undoDocument });
    return run;
  }
  const lifted = firstMoveOfLifted(top, Object.keys(offsets)), key = lifted?.coalesceKey ?? createId('layer-nudge');
  commitDocumentChange(lifted?.label ?? label, before, after, { coalesceKey: key, undoDocument: before });
  return { key, layerId, kind, undoDocument: before };
}
