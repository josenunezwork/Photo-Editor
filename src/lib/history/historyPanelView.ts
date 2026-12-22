import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { clockTimeText } from '@/lib/shell/timeFormat';
import {
  type Command,
  historyCommandSeenAt,
  historyEntryPhase,
  type HistoryIcon,
  historyIconForCommand,
  type HistoryKindFilter,
  type HistoryPanelAction,
  type HistoryPanelActionMeta,
  type HistoryPanelEmptyState,
  type HistoryPanelSearchMeta,
  type HistoryState,
  type HistoryTimelineEntry,
  historyTimelineStats,
  nextRedoLabel,
  nextUndoLabel,
} from '@/state/history';

export function historyStepCountLabel(count: number): string {
  return count.toString() + (count === 1 ? ' step' : ' steps');
}

export function filterHistoryTimelineEntries(
  entries: readonly HistoryTimelineEntry[],
  query: string,
  kind: HistoryIcon | null = null
): HistoryTimelineEntry[] {
  const normalizedQuery = query.trim().toLowerCase();
  const kindFilteredEntries = kind
    ? entries.filter((entry) => historyIconForCommand(entry.command) === kind)
    : entries;

  if (!normalizedQuery) {
    return [...kindFilteredEntries];
  }

  return kindFilteredEntries.filter((entry) => {
    const icon = historyIconForCommand(entry.command);
    const searchText = entry.label + ' ' + icon + ' ' + HISTORY_ICON_SEARCH_TERMS[icon];
    return searchText.toLowerCase().includes(normalizedQuery);
  });
}

export function historyKindFilterCount(entries: readonly HistoryTimelineEntry[], kind: HistoryIcon): number {
  return entries.filter((entry) => historyIconForCommand(entry.command) === kind).length;
}

export function historyPanelEmptyState({
  filtering, hasDocument, query = '',
}: {
  filtering: boolean;
  hasDocument: boolean;
  query?: string;
}): HistoryPanelEmptyState | null {
  if (!hasDocument) {
    return {
      body: FIRST_RUN_EMPTY_COPY.historyPurpose,
      kind: 'no-document',
      title: 'No photo open',
    };
  }

  if (filtering) {
    const trimmedQuery = query.trim();

    return {
      // AGENTS.md: curly quotes for every quoted name AND every echoed query.
      // This is the echoed-query case the rule names explicitly.
      body: trimmedQuery
        ? 'No steps match “' + trimmedQuery + '”. Clear Search to return to the full timeline.'
        : 'Clear the history filters to return to the full timeline.',
      kind: 'clear-search',
      title: 'No matching steps',
    };
  }

  return null;
}

export function historyPanelSearchMeta(hasDocument: boolean, timelineEntryCount: number): HistoryPanelSearchMeta {
  if (!hasDocument) {
    return {
      ariaLabel: 'Open or create a document to search history',
      tooltip: 'Open or create a document to search history',
    };
  }

  if (timelineEntryCount <= 1) {
    return {
      ariaLabel: 'Make an edit to build searchable history',
      tooltip: 'Make an edit to build searchable history',
    };
  }

  return {
    ariaLabel: 'Search history',
    tooltip: 'Search undo and redo steps by label or kind',
  };
}

/** The clock reading shown for a step, or null when the step was never stamped (the opening state). */
export function historyStepTimeLabel(command: Command | null): string | null {
  const at = command ? historyCommandSeenAt.get(command) : undefined;
  if (at === undefined) return null;
  return clockTimeText(at, { seconds: true });
}

export function historyEntryActionLabel(entryIndex: number, activeIndex: number): string {
  const phase = historyEntryPhase(entryIndex, activeIndex);

  if (phase === 'past') {
    return 'Undo to this step';
  }

  if (phase === 'future') {
    return 'Redo to this step';
  }

  return 'Current step';
}

export function historyPanelActionMeta(
  action: HistoryPanelAction,
  history: HistoryState,
  hasDocument: boolean
): HistoryPanelActionMeta {
  if (action === 'undo') {
    const nextLabel = nextUndoLabel(history);

    if (!hasDocument) {
      return {
        ariaLabel: 'Open or create a document to undo edits',
        label: 'Undo',
        tooltip: 'Open or create a document to undo edits',
      };
    }

    return nextLabel
      ? { ariaLabel: 'Undo ' + nextLabel, label: 'Undo', tooltip: 'Undo ' + nextLabel }
      : { ariaLabel: 'No edits to undo', label: 'Undo', tooltip: 'No edits to undo' };
  }

  if (action === 'redo') {
    const nextLabel = nextRedoLabel(history);

    if (!hasDocument) {
      return {
        ariaLabel: 'Open or create a document to redo edits',
        label: 'Redo',
        tooltip: 'Open or create a document to redo edits',
      };
    }

    return nextLabel
      ? { ariaLabel: 'Redo ' + nextLabel, label: 'Redo', tooltip: 'Redo ' + nextLabel }
      : { ariaLabel: 'No edits to redo', label: 'Redo', tooltip: 'No edits to redo' };
  }

  const stats = historyTimelineStats(history);
  const commandCount = stats.totalCommandCount;

  if (!hasDocument) {
    return {
      ariaLabel: 'Open or create a document to clear history',
      label: 'Clear',
      tooltip: 'Open or create a document to clear history',
    };
  }

  if (commandCount === 0) {
    return {
      ariaLabel: 'No history to clear',
      label: 'Clear',
      tooltip: 'No history to clear',
    };
  }

  return {
    ariaLabel: 'Clear ' + historyStepCountLabel(commandCount) + ' from history',
    label: 'Clear',
    tooltip: 'Clear history (' + stats.undoCount.toString() + ' undo, ' + stats.redoCount.toString() + ' redo)',
  };
}

export const HISTORY_ICON_SEARCH_TERMS: Record<HistoryIcon, string> = {
  adjustment: 'adjustment effect filter color tone style look',
  brush: 'brush paint stroke',
  file: 'file document',
  fill: 'fill',
  generic: 'history command edit',
  layer: 'layer stack',
  mask: 'mask alpha',
  selection: 'selection select marching ants',
  transform: 'transform geometry position placement',
};

export const HISTORY_KIND_FILTERS: readonly HistoryKindFilter[] = [
  { icon: 'transform', label: 'Transform', query: 'transform' },
  { icon: 'layer', label: 'Layer', query: 'layer' },
  { icon: 'selection', label: 'Selection', query: 'selection' },
  { icon: 'mask', label: 'Mask', query: 'mask' },
  { icon: 'brush', label: 'Brush', query: 'brush' },
  { icon: 'fill', label: 'Fill', query: 'fill' },
  { icon: 'adjustment', label: 'Adjust', query: 'adjustment' },
  { icon: 'file', label: 'File', query: 'file' },
];
