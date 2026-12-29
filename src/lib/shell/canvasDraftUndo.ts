import type { Command } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasDraftHistoryStore } from './canvasDraftHistory';

// Undo takes back the newest thing the person did. The canvas owns its unfinished drafts (crop, transform,
// path, lasso) and the document owns History, so both are timed on one clock here. The keyboard, Edit > Undo,
// the History panel and the command palette ask `undoCanvasDraft` first and go to History when it declines; Redo works the same.
// While a pointer is still pressed on the canvas, Undo drops that drag and nothing else, unless an edit was
// made since the press: then that edit goes first and the drag next.
// Text being typed on the canvas is the one draft that keeps Undo and Redo to itself until it is closed: it
// can only be applied to the exact document it opened on.

/** What the canvas says about its live draft. */
export interface CanvasDraft {
  readonly kind: string;
  /** Reads after "Undo" in the menu. */
  readonly label: string;
  /** A draft built point by point: each point is a step. */
  readonly points?: readonly unknown[];
  /** A draft changed as a whole, compared by value: a different mark is a newer step. */
  readonly mark?: unknown;
}

/**
 * How an undone draft step comes back on Redo.
 * `canRestore` has no side effects: `true` offers and runs it now, `false` keeps it for later without
 * blocking older document Redos, and `'never'` drops it for good.
 */
export interface CanvasDraftRestore {
  readonly canRestore: () => boolean | 'never';
  readonly restore: () => boolean;
}

/** Puts back the point or box Undo took; a plain function is always offered until it succeeds. */
export type RestoreCanvasDraft = CanvasDraftRestore | (() => boolean);

interface CanvasDraftPort {
  readonly read: () => CanvasDraft | null;
  /** Returns the way to put the step back, where there is one. */
  readonly stepBack: () => RestoreCanvasDraft | void;
}

interface CanvasDragPort {
  /** Reads after "Undo" in the menu, or `null` when no drag is live. */
  readonly label: () => string | null;
  readonly drop: () => void;
}

/**
 * Transform Selection's box, an open cut-out and Refine Edge's hair brush can stand over a path the tools have not finished, so each keeps its own steps.
 * `ask-picture` is Ask's picture that waits for Keep, `ask-draft` its draft and `running-job` a job at work on the photo: steps
 * of Undo too, but no tool is at work in them (`hasLiveCanvasDraft`).
 */
type CanvasDraftOwner = 'tools' | 'transform-selection' | 'cutout-mend' | 'hair-brush' | 'ask-picture' | 'ask-draft' | 'running-job';

interface OwnedDraft {
  port: CanvasDraftPort | null;
  draft: CanvasDraft | null;
  steps: { readonly mark: unknown; readonly time: number }[];
}

interface UndoneDraft {
  readonly label: string;
  readonly time: number;
  readonly canRestore: () => boolean | 'never';
  readonly restore: () => boolean;
}

let clock = 0;
const editTimes = new WeakMap<Command, number>();
const undoTimes = new WeakMap<Command, number>();
/** Document commands whose Redo ended because the person changed the draft Undo reopened for them. */
const endedRedoCommands = new WeakSet<Command>();
let endedRedoVersion = 0;
/** When each point was placed, so a path put away under another tool keeps its place in time when it returns. */
const pointTimes = new WeakMap<object, number>();
const owned: Record<CanvasDraftOwner, OwnedDraft> = {
  tools: { port: null, draft: null, steps: [] },
  'transform-selection': { port: null, draft: null, steps: [] },
  'cutout-mend': { port: null, draft: null, steps: [] },
  'hair-brush': { port: null, draft: null, steps: [] },
  'ask-picture': { port: null, draft: null, steps: [] },
  'ask-draft': { port: null, draft: null, steps: [] },
  'running-job': { port: null, draft: null, steps: [] },
};
const NO_TOOL_AT_WORK: readonly OwnedDraft[] = [owned['ask-picture'], owned['ask-draft'], owned['running-job']];
let dragPort = null as CanvasDragPort | null;
/** Points and boxes Undo took, oldest first. A new edit or a new draft step clears them, as it clears Redo. */
let undone: UndoneDraft[] = [];
let restoring = false;
let undoLabel = null as string | null;
let redoLabel = null as string | null;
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

function pruneUndone(): void {
  for (let index = undone.length - 1; index >= 0; index -= 1) {
    if (undone[index]!.canRestore() === 'never') undone.splice(index, 1);
  }
}

/** The point or box Redo brings back, when it can restore now and was undone after the document edit Redo would replay. */
const newestUndone = (): UndoneDraft | null => {
  pruneUndone();
  const edit = useEditorStore.getState().history.redoStack.at(-1);
  const editTime = (edit && undoTimes.get(edit)) ?? 0;
  for (let index = undone.length - 1; index >= 0; index -= 1) {
    const entry = undone[index]!;
    if (entry.time <= editTime) break;
    if (entry.canRestore() === true) return entry;
  }
  return null;
};

const isTopRedoEnded = (): boolean => {
  const edit = useEditorStore.getState().history.redoStack.at(-1);
  return edit !== undefined && endedRedoCommands.has(edit);
};

const refreshLabels = () => {
  pruneUndone();
  const text = useCanvasDraftHistoryStore.getState().draft;
  const nextUndo = text ? text.canUndo ? text.stepLabel : '' : dragPort?.label() ?? newestDraft()?.draft?.label ?? null;
  const nextRedo = text ? text.canRedo ? text.stepLabel : '' : newestUndone()?.label ?? (isTopRedoEnded() ? '' : null);
  if (nextUndo === undoLabel && nextRedo === redoLabel) return;
  undoLabel = nextUndo;
  redoLabel = nextRedo;
  listeners.forEach((listener) => listener());
};

// An edit, or a Redo, puts an entry on top that was not in the stack before. An Undo only uncovers an older one.
useEditorStore.subscribe((state, previous) => {
  const documentChanged = state.document?.id !== previous.document?.id;
  if (documentChanged) undone = [];
  const historyChanged = state.history !== previous.history;
  if (historyChanged) {
    const before = previous.history;
    const top = state.history.undoStack.at(-1);
    let clearedEnded = false;
    if (top && !before.undoStack.includes(top)) {
      for (let index = state.history.undoStack.length - 1; index >= 0; index -= 1) {
        const command = state.history.undoStack[index]!;
        if (before.undoStack.includes(command)) break;
        if (endedRedoCommands.delete(command)) clearedEnded = true;
      }
      if (clearedEnded) endedRedoVersion += 1;
      editTimes.set(top, ++clock);
      if (!before.redoStack.includes(top)) undone = [];
    }
    const replayable = state.history.redoStack.at(-1);
    if (replayable && !before.redoStack.includes(replayable)) undoTimes.set(replayable, ++clock);
    if (clearedEnded) {
      const beforeRedo = redoLabel;
      refreshLabels();
      if (redoLabel === beforeRedo) listeners.forEach((listener) => listener());
      return;
    }
  }
  if (documentChanged || historyChanged
    || state.activeTool !== previous.activeTool
    || state.toolOptions.lassoMode !== previous.toolOptions.lassoMode) {
    refreshLabels();
  }
});

useCanvasDraftHistoryStore.subscribe(refreshLabels);

function timeDraft(own: OwnedDraft, next: CanvasDraft | null): void {
  const newest = clock;
  if (!next || next.kind !== own.draft?.kind) own.steps = [];
  if (next?.points) {
    const marks = next.points;
    // A shorter draft that starts elsewhere is a new one.
    if (marks.length < own.steps.length && marks[0] !== own.steps[0]!.mark) own.steps = [];
    own.steps.length = Math.min(own.steps.length, marks.length);
    marks.forEach((mark, index) => {
      if (own.steps[index]?.mark === mark) return;
      const point = typeof mark === 'object' ? mark : null;
      // Redo puts a point back now, so it is the newest thing done, whenever it was first placed.
      const time = (!restoring && point && pointTimes.get(point)) || ++clock;
      if (point) pointTimes.set(point, time);
      own.steps[index] = { mark, time };
    });
  } else if (next) {
    // Back at an earlier state, by Undo, Escape or the drag itself: nothing changed since, so its time stands.
    const earlier = own.steps.map((step) => step.mark).lastIndexOf(next.mark);
    if (earlier >= 0) own.steps.length = earlier + 1;
    else own.steps.push({ mark: next.mark, time: ++clock });
  }
  if (clock > newest && !restoring) undone = [];
  own.draft = next;
  refreshLabels();
}

function readDrafts(): void {
  for (const own of Object.values(owned)) if (own.port) timeDraft(own, own.port.read());
}

/** The owner reports every change of its draft, and `null` when there is none. */
export function noteCanvasDraft(next: CanvasDraft | null, owner: CanvasDraftOwner = 'tools'): void {
  timeDraft(owned[owner], next);
}

export function registerCanvasDraftUndo(port: CanvasDraftPort, owner: CanvasDraftOwner = 'tools'): () => void {
  const own = owned[owner];
  own.port = port;
  refreshLabels();
  return () => {
    if (own.port !== port) return;
    own.port = null;
    refreshLabels();
  };
}

/** The canvas knows whether a pointer is pressed on it, whatever tool or box took the press. */
export function registerCanvasDrag(port: CanvasDragPort): () => void {
  dragPort = port;
  return () => {
    if (dragPort !== port) return;
    dragPort = null;
    refreshLabels();
  };
}

/** The canvas calls this when the menu may be read during a drag; a press alone never re-renders the menu. */
export const refreshCanvasDraftLabels = refreshLabels;

/** True while any unfinished draft (tool interaction, Transform Selection, open text or live drag) is open. */
export function hasLiveCanvasDraft(): boolean {
  return useCanvasDraftHistoryStore.getState().draft !== null
    || (dragPort?.label() ?? null) !== null
    || Object.values(owned).some((own) => !NO_TOOL_AT_WORK.includes(own) && (own.port ? own.port.read() : own.draft) !== null);
}

/** Drops the drag that is live on the canvas; false when there is none, or an edit made since is newer. */
export function dropCanvasDrag(): boolean {
  if (!dragPort || dragPort.label() === null) return false;
  dragPort.drop();
  readDrafts();
  refreshLabels();
  return true;
}

/** Text being typed takes the step, or takes the press and does nothing when it has none. */
function stepOpenText(intent: 'undo' | 'redo'): boolean {
  const text = useCanvasDraftHistoryStore.getState().draft;
  if (!text) return false;
  if (intent === 'undo' ? text.canUndo : text.canRedo) text.step(intent);
  return true;
}

/**
 * Drops a live drag, or takes the newest draft one step back when that step is newer than the last document
 * edit. False leaves Undo to History.
 */
export function undoCanvasDraft(): boolean {
  if (stepOpenText('undo') || dropCanvasDrag()) return true;
  readDrafts();
  const own = newestDraft();
  if (!own?.port) return false;
  takeBack(own, own.port.stepBack);
  return true;
}

function takeBack(own: OwnedDraft, step: CanvasDraftPort['stepBack']): void {
  const label = own.draft?.label ?? '';
  const restore = step();
  if (own.port) timeDraft(own, own.port.read());
  if (restore) {
    const entry: CanvasDraftRestore = typeof restore === 'function'
      ? { canRestore: () => true, restore }
      : restore;
    undone.push({ label, time: ++clock, ...entry });
  }
  refreshLabels();
}

/** Backspace in a draft of the tools, or a draft's own Undo button: takes the step back whatever is newer, and Redo can return it. */
export function takeBackCanvasDraft(step: CanvasDraftPort['stepBack'], owner: CanvasDraftOwner = 'tools'): void {
  takeBack(owned[owner], step);
}

/** Ends document Redo for an undone Keep once the person changes the reopened draft, without mutating History. */
export function endDocumentRedoForCommand(command: Command): void {
  if (endedRedoCommands.has(command)) return;
  endedRedoCommands.add(command);
  endedRedoVersion += 1;
  const before = redoLabel;
  refreshLabels();
  if (redoLabel === before) listeners.forEach((listener) => listener());
}

/** True when document Redo for `command` was ended by a change to its reopened draft. */
export function isDocumentRedoEnded(command: Command | null | undefined): boolean {
  return command != null && endedRedoCommands.has(command);
}

/** The redo steps still reachable: anything at or behind an ended Ask Keep is hidden without mutating History. */
export function visibleDocumentRedoStack(redoStack: Command[]): Command[] {
  for (let index = redoStack.length - 1; index >= 0; index -= 1) {
    if (endedRedoCommands.has(redoStack[index]!)) return redoStack.slice(index + 1);
  }
  return redoStack;
}

/** Snapshot counter for subscribers that hide or disable ended redo entries. */
export const documentRedoEndedSnapshot = (): number => endedRedoVersion;

/** Brings back the point or box the last Undo took; false leaves Redo to History. */
export function redoCanvasDraft(): boolean {
  if (stepOpenText('redo')) return true;
  const box = newestUndone();
  if (!box) return isTopRedoEnded();
  restoring = true;
  try {
    if (box.restore()) {
      const index = undone.indexOf(box);
      if (index >= 0) undone.splice(index, 1);
      readDrafts();
    }
    return true;
  } finally {
    restoring = false;
    refreshLabels();
  }
}

/** Names what the next Undo takes back from the canvas, `null` when it is a document edit, '' when open text has no step left. */
export const canvasDraftUndoLabel = (): string | null => undoLabel;

/** Names the point or box the next Redo brings back, `null` when it is a document edit, '' when open text has none. */
export const canvasDraftRedoLabel = (): string | null => redoLabel;

export function subscribeCanvasDraftUndo(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** A crop or a turn of the photo gives each point of a path a new place, not a new time. */
export function carryDraftPointTime(from: object, to: object): void {
  const time = pointTimes.get(from);
  if (time !== undefined) pointTimes.set(to, time);
}

/** Whether a path or lasso is open point by point, so the next Enter belongs to it. */
export function canvasPathIsOpen(): boolean {
  return (owned.tools.draft?.points?.length ?? 0) > 0;
}
