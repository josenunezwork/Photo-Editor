import { FOUND_CELLS } from '@/lib/fill/leftStanding';
import { sourceSelectionToDocumentOwned } from '@/lib/layer/layerTransform';
import { findLayerById, layerSourceSize } from '@/model/Layer';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import type { Command } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import type { RestOfThing } from './restOfThing';

interface Removal { readonly command: Command; readonly documentId: string; readonly layerId: string; /** As in `SelectionFillOutcome`. */ readonly rest: RestOfThing | null | undefined }

/** The newest fill of a marked place, for Check Last Removal. Held weakly, so that History can let go of its pixels. */
let last: { readonly command: WeakRef<Command>; readonly removal: Omit<Removal, 'command'> } | null = null;
export function rememberRemoval({ command, ...removal }: Removal): void { last = { command: new WeakRef(command), removal }; }

/** Selects what the mark left out, as one step. False when the photo is no longer as the fill left it, or nothing is left. */
export function selectRest(command: Command, { documentId, layerId, rest }: Omit<Removal, 'command'>): boolean {
  const { document, history, setSelectionDirect } = useEditorStore.getState(), layer = document && findLayerById(document.layers, layerId);
  if (!rest || document?.id !== documentId || layer?.type !== 'raster' || history.undoStack.at(-1) !== command) return false;
  const { w, h } = layerSourceSize(layer), { cells, view } = rest, mask = new Float32Array(w * h), n = FOUND_CELLS;
  const cell = (x: number, y: number): number => cells[Math.min(n - 1, Math.max(0, y)) * n + Math.min(n - 1, Math.max(0, x))]!;
  // Between the middles of the cells, so that its outline is no staircase.
  for (let y = Math.max(0, view.y); y < Math.min(h, view.y + view.h); y += 1) {
    const v = ((y + 0.5 - view.y) * n) / view.h - 0.5, j = Math.floor(v), t = v - j;
    for (let x = Math.max(0, view.x); x < Math.min(w, view.x + view.w); x += 1) {
      const u = ((x + 0.5 - view.x) * n) / view.w - 0.5, i = Math.floor(u), s = u - i;
      if ((cell(i, j) * (1 - s) + cell(i + 1, j) * s) * (1 - t) + (cell(i, j + 1) * (1 - s) + cell(i + 1, j + 1) * s) * t >= 0.5) mask[y * w + x] = 1;
    }
  }
  const selection = sourceSelectionToDocumentOwned(createSelectionFromNormalizedMask(w, h, mask), layer, document);
  if (!selection.bounds) return false;
  setSelectionDirect(selection, 'Select what was left');
  return true;
}

const COPY = {
  none: 'Nothing was taken out just now. Run this right after Content-Aware Fill.',
  unseen: 'This needs the object finder on this device. Point at something in Ask once to get it.',
  clean: 'Nothing of it is left beside the place.',
  left: 'A piece of it is still there. It is selected now: Content-Aware Fill takes it out.',
} as const;

/** Whether the last removal took out all of the thing. What it left standing is selected, so that the next fill takes it out. */
export function checkLastRemoval(notify?: (message: string, tone?: 'info' | 'success') => void): unknown {
  const before = useEditorStore.getState(), command = last?.command.deref();
  const say = (message: string): string => { notify?.(message, 'info'); return message; };
  if (!last || !command || before.document?.id !== last.removal.documentId || before.history.undoStack.at(-1) !== command) return { code: 'run-no-op', reason: say(COPY.none), status: 'no-op' };
  if (last.removal.rest === undefined) return { code: 'run-no-op', reason: say(COPY.unseen), status: 'no-op' };
  if (!last.removal.rest || !selectRest(command, last.removal)) return { found: 0, reason: say(COPY.clean), status: 'nothing-done' };
  const after = useEditorStore.getState().document, box = after?.selection?.bounds;
  return {
    found: 1, message: say(COPY.left), ...(box ? { place: { x: box.x, y: box.y, width: box.w, height: box.h } } : {}), sideEffect: 'document', status: 'applied',
    documentRevisionBefore: before.document.revision, documentRevisionAfter: after?.revision ?? before.document.revision,
  };
}
