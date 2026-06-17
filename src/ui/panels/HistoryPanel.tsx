import { CheckCircle2, Eraser, Layers, MousePointerSquareDashed, Paintbrush, RotateCcw, RotateCw, SlidersHorizontal, Trash2 } from 'lucide-react';

import { useEditorStore } from '@/state/editorStore';
import { allHistoryEntries, currentHistoryIndex, type Command } from '@/state/history';

export function HistoryPanel() {
  const history = useEditorStore((state) => state.history);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const jumpToHistory = useEditorStore((state) => state.jumpToHistory);
  const clearHistory = useEditorStore((state) => state.clearHistory);
  const document = useEditorStore((state) => state.document);
  const entries = allHistoryEntries(history);
  const currentIndex = currentHistoryIndex(history);

  return (
    <div className="space-y-2 p-3">
      <div className="grid grid-cols-3 gap-2">
        <button
          className="focus-ring flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-input text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
          disabled={history.undoStack.length === 0}
          onClick={undo}
          type="button"
        >
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
          Undo
        </button>
        <button
          className="focus-ring flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-input text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
          disabled={history.redoStack.length === 0}
          onClick={redo}
          type="button"
        >
          <RotateCw aria-hidden="true" className="h-3.5 w-3.5" />
          Redo
        </button>
        <button
          className="focus-ring flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-input text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
          disabled={entries.length === 0}
          onClick={clearHistory}
          type="button"
        >
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          Clear
        </button>
      </div>
      <div className="overflow-hidden rounded border border-border bg-input">
        {!document ? (
          <div className="px-3 py-5 text-center text-[12px] text-muted">No document</div>
        ) : (
          <>
            <HistoryRow
              command={null}
              current={currentIndex === -1}
              index={-1}
              label="Opened document"
              onJump={jumpToHistory}
            />
            {entries.map((command, index) => (
              <HistoryRow
                command={command}
                current={index === currentIndex}
                index={index}
                key={command.label + '-' + index.toString()}
                label={command.label}
                onJump={jumpToHistory}
              />
            ))}
          </>
        )}
      </div>
    </div>
  );
}

interface HistoryRowProps {
  command: Command | null;
  current: boolean;
  index: number;
  label: string;
  onJump: (index: number) => void;
}

function HistoryRow({ command, current, index, label, onJump }: HistoryRowProps) {
  const Icon = iconForCommand(command);

  return (
    <button
      className={
        current
          ? 'focus-ring flex h-8 w-full items-center gap-2 border-b border-border bg-active px-2 text-left text-primary last:border-b-0'
          : 'focus-ring flex h-8 w-full items-center gap-2 border-b border-border px-2 text-left text-secondary transition-colors duration-150 ease-pro last:border-b-0 hover:bg-hover hover:text-primary'
      }
      onClick={() => onJump(index)}
      type="button"
    >
      <span className="numeric w-5 text-[10px] text-muted">{index + 2}</span>
      <Icon aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
      <span className="min-w-0 flex-1 truncate text-[12px]">{label}</span>
      {current ? <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-accent" /> : null}
    </button>
  );
}

function iconForCommand(command: Command | null) {
  const label = command?.label.toLowerCase() ?? '';

  if (label.includes('brush') || label.includes('pencil')) {
    return Paintbrush;
  }

  if (label.includes('erase') || label.includes('mask')) {
    return Eraser;
  }

  if (label.includes('selection') || label.includes('select')) {
    return MousePointerSquareDashed;
  }

  if (label.includes('effect') || label.includes('adjustment') || label.includes('opacity')) {
    return SlidersHorizontal;
  }

  if (label.includes('layer') || label.includes('image')) {
    return Layers;
  }

  return RotateCcw;
}
