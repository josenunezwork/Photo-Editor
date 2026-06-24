import {
  CheckCircle2,
  Eraser,
  FileText,
  Layers,
  Move,
  MousePointerSquareDashed,
  Paintbrush,
  PaintBucket,
  RotateCcw,
  RotateCw,
  Search,
  SlidersHorizontal,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { clsx } from 'clsx';

import { formatBytes } from '@/lib/documentStats';
import { useEditorStore } from '@/state/editorStore';
import {
  currentHistoryIndex,
  filterHistoryTimelineEntries,
  historyEntryActionLabel,
  historyEntryPhase,
  historyIconForCommand,
  historyPanelActionMeta,
  historyPanelEmptyState,
  historyPanelSearchMeta,
  historyTimelineStats,
  historyTimelineEntries,
  type Command,
  type HistoryEntryPhase,
  type HistoryIcon,
  type HistoryPanelActionMeta,
  type HistoryPanelEmptyState,
} from '@/state/history';
import { ConfirmDialog, SearchInput, Tooltip } from '@/ui/primitives';

export function HistoryPanel() {
  const history = useEditorStore((state) => state.history);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const jumpToHistory = useEditorStore((state) => state.jumpToHistory);
  const clearHistory = useEditorStore((state) => state.clearHistory);
  const document = useEditorStore((state) => state.document);
  const hasDocument = Boolean(document);
  const entries = document ? historyTimelineEntries(history) : [];
  const hasHistoryCommands = history.undoStack.length > 0 || history.redoStack.length > 0;
  const currentIndex = currentHistoryIndex(history);
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const filteredEntries = filterHistoryTimelineEntries(entries, historySearch);
  const filtering = historySearch.trim().length > 0;
  const stats = historyTimelineStats(history);
  const undoMeta = historyPanelActionMeta('undo', history, hasDocument);
  const redoMeta = historyPanelActionMeta('redo', history, hasDocument);
  const clearMeta = historyPanelActionMeta('clear', history, hasDocument);
  const historySearchDisabled = !document || entries.length <= 1;
  const historySearchMeta = historyPanelSearchMeta(hasDocument, entries.length);
  const emptyState = !document || filteredEntries.length === 0
    ? historyPanelEmptyState({ filtering, hasDocument, query: historySearch })
    : null;

  return (
    <div className="space-y-2 p-3">
      <div className="grid grid-cols-3 gap-2">
        <HistoryActionButton
          disabled={!document || history.undoStack.length === 0}
          icon={RotateCcw}
          meta={undoMeta}
          onClick={undo}
        />
        <HistoryActionButton
          disabled={!document || history.redoStack.length === 0}
          icon={RotateCw}
          meta={redoMeta}
          onClick={redo}
        />
        <HistoryActionButton
          disabled={!document || !hasHistoryCommands}
          icon={Trash2}
          meta={clearMeta}
          onClick={() => setClearDialogOpen(true)}
        />
      </div>
      <SearchInput
        clearLabel="Clear history search"
        countLabel={filtering ? filteredEntries.length.toString() + '/' + entries.length.toString() : undefined}
        disabled={historySearchDisabled}
        disabledLabel={historySearchMeta.ariaLabel}
        disabledTooltip={historySearchMeta.tooltip}
        label={historySearchMeta.ariaLabel}
        onChange={setHistorySearch}
        onClear={() => setHistorySearch('')}
        placeholder="Search history"
        value={historySearch}
      />
      {document ? (
        <div aria-label="History statistics" className="grid grid-cols-3 gap-2">
          <HistoryStat label="Undo" value={stats.undoCount.toString()} />
          <HistoryStat label="Redo" value={stats.redoCount.toString()} />
          <Tooltip content={'Retained history snapshots. Limit: ' + formatBytes(stats.maxMemoryBytes)} side="left">
            <div className="flex h-7 items-center justify-between gap-2 rounded border border-border bg-input px-2 text-[11px]">
              <span className="text-muted">Memory</span>
              <span className="numeric min-w-0 truncate text-primary">{formatBytes(stats.retainedMemoryBytes)}</span>
            </div>
          </Tooltip>
        </div>
      ) : null}
      <div className="overflow-hidden rounded border border-border bg-input">
        {emptyState ? (
          <HistoryEmptyState
            onClearSearch={() => setHistorySearch('')}
            state={emptyState}
          />
        ) : (
          <>
            {filteredEntries.map((entry) => (
              <HistoryRow
                command={entry.command}
                currentIndex={currentIndex}
                index={entry.index}
                key={entry.label + '-' + entry.index.toString()}
                label={entry.label}
                onJump={jumpToHistory}
              />
            ))}
          </>
        )}
      </div>
      <ConfirmDialog
        body="This permanently removes the undo and redo history for the current document. The current canvas stays unchanged."
        confirmLabel="Clear History"
        onConfirm={clearHistory}
        onOpenChange={setClearDialogOpen}
        open={clearDialogOpen}
        title="Clear History"
      />
    </div>
  );
}

function HistoryEmptyState({
  onClearSearch,
  state,
}: {
  onClearSearch: () => void;
  state: HistoryPanelEmptyState;
}) {
  const Icon = state.kind === 'clear-search' ? Search : FileText;

  return (
    <div className="flex min-h-[170px] flex-col items-center justify-center px-3 py-6 text-center">
      <Icon aria-hidden="true" className="mb-2 h-5 w-5 text-muted" />
      <div className="text-[12px] font-medium text-secondary">{state.title}</div>
      <div className="mt-1 max-w-[220px] text-[11px] leading-4 text-muted">{state.body}</div>
      {state.kind === 'clear-search' ? (
        <button
          className="focus-ring mt-3 h-7 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={onClearSearch}
          type="button"
        >
          Clear search
        </button>
      ) : null}
    </div>
  );
}

function HistoryActionButton({
  disabled,
  icon: Icon,
  meta,
  onClick,
}: {
  disabled: boolean;
  icon: LucideIcon;
  meta: HistoryPanelActionMeta;
  onClick: () => void;
}) {
  const actionClassName = clsx(
    'focus-ring flex h-7 w-full items-center justify-center gap-1.5 rounded border border-border bg-input text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary',
    disabled && 'cursor-not-allowed opacity-40 hover:bg-input hover:text-secondary',
  );

  if (disabled) {
    return (
      <Tooltip content={meta.tooltip} side="bottom">
        <span
          aria-disabled="true"
          aria-label={meta.ariaLabel}
          className={actionClassName}
          role="button"
          tabIndex={0}
        >
          <Icon aria-hidden="true" className="h-3.5 w-3.5" />
          {meta.label}
        </span>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={meta.tooltip} side="bottom">
      <button
        aria-label={meta.ariaLabel}
        className={actionClassName}
        onClick={onClick}
        type="button"
      >
        <Icon aria-hidden="true" className="h-3.5 w-3.5" />
        {meta.label}
      </button>
    </Tooltip>
  );
}

function HistoryStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex h-7 items-center justify-between gap-2 rounded border border-border bg-input px-2 text-[11px]">
      <span className="text-muted">{label}</span>
      <span className="numeric text-primary">{value}</span>
    </div>
  );
}

interface HistoryRowProps {
  command: Command | null;
  currentIndex: number;
  index: number;
  label: string;
  onJump: (index: number) => void;
}

function HistoryRow({ command, currentIndex, index, label, onJump }: HistoryRowProps) {
  const Icon = iconComponentForHistoryIcon(historyIconForCommand(command));
  const phase = historyEntryPhase(index, currentIndex);
  const actionLabel = historyEntryActionLabel(index, currentIndex);
  const current = phase === 'current';

  return (
    <Tooltip content={actionLabel} side="left">
      <button
        aria-current={current ? 'step' : undefined}
        aria-label={actionLabel + ': ' + label}
        className={clsx(
          'focus-ring flex h-8 w-full items-center gap-2 border-b border-border px-2 text-left last:border-b-0',
          'transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary',
          current ? 'bg-active text-primary' : 'text-secondary',
          phase === 'future' && 'opacity-65',
        )}
        onClick={() => onJump(index)}
        type="button"
      >
        <span className="numeric w-5 text-[10px] text-muted">{index + 2}</span>
        <Icon aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
        <span className="min-w-0 flex-1 truncate text-[12px]">{label}</span>
        <HistoryPhaseBadge phase={phase} />
      </button>
    </Tooltip>
  );
}

function HistoryPhaseBadge({ phase }: { phase: HistoryEntryPhase }) {
  if (phase === 'current') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-accent/60 bg-accent-muted px-1.5 py-0.5 text-[10px] text-primary">
        <CheckCircle2 aria-hidden="true" className="h-3 w-3 text-accent" />
        Current
      </span>
    );
  }

  return (
    <span
      className={clsx(
        'numeric rounded border px-1.5 py-0.5 text-[10px]',
        phase === 'future' ? 'border-accent-muted text-accent-hover' : 'border-border text-muted',
      )}
    >
      {phase === 'future' ? 'Redo' : 'Undo'}
    </span>
  );
}

function iconComponentForHistoryIcon(icon: HistoryIcon): LucideIcon {
  if (icon === 'brush') {
    return Paintbrush;
  }

  if (icon === 'fill') {
    return PaintBucket;
  }

  if (icon === 'layer') {
    return Layers;
  }

  if (icon === 'mask') {
    return Eraser;
  }

  if (icon === 'adjustment') {
    return SlidersHorizontal;
  }

  if (icon === 'selection') {
    return MousePointerSquareDashed;
  }

  if (icon === 'transform') {
    return Move;
  }

  if (icon === 'file') {
    return FileText;
  }

  return RotateCcw;
}
