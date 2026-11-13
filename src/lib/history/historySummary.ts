import { formatBytes } from '@/lib/document/documentStats';
import { HISTORY_BASELINE_LABEL } from './historyBaselineCopy';

import {
  currentHistoryIndex,
  historyEntryPhase,
  historyIconForCommand,
  historyTimelineEntries,
  historyTimelineStats,
  nextRedoLabel,
  nextUndoLabel,
  type HistoryEntryPhase,
  type HistoryState,
  type HistoryTimelineEntry,
} from '@/state/history';

export interface HistorySummaryPayload {
  commandCount: number;
  currentLabel: string;
  redoCount: number;
  successMessage: string;
  text: string;
  undoCount: number;
}

export interface HistorySummaryCopyMeta {
  ariaLabel: string;
  label: string;
  tooltip: string;
}

export interface HistoryMemoryUsageMeta {
  ariaLabel: string;
  limitLabel: string;
  percent: number;
  percentLabel: string;
  retainedLabel: string;
  /** Shown on the meter's line only once the meter is nearly full; `null` until then. */
  releaseWarning: string | null;
  tooltip: string;
}

/** The meter is where a user can still find out why older steps are going away; the eviction toast is said once. */
export const HISTORY_MEMORY_RELEASE_WARNING = 'Older states are released as this fills.';
const HISTORY_MEMORY_WARNING_PERCENT = 90;

export interface HistorySummaryScope {
  entries: readonly HistoryTimelineEntry[];
  label: string;
}

export interface HistorySummaryOptions {
  documentName?: string;
  scope?: HistorySummaryScope;
}

export function historyStateLabel(entryIndex: number): string {
  return 'State ' + (entryIndex + 2).toString();
}

export function historySummaryCopyMeta(hasDocument: boolean, filtered = false): HistorySummaryCopyMeta {
  if (!hasDocument) {
    return {
      ariaLabel: 'Open or create a document to copy history summary',
      label: 'Copy',
      tooltip: 'Open or create a document to copy history summary',
    };
  }

  return {
    ariaLabel: filtered ? 'Copy filtered history summary' : 'Copy history summary',
    label: 'Copy',
    tooltip: filtered ? 'Copy filtered history summary for handoff notes' : 'Copy history summary for handoff notes',
  };
}

export function historySummaryPayload(history: HistoryState, options: HistorySummaryOptions = {}): HistorySummaryPayload {
  const stats = historyTimelineStats(history);
  const entries = historyTimelineEntries(history);
  const timelineEntries = options.scope?.entries ?? entries;
  const documentName = options.documentName?.trim();
  const scopeLabel = options.scope?.label.trim();
  const activeIndex = currentHistoryIndex(history);
  const currentLabel = entries.find((entry) => entry.index === activeIndex)?.label ?? HISTORY_BASELINE_LABEL;
  const memoryPercentLabel = historyMemoryUsagePercent(stats.retainedMemoryBytes, stats.maxMemoryBytes).toString() + '%';
  const timelineLines = timelineEntries.length > 0 ? timelineEntries.map((entry) => {
    const phase = historyEntryPhase(entry.index, activeIndex);
    const icon = historyIconForCommand(entry.command);
    return historyStateLabel(entry.index) + '. [' + historySummaryPhaseLabel(phase) + '] ' + entry.label + ' (' + icon + ')';
  }) : ['No timeline rows match the active filters.'];

  return {
    commandCount: stats.totalCommandCount,
    currentLabel,
    redoCount: stats.redoCount,
    successMessage: historySummarySuccessMessage(stats.totalCommandCount, options.scope?.entries.length),
    text: [
      'History summary',
      ...(documentName ? ['Document: ' + documentName] : []),
      'Undo states: ' + stats.undoCount.toString(),
      'Redo states: ' + stats.redoCount.toString(),
      'Total commands: ' + stats.totalCommandCount.toString(),
      'Retained memory: ' + formatBytes(stats.retainedMemoryBytes) + ' / ' + formatBytes(stats.maxMemoryBytes) + ' limit (' + memoryPercentLabel + ')',
      'Max depth: ' + stats.maxDepth.toString() + ' states',
      ...(scopeLabel ? ['Timeline scope: ' + scopeLabel] : []),
      'Current state: ' + historyStateLabel(activeIndex) + ' · ' + currentLabel,
      'Next undo: ' + (nextUndoLabel(history) ?? 'None'),
      'Next redo: ' + (nextRedoLabel(history) ?? 'None'),
      '',
      'Timeline',
      ...timelineLines,
    ].join('\n'),
    undoCount: stats.undoCount,
  };
}

/** Includes the document-scoped visual-thumbnail cache when supplied. */
export function historyMemoryUsageMeta(history: HistoryState, thumbnailMemoryBytes = 0): HistoryMemoryUsageMeta {
  const stats = historyTimelineStats(history);
  const visualBytes = Number.isFinite(thumbnailMemoryBytes) ? Math.max(0, Math.floor(thumbnailMemoryBytes)) : 0;
  const retainedBytes = stats.retainedMemoryBytes + visualBytes;
  const percent = historyMemoryUsagePercent(retainedBytes, stats.maxMemoryBytes);
  const retainedLabel = formatBytes(retainedBytes);
  const limitLabel = formatBytes(stats.maxMemoryBytes);
  const percentLabel = percent.toString() + '%';
  const releaseWarning = percent >= HISTORY_MEMORY_WARNING_PERCENT ? HISTORY_MEMORY_RELEASE_WARNING : null;

  return {
    // `ariaLabel` stays byte-identical — it is asserted whole.
    ariaLabel: 'History memory usage: ' + retainedLabel + ' of ' + limitLabel + ' (' + percentLabel + ')',
    limitLabel,
    percent,
    percentLabel,
    retainedLabel,
    releaseWarning,
    tooltip: 'History memory uses ' + retainedLabel + ' of ' + limitLabel + ' (' + percentLabel + ').'
      + (releaseWarning ? ' ' + releaseWarning : ''),
  };
}

function historySummaryPhaseLabel(phase: HistoryEntryPhase): string {
  if (phase === 'current') {
    return 'current';
  }

  if (phase === 'future') {
    return 'redo target';
  }

  return 'undo target';
}

function historySummarySuccessMessage(commandCount: number, scopedRowCount?: number): string {
  if (typeof scopedRowCount === 'number') {
    return 'Copied filtered history summary (' + scopedRowCount.toString() + ' ' + (scopedRowCount === 1 ? 'row' : 'rows') + ').';
  }

  if (commandCount === 0) {
    return 'Copied history summary.';
  }

  return 'Copied history summary (' + commandCount.toString() + ' ' + (commandCount === 1 ? 'state' : 'states') + ').';
}

function historyMemoryUsagePercent(retainedMemoryBytes: number, maxMemoryBytes: number): number {
  if (!Number.isFinite(retainedMemoryBytes) || !Number.isFinite(maxMemoryBytes) || maxMemoryBytes <= 0) {
    return 0;
  }

  return Math.min(100, Math.max(0, Math.round((retainedMemoryBytes / maxMemoryBytes) * 100)));
}
