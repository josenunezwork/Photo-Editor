import { wholeTextStyle } from '@/lib/text/textRunFormatting';
import { heldStepKeyRun } from '@/lib/history/stepKeyRun';
import { layerFrameShift, vectorContentShifted } from '@/lib/vector/shapeSourcePlan';
import type { Document } from '@/model/Document';
import { createId, findLayerById, type TextContent } from '@/model/Layer';
import type { VectorShape } from '@/model/VectorContent';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';

interface EditRun {
  readonly field: string;
  readonly layerId: string;
  readonly undoDocument: Document;
  readonly key: string;
  /** The run's one History step; null while the layer looks as it did at the start. */
  command: Command | null;
  startShape: VectorShape | null;
  /** The document was too large for a tick: the rest of the drag asks no more, so the notice comes once. */
  refused: boolean;
  keep?: () => void;
}

/**
 * Live edits of one layer from the options row. Every tick between two `end` calls shows on the photo and all of them
 * are one History step, whose Undo gives back the layer as it was before the first. A run that ends where it began, or
 * whose layer is no longer the active one, leaves no step. `keep` runs once, for a run that stays.
 */
export function createOneStepLayerEdit() {
  let run: EditRun | null = null;
  /** The run a released step key ended; the next tap of the same keys goes on with it. */
  let tapped: { readonly run: EditRun; readonly stepKeys: string } | null = null;
  const state = useEditorStore.getState;
  const newest = () => state().history.undoStack.at(-1) ?? null;
  // A rectangle rebuilt from its box differs from the drawn one in the last binary digits.
  const written = (shape: VectorShape) => JSON.stringify(shape, (_key, value: unknown) => (typeof value === 'number' ? Math.round(value * 1e6) / 1e6 : value));
  const sameShape = (a: VectorShape, b: VectorShape) => written(a) === written(b);

  /** The shape as it was when the run began, counted from the corner its layer has now: the layer may have grown since. */
  const startNow = ({ layerId, startShape, undoDocument }: EditRun): VectorShape | null => {
    const start = findLayerById(undoDocument.layers, layerId);
    const now = findLayerById(state().document?.layers, layerId);
    return startShape && start && now ? vectorContentShifted({ shapes: [startShape] }, layerFrameShift(start, now)).shapes[0]! : startShape;
  };

  /** A text drag that came back to where it began (60, 30, 60): its place may have moved as the layer grew, nothing else. */
  const sameText = ({ layerId, undoDocument }: EditRun): boolean => {
    const start = findLayerById(undoDocument.layers, layerId)?.text;
    const now = findLayerById(state().document?.layers, layerId)?.text;
    // Keys sorted: the store may rebuild the same text with its keys in another order.
    const looks = (text: TextContent) => JSON.stringify({ ...text, x: 0, y: 0 }, (_key, value: unknown) => (value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value));
    return Boolean(start && now && looks(start) === looks(now));
  };

  const takeBack = (command: Command | null) => {
    if (command === null || newest() !== command) return;
    // Choosing another layer replaces the document without a step, and then only the plain Undo knows the command.
    if (state().undoExpectedCommand(command, { refusePendingEdits: true }).code === 'refused' && newest() === command) state().undo();
  };

  const open = (layerId: string, field: string): EditRun | null => {
    if (!run && tapped && tapped.stepKeys === heldStepKeyRun() && tapped.run.layerId === layerId) run = tapped.run;
    tapped = null;
    if (run?.field === field) {
      // The layer changed under a drag that is still down: its next ticks must not land on the new one.
      if (run.layerId !== layerId) return null;
      if (run.command === null || run.command === newest()) return run;
    }
    // A stroke still being saved is its own step, and the run's Undo must not reach behind it.
    flushPendingRasterCommit();
    const undoDocument = state().document;
    run = undoDocument && { command: null, field, key: createId('options-row'), layerId, refused: false, startShape: null, undoDocument };
    return run;
  };

  /** Edits that cannot merge their steps: each tick takes the last one's place. `make` commits one; false when there was no room. */
  const retake = (layerId: string, field: string, make: () => boolean, keep?: () => void) => {
    const held = open(layerId, field);
    if (!held || held.refused) return;
    takeBack(held.command);
    if (held.command !== null && newest() === held.command) return;
    held.command = null;
    held.keep = keep;
    const before = newest();
    if (!make()) held.refused = true;
    else if (newest() !== before) held.command = newest();
  };

  return {
    /** `change` gets the shape as it was when the run began. */
    shape(layerId: string, label: string, change: (shape: VectorShape) => VectorShape, keep?: () => void): void {
      const held = open(layerId, label);
      const shape = findLayerById(state().document?.layers, layerId)?.vector?.shapes[0];
      if (!held || held.refused || !shape) return;
      held.startShape ??= shape;
      const next = change(startNow(held) ?? shape);
      held.keep = keep;
      if (sameShape(next, shape)) return;
      const before = newest();
      state().updateVectorContent(layerId, { shapes: [next] }, label, { coalesceKey: held.key, undoDocument: held.undoDocument });
      if (newest() === before) held.refused = true;
      else held.command = newest();
    },
    /** Text keeps its earlier pixels per step. */
    text(layerId: string, field: string, change: Partial<TextContent>, keep?: () => void): void {
      retake(layerId, field, () => {
        const text = findLayerById(state().document?.layers, layerId)?.text;
        const before = newest(), warning = state().documentByteAdmissionWarning;
        if (text) state().setTextContent(layerId, wholeTextStyle(text, change));
        return newest() !== before || state().documentByteAdmissionWarning === warning;
      }, keep);
    },
    /** A group with what is in it, which `make` changes in one step. */
    group: (groupId: string, make: () => boolean): void => { retake(groupId, 'group', make); },
    end(): void {
      const done = run;
      run = null;
      if (!done) return;
      const stepKeys = heldStepKeyRun();
      tapped = stepKeys === undefined ? null : { run: done, stepKeys };
      if (done.command === null) {
        // Too large to change here, but the next shape or text still takes the choice.
        if (done.refused) done.keep?.();
        return;
      }
      const shape = findLayerById(state().document?.layers, done.layerId)?.vector?.shapes[0];
      const start = startNow(done);
      if (state().activeLayerId !== done.layerId || (start && shape && sameShape(shape, start)) || sameText(done)) {
        takeBack(done.command);
        done.command = null;
      }
      else done.keep?.();
    },
    cancel(): void {
      const dropped = run;
      run = null;
      tapped = null;
      takeBack(dropped?.command ?? null);
    },
  };
}

export type OneStepLayerEdit = ReturnType<typeof createOneStepLayerEdit>;
