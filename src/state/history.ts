export interface Command {
  label: string;
  do: () => void;
  undo: () => void;
  icon?: HistoryIcon;
  memoryBytes?: number;
  coalesceKey?: string;
  /**
   * Releases any GPU snapshot textures this command owns. Invoked exactly once, when the command leaves
   * history permanently (depth/memory trim, redo-stack clear on a divergent edit, or clearHistory) — never
   * on ordinary undo/redo, where the snapshots are still needed.
   */
  dispose?: () => void;
}

export type HistoryIcon = 'brush' | 'fill' | 'layer' | 'mask' | 'adjustment' | 'selection' | 'transform' | 'file' | 'generic';

export interface HistoryState {
  undoStack: Command[];
  redoStack: Command[];
  maxDepth: number;
  maxMemoryBytes: number;
  estimatedMemoryBytes: number;
}

const DEFAULT_MAX_HISTORY_MEMORY = 512 * 1024 * 1024;

export function createHistoryState(maxDepth = 120, maxMemoryBytes = DEFAULT_MAX_HISTORY_MEMORY): HistoryState {
  return {
    undoStack: [],
    redoStack: [],
    maxDepth,
    maxMemoryBytes,
    estimatedMemoryBytes: 0,
  };
}

export function pushCommand(history: HistoryState, command: Command): HistoryState {
  const coalescing =
    command.coalesceKey && history.undoStack[history.undoStack.length - 1]?.coalesceKey === command.coalesceKey;

  if (coalescing) {
    // the superseded command's snapshots are no longer reachable
    history.undoStack[history.undoStack.length - 1]?.dispose?.();
  }

  const mergedUndoStack = coalescing
    ? [...history.undoStack.slice(0, -1), command]
    : [...history.undoStack, command];
  const undoStack = trimUndoStack(mergedUndoStack, history.maxDepth, history.maxMemoryBytes);

  // a divergent edit discards the redo branch permanently
  disposeCommands(history.redoStack);

  return {
    ...history,
    undoStack,
    redoStack: [],
    estimatedMemoryBytes: estimateStackMemory(undoStack),
  };
}

export function undoCommand(history: HistoryState): { history: HistoryState; command: Command | null } {
  const command = history.undoStack[history.undoStack.length - 1] ?? null;

  if (!command) {
    return { history, command };
  }

  return {
    command,
    history: {
      ...history,
      undoStack: history.undoStack.slice(0, -1),
      redoStack: [...history.redoStack, command],
      estimatedMemoryBytes: estimateStackMemory(history.undoStack.slice(0, -1)),
    },
  };
}

export function redoCommand(history: HistoryState): { history: HistoryState; command: Command | null } {
  const command = history.redoStack[history.redoStack.length - 1] ?? null;

  if (!command) {
    return { history, command };
  }

  const undoStack = trimUndoStack([...history.undoStack, command], history.maxDepth, history.maxMemoryBytes);

  return {
    command,
    history: {
      ...history,
      undoStack,
      redoStack: history.redoStack.slice(0, -1),
      estimatedMemoryBytes: estimateStackMemory(undoStack),
    },
  };
}

export function clearHistory(history: HistoryState): HistoryState {
  disposeCommands(history.undoStack);
  disposeCommands(history.redoStack);

  return {
    ...history,
    undoStack: [],
    redoStack: [],
    estimatedMemoryBytes: 0,
  };
}

export function nextUndoLabel(history: HistoryState): string | null {
  return history.undoStack[history.undoStack.length - 1]?.label ?? null;
}

export function nextRedoLabel(history: HistoryState): string | null {
  return history.redoStack[history.redoStack.length - 1]?.label ?? null;
}

export function allHistoryEntries(history: HistoryState): Command[] {
  return [...history.undoStack, ...history.redoStack.slice().reverse()];
}

export function currentHistoryIndex(history: HistoryState): number {
  return history.undoStack.length - 1;
}

function disposeCommands(commands: Command[]): void {
  for (const command of commands) {
    command.dispose?.();
  }
}

function trimUndoStack(commands: Command[], maxDepth: number, maxMemoryBytes: number): Command[] {
  let trimmed = commands;

  if (trimmed.length > maxDepth) {
    const dropCount = trimmed.length - maxDepth;
    disposeCommands(trimmed.slice(0, dropCount));
    trimmed = trimmed.slice(dropCount);
  }

  let memory = estimateStackMemory(trimmed);

  while (trimmed.length > 0 && memory > maxMemoryBytes) {
    const dropped = trimmed[0];
    trimmed = trimmed.slice(1);
    memory -= dropped?.memoryBytes ?? 0;
    dropped?.dispose?.();
  }

  return trimmed;
}

function estimateStackMemory(commands: Command[]): number {
  return commands.reduce((total, command) => total + (command.memoryBytes ?? 0), 0);
}
