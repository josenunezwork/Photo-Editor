import type { Command } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';

// Undo takes back the newest thing the person did. The canvas owns its unfinished drafts (crop, transform,
// path, lasso, a drag in flight) and the document owns History, so both are timed on one clock here. The
// keyboard, Edit > Undo and the command palette ask `undoCanvasDraft` first and go to History when it declines.

/** What the canvas says about its live draft. */
export interface CanvasDraft {
  readonly kind: string;
  /** Reads after "Undo" in the menu. */
  readonly label: string;
  /** A draft built point by point: each point is a step. */
  readonly points?: readonly unknown[];
  /** A draft changed as a whole: a different mark is a newer step. */
  readonly mark?: unknown;
}

interface CanvasDraftPort {
  readonly read: () => CanvasDraft | null;
  readonly stepBack: () => void;
}

let clock = 0;
const editTimes = new WeakMap<Command, number>();
let port = null as CanvasDraftPort | null;
let draft = null as CanvasDraft | null;
let steps: { readonly mark: unknown; readonly time: number }[] = [];
let label = null as string | null;
const listeners = new Set<() => void>();

const draftIsNewest = () => {
  const edit = useEditorStore.getState().history.undoStack.at(-1);
  return port !== null && draft !== null && (steps.at(-1)?.time ?? 0) > ((edit && editTimes.get(edit)) ?? 0);
};

const refreshLabel = () => {
  const next = draftIsNewest() ? draft!.label : null;
  if (next === label) return;
  label = next;
  listeners.forEach((listener) => listener());
};

// An edit, or a Redo, puts an entry on top that was not in the stack before. An Undo only uncovers an older one.
useEditorStore.subscribe((state, previous) => {
  if (state.history === previous.history) return;
  const top = state.history.undoStack.at(-1);
  if (top && top !== previous.history.undoStack.at(-1) && !previous.history.undoStack.includes(top)) editTimes.set(top, ++clock);
  refreshLabel();
});

function timeDraft(next: CanvasDraft | null, steppedBack: boolean): void {
  if (!next || next.kind !== draft?.kind) steps = [];
  const marks = next?.points ?? (next ? [next.mark] : []);
  if (next?.points) {
    // A shorter draft that starts elsewhere is a new one.
    if (marks.length < steps.length && marks[0] !== steps[0]!.mark) steps = [];
    steps.length = Math.min(steps.length, marks.length);
    marks.forEach((mark, index) => {
      if (steps[index]?.mark !== mark) steps[index] = { mark, time: ++clock };
    });
  } else if (next && steps.at(-1)?.mark !== next.mark) {
    // Stepping back returns to an earlier state, which keeps the time it was made.
    const earlier = steppedBack ? steps.map((step) => step.mark).lastIndexOf(next.mark) : -1;
    if (earlier >= 0) steps.length = earlier + 1;
    else steps.push({ mark: next.mark, time: ++clock });
  }
  draft = next;
  refreshLabel();
}

/** The canvas reports every change of its draft, and `null` when there is none. */
export function noteCanvasDraft(next: CanvasDraft | null): void {
  timeDraft(next, false);
}

export function registerCanvasDraftUndo(next: CanvasDraftPort): () => void {
  port = next;
  refreshLabel();
  return () => {
    if (port !== next) return;
    port = null;
    refreshLabel();
  };
}

/** Takes the draft one step back when that step is newer than the last document edit; false leaves Undo to History. */
export function undoCanvasDraft(): boolean {
  if (!port) return false;
  timeDraft(port.read(), false);
  if (!draftIsNewest()) return false;
  port.stepBack();
  timeDraft(port.read(), true);
  return true;
}

/** Names the draft step the next Undo takes back, or `null` when the next Undo is a document edit. */
export const canvasDraftUndoLabel = (): string | null => label;

export function subscribeCanvasDraftUndo(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
