import { heldStepKeyRun } from '@/lib/history/stepKeyRun';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import type { undoColorPick } from './undoColorPick';
import type { EffectGesture } from './useEffectDraftGesture';
import type { VectorStyleGesture } from './useVectorStyleTarget';

/** The last run of step keys on a shape's dial or slider: the value it began on, for the taps that join it. */
let keyRun: { readonly key: string; readonly start: number } | null = null;

/** One drag of a shape's dial or slider, or one run of taps: every tick is live on the photo and joins one History step; ending where it began leaves none. */
export function vectorStepGesture(start: number, write: (value: number, gesture: VectorStyleGesture) => void, undoStep: typeof undoColorPick): EffectGesture<number> | null {
  const undoDocument = useEditorStore.getState().document;
  if (!undoDocument) return null;
  const stepKeys = heldStepKeyRun();
  const key = stepKeys ?? createId('vector-step-gesture');
  const joins = stepKeys !== undefined && keyRun?.key === stepKeys
    && useEditorStore.getState().history.undoStack.at(-1)?.coalesceKey === stepKeys;
  if (stepKeys !== undefined && !joins) keyRun = { key: stepKeys, start };
  const runStart = joins ? keyRun!.start : start;
  let last = start;
  let written: Document | null = null;
  const takeBack = () => { undoStep(written && { key, document: written }); };
  return {
    preview: (value) => {
      const { document, history } = useEditorStore.getState();
      // Another edit, an undo or a reload in between ends the drag.
      if (written && (document !== written || history.undoStack.at(-1)?.coalesceKey !== key)) return false;
      if (value === last) return true;
      write(value, { key, undoDocument });
      const after = useEditorStore.getState().document;
      // Refused, with the reason already shown.
      if (after === document) return false;
      written = after;
      last = value;
      return true;
    },
    commit: () => { if (last === runStart) takeBack(); return true; },
    // The run's earlier taps are already kept; only this one goes back.
    cancel: () => { if (joins && start !== runStart) write(start, { key, undoDocument }); else takeBack(); return true; },
  };
}
