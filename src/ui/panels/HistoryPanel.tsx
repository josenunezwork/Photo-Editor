import { CheckCircle2, RotateCcw, RotateCw } from 'lucide-react';

import { useEditorStore } from '@/state/editorStore';

export function HistoryPanel() {
  const history = useEditorStore((state) => state.history);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const labels = history.undoStack.map((command) => command.label);

  return (
    <div className="space-y-2 p-3">
      <div className="grid grid-cols-2 gap-2">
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
      </div>
      <div className="overflow-hidden rounded border border-border bg-input">
        {labels.length === 0 ? (
          <div className="px-3 py-5 text-center text-[12px] text-muted">No edits yet</div>
        ) : (
          labels.map((label, index) => {
            const current = index === labels.length - 1;

            return (
              <div
                className={
                  current
                    ? 'flex h-8 items-center gap-2 border-b border-border bg-active px-2 text-primary last:border-b-0'
                    : 'flex h-8 items-center gap-2 border-b border-border px-2 text-secondary last:border-b-0'
                }
                key={label + '-' + index.toString()}
              >
                <span className="numeric w-5 text-[10px] text-muted">{index + 1}</span>
                <span className="min-w-0 flex-1 truncate text-[12px]">{label}</span>
                {current ? <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-accent" /> : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
