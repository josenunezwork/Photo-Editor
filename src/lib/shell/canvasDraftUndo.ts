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

/** Transform Selection's box can open over a path the tools have not finished, so each keeps its own steps. */
type CanvasDraftOwner = 'tools' | 'transform-selection';

interface OwnedDraft {
  port: CanvasDraftPort | null;
  draft: CanvasDraft | null;
  steps: { readonly mark: unknown; readonly time: number }[];
}

let clock = 0;
const editTimes = new WeakMap<Command, number>();
const owned: Record<CanvasDraftOwner, OwnedDraft> = {
  tools: { port: null, draft: null, steps: [] },
  'transform-selection': { port: null, draft: null, steps: [] },
};
let label = null as string | null;
const listeners = new Set<() => void>();

/** The draft whose newest step is newer than the last document edit and every other draft's. */
const newestDraft = (): OwnedDraft | null => {
  const edit = useEditorStore.getState().history.undoStack.at(-1);
  let time = (edit && editTimes.get(edit)) ?? 0;
  let newest = null as OwnedDraft | null;
  for (const own of Object.values(owned)) {
    const stepTime = own.steps.at(-1)?.time ?? 0;
    if (own.port && own.draft && stepTime > time) { newest = own; time = stepTime; }
  }
  return newest;
};

const refreshLabel = () => {
  const next = newestDraft()?.draft?.label ?? null;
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

function timeDraft(own: OwnedDraft, next: CanvasDraft | null, steppedBack: boolean): void {
  if (!next || next.kind !== own.draft?.kind) own.steps = [];
  const marks = next?.points ?? (next ? [next.mark] : []);
  if (next?.points) {
    // A shorter draft that starts elsewhere is a new one.
    if (marks.length < own.steps.length && marks[0] !== own.steps[0]!.mark) own.steps = [];
    own.steps.length = Math.min(own.steps.length, marks.length);
    marks.forEach((mark, index) => {
      if (own.steps[index]?.mark !== mark) own.steps[index] = { mark, time: ++clock };
    });
  } else if (next && own.steps.at(-1)?.mark !== next.mark) {
    // Stepping back returns to an earlier state, which keeps the time it was made.
    const earlier = steppedBack ? own.steps.map((step) => step.mark).lastIndexOf(next.mark) : -1;
    if (earlier >= 0) own.steps.length = earlier + 1;
    else own.steps.push({ mark: next.mark, time: ++clock });
  }
  own.draft = next;
  refreshLabel();
}

/** The owner reports every change of its draft, and `null` when there is none. */
export function noteCanvasDraft(next: CanvasDraft | null, owner: CanvasDraftOwner = 'tools'): void {
  timeDraft(owned[owner], next, false);
}

export function registerCanvasDraftUndo(port: CanvasDraftPort, owner: CanvasDraftOwner = 'tools'): () => void {
  const own = owned[owner];
  own.port = port;
  refreshLabel();
  return () => {
    if (own.port !== port) return;
    own.port = null;
    refreshLabel();
  };
}

/** Takes the newest draft one step back when that step is newer than the last document edit; false leaves Undo to History. */
export function undoCanvasDraft(): boolean {
  for (const own of Object.values(owned)) if (own.port) timeDraft(own, own.port.read(), false);
  const own = newestDraft();
  if (!own?.port) return false;
  const { port } = own;
  port.stepBack();
  timeDraft(own, port.read(), true);
  return true;
}

/** Names the draft step the next Undo takes back, or `null` when the next Undo is a document edit. */
export const canvasDraftUndoLabel = (): string | null => label;

export function subscribeCanvasDraftUndo(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
