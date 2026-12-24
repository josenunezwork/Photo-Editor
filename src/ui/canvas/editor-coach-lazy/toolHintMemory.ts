import { create } from 'zustand';

import { type ToolId, TOOL_IDS } from '@/model/toolRegistry';

const TOOL_HINT_STORAGE_KEY = 'gimpshop:toolHints';

interface SavedToolHints {
  readonly off: boolean;
  /** Tools whose gesture was made, or whose hint was closed. */
  readonly learned: readonly ToolId[];
}

/** Unreadable or malformed storage reads as "nothing learned yet". */
function readToolHints(): SavedToolHints {
  try {
    const saved = JSON.parse(localStorage.getItem(TOOL_HINT_STORAGE_KEY) ?? 'null') as { off?: unknown; learned?: unknown } | null;
    const learned = Array.isArray(saved?.learned) ? saved.learned : [];
    return { off: saved?.off === true, learned: TOOL_IDS.filter((tool) => learned.includes(tool)) };
  } catch {
    return { off: false, learned: [] };
  }
}

interface ToolHintMemory extends SavedToolHints {
  readonly learn: (tool: ToolId) => void;
  readonly setOff: (off: boolean) => void;
}

export const useToolHintMemory = create<ToolHintMemory>((set) => {
  const save = (change: (saved: SavedToolHints) => SavedToolHints) => {
    // Read again before writing: another tab may have learned a tool since this one loaded.
    const next = change(readToolHints());
    try {
      localStorage.setItem(TOOL_HINT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* The open page still honours it. */
    }
    set(next);
  };
  return {
    ...readToolHints(),
    learn: (tool) => { save((saved) => ({ ...saved, learned: [...new Set([...saved.learned, tool])] })); },
    setOff: (off) => { save((saved) => ({ ...saved, off })); },
  };
});

window.addEventListener('storage', (event) => {
  if (event.key === TOOL_HINT_STORAGE_KEY || event.key === null) useToolHintMemory.setState(readToolHints());
});
