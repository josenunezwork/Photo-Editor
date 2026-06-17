export interface Command {
  label: string;
  do: () => void;
  undo: () => void;
}

export interface HistoryState {
  undoStack: Command[];
  redoStack: Command[];
  maxDepth: number;
}

export function createHistoryState(maxDepth = 80): HistoryState {
  return {
    undoStack: [],
    redoStack: [],
    maxDepth,
  };
}

export function pushCommand(history: HistoryState, command: Command): HistoryState {
  const undoStack = [...history.undoStack, command].slice(-history.maxDepth);

  return {
    ...history,
    undoStack,
    redoStack: [],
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
    },
  };
}

export function redoCommand(history: HistoryState): { history: HistoryState; command: Command | null } {
  const command = history.redoStack[history.redoStack.length - 1] ?? null;

  if (!command) {
    return { history, command };
  }

  return {
    command,
    history: {
      ...history,
      undoStack: [...history.undoStack, command],
      redoStack: history.redoStack.slice(0, -1),
    },
  };
}
