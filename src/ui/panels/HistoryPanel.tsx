import {
  CheckCircle2,
  Copy,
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
  X,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { clsx } from 'clsx';

import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboardText';
import {
  historyMemoryUsageMeta,
  historySummaryCopyMeta,
  historySummaryPayload,
  type HistoryMemoryUsageMeta,
} from '@/lib/historySummary';
import { useEditorStore } from '@/state/editorStore';
import {
  currentHistoryIndex,
  filterHistoryTimelineEntries,
  HISTORY_KIND_FILTERS,
  historyEntryActionLabel,
  historyEntryPhase,
  historyIconForCommand,
  historyKindFilterCount,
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
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ConfirmDialog, SearchInput, Tooltip } from '@/ui/primitives';

export function HistoryPanel() {
  const history = useEditorStore((state) => state.history);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const jumpToHistory = useEditorStore((state) => state.jumpToHistory);
  const clearHistory = useEditorStore((state) => state.clearHistory);
  const document = useEditorStore((state) => state.document);
  const actions = useCanvasActions();
  const hasDocument = Boolean(document);
  const entries = document ? historyTimelineEntries(history) : [];
  const hasHistoryCommands = history.undoStack.length > 0 || history.redoStack.length > 0;
  const currentIndex = currentHistoryIndex(history);
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [historyKindFilter, setHistoryKindFilter] = useState<HistoryIcon | null>(null);
  const filteredEntries = filterHistoryTimelineEntries(entries, historySearch, historyKindFilter);
  const filtering = historySearch.trim().length > 0 || historyKindFilter !== null;
  const stats = historyTimelineStats(history);
  const memoryMeta = historyMemoryUsageMeta(history);
  const undoMeta = historyPanelActionMeta('undo', history, hasDocument);
  const redoMeta = historyPanelActionMeta('redo', history, hasDocument);
  const clearMeta = historyPanelActionMeta('clear', history, hasDocument);
  const copyMeta = historySummaryCopyMeta(hasDocument, filtering);
  const historySearchDisabled = !document || entries.length <= 1;
  const historySearchMeta = historyPanelSearchMeta(hasDocument, entries.length);
  const emptyState = !document || filteredEntries.length === 0
    ? historyPanelEmptyState({ filtering, hasDocument, query: historySearch })
    : null;
  const clearHistoryFilters = () => {
    setHistorySearch('');
    setHistoryKindFilter(null);
  };
  const copyHistorySummary = async () => {
    if (!document) {
      return;
    }

    try {
      const summaryOptions = filtering ? {
        documentName: document.name,
        scope: {
          entries: filteredEntries,
          label: 'Filtered timeline (' + filteredEntries.length.toString() + '/' + entries.length.toString() + ' rows)',
        },
      } : { documentName: document.name };
      const payload = historySummaryPayload(history, summaryOptions);
      await copyTextToClipboard(payload.text);
      actions?.showToast(payload.successMessage, 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, 'Could not copy history summary.'), 'error');
    }
  };

  return (
    <div className="space-y-2 p-3">
      <div className="grid grid-cols-4 gap-2">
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
        <HistoryActionButton
          disabled={!document}
          icon={Copy}
          meta={copyMeta}
          onClick={() => {
            void copyHistorySummary();
          }}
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
        placeholder="Search history or kind"
        value={historySearch}
      />
      {document && hasHistoryCommands ? (
        <div className="flex flex-wrap items-center gap-1">
          <div aria-label="History kind filters" className="flex flex-wrap gap-1">
            {HISTORY_KIND_FILTERS.map((filter) => {
              const active = historyKindFilter === filter.icon;
              const Icon = iconComponentForHistoryIcon(filter.icon);
              const count = historyKindFilterCount(entries, filter.icon);
              const countLabel = count.toString();

              return (
                <Tooltip
                  content={
                    (active ? 'Clear ' : 'Filter history by ') +
                    filter.label.toLowerCase() +
                    ' (' +
                    countLabel +
                    ' ' +
                    (count === 1 ? 'state' : 'states') +
                    ')'
                  }
                  key={filter.query}
                  side="bottom"
                >
                  <button
                    aria-pressed={active}
                    className={clsx(
                      'focus-ring inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[10px] transition-colors duration-150 ease-pro',
                      active
                        ? 'border-accent-muted bg-accent-muted text-primary'
                        : 'border-border bg-input text-muted hover:bg-hover hover:text-primary',
                    )}
                    onClick={() => setHistoryKindFilter(active ? null : filter.icon)}
                    type="button"
                  >
                    <Icon aria-hidden="true" className="h-3 w-3" />
                    {filter.label}
                    <span className="numeric text-[9px] opacity-80">{countLabel}</span>
                  </button>
                </Tooltip>
              );
            })}
          </div>
          {filtering ? (
            <Tooltip content="Clear history filters" side="bottom">
              <button
                aria-label="Clear history filters"
                className="focus-ring inline-flex h-6 items-center gap-1 rounded border border-border bg-input px-1.5 text-[10px] text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                onClick={clearHistoryFilters}
                type="button"
              >
                <X aria-hidden="true" className="h-3 w-3" />
                Clear
              </button>
            </Tooltip>
          ) : null}
        </div>
      ) : null}
      {document ? (
        <div aria-label="History statistics" className="grid grid-cols-3 gap-2">
          <HistoryStat label="Undo" value={stats.undoCount.toString()} />
          <HistoryStat label="Redo" value={stats.redoCount.toString()} />
          <HistoryMemoryStat meta={memoryMeta} />
        </div>
      ) : null}
      <div className="max-h-[300px] overflow-y-auto rounded border border-border bg-input">
        {emptyState ? (
          <HistoryEmptyState
            onClearSearch={clearHistoryFilters}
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
    <div className="flex h-9 items-center justify-between gap-2 rounded border border-border bg-input px-2 text-[11px]">
      <span className="text-muted">{label}</span>
      <span className="numeric text-primary">{value}</span>
    </div>
  );
}

function HistoryMemoryStat({ meta }: { meta: HistoryMemoryUsageMeta }) {
  return (
    <Tooltip content={meta.tooltip} side="left">
      <div
        aria-label={meta.ariaLabel}
        className="focus-ring flex h-9 flex-col justify-center gap-1 rounded border border-border bg-input px-2 text-[11px]"
        tabIndex={0}
      >
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="text-muted">Memory</span>
          <span className="numeric min-w-0 truncate text-primary">{meta.retainedLabel}</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-border">
            <div
              className={clsx('h-full rounded-full', historyMemoryBarClass(meta.percent))}
              style={{ width: meta.percent.toString() + '%' }}
            />
          </div>
          <span className="numeric w-7 text-right text-[9px] text-muted">{meta.percentLabel}</span>
        </div>
      </div>
    </Tooltip>
  );
}

function historyMemoryBarClass(percent: number): string {
  if (percent >= 90) {
    return 'bg-danger';
  }

  if (percent >= 70) {
    return 'bg-accent-hover';
  }

  return 'bg-accent';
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
