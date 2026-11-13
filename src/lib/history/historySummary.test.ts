import { describe, expect, it } from 'vitest';

import {
  createHistoryState,
  pushCommand,
  undoCommand,
  historyTimelineEntries,
  type Command,
  type HistoryIcon,
} from '@/state/history';

import { HISTORY_MEMORY_RELEASE_WARNING, historyMemoryUsageMeta, historySummaryCopyMeta, historySummaryPayload } from './historySummary';
import { HISTORY_BASELINE_LABEL } from './historyBaselineCopy';

function cmd(label: string, icon?: HistoryIcon, memoryBytes = 0): Command {
  return {
    do: () => undefined,
    icon,
    label,
    memoryBytes,
    undo: () => undefined,
  };
}

describe('historySummaryCopyMeta', () => {
  it('keeps copy unavailable reasons keyboard-readable before a document exists', () => {
    expect(historySummaryCopyMeta(false)).toEqual({
      ariaLabel: 'Open or create a document to copy history summary',
      label: 'Copy',
      tooltip: 'Open or create a document to copy history summary',
    });
  });

  it('describes the handoff copy action for open documents', () => {
    expect(historySummaryCopyMeta(true)).toEqual({
      ariaLabel: 'Copy history summary',
      label: 'Copy',
      tooltip: 'Copy history summary for handoff notes',
    });
  });

  it('describes filtered handoff copy when the panel timeline is narrowed', () => {
    expect(historySummaryCopyMeta(true, true)).toEqual({
      ariaLabel: 'Copy filtered history summary',
      label: 'Copy',
      tooltip: 'Copy filtered history summary for handoff notes',
    });
  });
});

describe('historySummaryPayload', () => {
  it('summarizes an untouched open document as a copyable baseline', () => {
    const payload = historySummaryPayload(createHistoryState(12, 4096));

    expect(payload).toMatchObject({
      commandCount: 0,
      currentLabel: HISTORY_BASELINE_LABEL,
      redoCount: 0,
      successMessage: 'Copied history summary.',
      undoCount: 0,
    });
    expect(payload.text).toBe([
      'History summary',
      'Undo states: 0',
      'Redo states: 0',
      'Total commands: 0',
      'Retained memory: 0 B / 4.0 KB limit (0%)',
      'Max depth: 12 states',
      'Current state: State 1 · ' + HISTORY_BASELINE_LABEL,
      'Next undo: None',
      'Next redo: None',
      '',
      'Timeline',
      'State 1. [current] ' + HISTORY_BASELINE_LABEL + ' (file)',
    ].join('\n'));
  });

  it('exports undo, redo, current state, memory, and semantic timeline kinds', () => {
    let history = createHistoryState(12, 4096);
    history = pushCommand(history, cmd('Add layer', 'layer', 1024));
    history = pushCommand(history, cmd('Paint stroke', 'brush', 512));
    history = pushCommand(history, cmd('Resize canvas', 'transform', 2048));
    history = undoCommand(history).history;

    const payload = historySummaryPayload(history);

    expect(payload).toMatchObject({
      commandCount: 3,
      currentLabel: 'Paint stroke',
      redoCount: 1,
      successMessage: 'Copied history summary (3 states).',
      undoCount: 2,
    });
    expect(payload.text).toBe([
      'History summary',
      'Undo states: 2',
      'Redo states: 1',
      'Total commands: 3',
      'Retained memory: 3.5 KB / 4.0 KB limit (88%)',
      'Max depth: 12 states',
      'Current state: State 3 · Paint stroke',
      'Next undo: Paint stroke',
      'Next redo: Resize canvas',
      '',
      'Timeline',
      'State 1. [undo target] ' + HISTORY_BASELINE_LABEL + ' (file)',
      'State 2. [undo target] Add layer (layer)',
      'State 3. [current] Paint stroke (brush)',
      'State 4. [redo target] Resize canvas (transform)',
    ].join('\n'));
  });

  it('uses a singular success label for one command', () => {
    const history = pushCommand(createHistoryState(), cmd('Bucket fill', 'fill'));

    expect(historySummaryPayload(history).successMessage).toBe('Copied history summary (1 state).');
  });

  it('can include the source document name for pasted handoff notes', () => {
    const payload = historySummaryPayload(createHistoryState(12, 4096), { documentName: 'Campaign poster.gimpshop' });

    expect(payload.text).toContain([
      'History summary',
      'Document: Campaign poster.gimpshop',
      'Undo states: 0',
    ].join('\n'));
  });

  it('can export only the currently visible filtered timeline rows', () => {
    let history = createHistoryState(12, 4096);
    history = pushCommand(history, cmd('Add layer', 'layer', 1024));
    history = pushCommand(history, cmd('Paint stroke', 'brush', 512));
    history = pushCommand(history, cmd('Resize canvas', 'transform', 2048));
    history = undoCommand(history).history;
    const entries = historyTimelineEntries(history);

    const payload = historySummaryPayload(history, {
      documentName: 'Retouch pass.gimpshop',
      scope: {
        entries: entries.filter((entry) => entry.label.includes('Paint') || entry.label.includes('Resize')),
        label: 'Filtered timeline (2/4 rows)',
      },
    });

    expect(payload.successMessage).toBe('Copied filtered history summary (2 rows).');
    expect(payload.text).toBe([
      'History summary',
      'Document: Retouch pass.gimpshop',
      'Undo states: 2',
      'Redo states: 1',
      'Total commands: 3',
      'Retained memory: 3.5 KB / 4.0 KB limit (88%)',
      'Max depth: 12 states',
      'Timeline scope: Filtered timeline (2/4 rows)',
      'Current state: State 3 · Paint stroke',
      'Next undo: Paint stroke',
      'Next redo: Resize canvas',
      '',
      'Timeline',
      'State 3. [current] Paint stroke (brush)',
      'State 4. [redo target] Resize canvas (transform)',
    ].join('\n'));
  });

  it('keeps empty filtered summaries explicit instead of exporting a blank timeline', () => {
    const payload = historySummaryPayload(createHistoryState(12, 4096), {
      scope: {
        entries: [],
        label: 'Filtered timeline (0/1 rows)',
      },
    });

    expect(payload.successMessage).toBe('Copied filtered history summary (0 rows).');
    expect(payload.text).toContain('Timeline scope: Filtered timeline (0/1 rows)');
    expect(payload.text).toContain('No timeline rows match the active filters.');
  });
});

describe('historyMemoryUsageMeta', () => {
  it('summarizes empty retained history memory', () => {
    expect(historyMemoryUsageMeta(createHistoryState(12, 4096))).toEqual({
      ariaLabel: 'History memory usage: 0 B of 4.0 KB (0%)',
      limitLabel: '4.0 KB',
      percent: 0,
      percentLabel: '0%',
      retainedLabel: '0 B',
      releaseWarning: null,
      tooltip: 'History memory uses 0 B of 4.0 KB (0%).',
    });
  });

  it('reports percentage headroom for retained undo and redo snapshots', () => {
    let history = createHistoryState(12, 4096);
    history = pushCommand(history, cmd('Paint stroke', 'brush', 1024));
    history = pushCommand(history, cmd('Erase edge', 'brush', 512));
    history = undoCommand(history).history;

    expect(historyMemoryUsageMeta(history)).toEqual({
      ariaLabel: 'History memory usage: 1.5 KB of 4.0 KB (38%)',
      limitLabel: '4.0 KB',
      percent: 38,
      percentLabel: '38%',
      retainedLabel: '1.5 KB',
      releaseWarning: null,
      tooltip: 'History memory uses 1.5 KB of 4.0 KB (38%).',
    });
  });

  it('includes bounded visual-history thumbnail bytes in the truthful memory meter', () => {
    const history = createHistoryState(12, 4096);

    expect(historyMemoryUsageMeta(history, 1024)).toMatchObject({
      ariaLabel: 'History memory usage: 1.0 KB of 4.0 KB (25%)',
      percent: 25,
      retainedLabel: '1.0 KB',
    });
  });

  it('says older states are released only once the meter is nearly full', () => {
    let roomy = createHistoryState(12, 4096);
    roomy = pushCommand(roomy, cmd('Paint stroke', 'brush', 1024));
    roomy = pushCommand(roomy, cmd('Erase edge', 'brush', 512));
    roomy = undoCommand(roomy).history;

    // Under the threshold the meter stays a plain figure: eviction is not yet news.
    expect(historyMemoryUsageMeta(roomy).tooltip).toBe('History memory uses 1.5 KB of 4.0 KB (38%).');
    expect(historyMemoryUsageMeta(roomy).tooltip).not.toContain('Older states');
    expect(historyMemoryUsageMeta(roomy).releaseWarning).toBeNull();

    const nearlyFull = createHistoryState(12, 4096);
    nearlyFull.undoStack = [cmd('Rotate canvas', 'transform', 4000)];

    const meta = historyMemoryUsageMeta(nearlyFull);
    expect(meta.percent).toBeGreaterThanOrEqual(90);
    expect(meta.tooltip.endsWith(' Older states are released as this fills.')).toBe(true);
    expect(meta.releaseWarning).toBe(HISTORY_MEMORY_RELEASE_WARNING);
  });

  it('clamps invalid or over-limit usage to safe percentages', () => {
    const zeroLimit = createHistoryState(12, 0);
    const overLimit = createHistoryState(12, 4096);
    overLimit.undoStack = [cmd('Large stroke', 'brush', 8192)];

    expect(historyMemoryUsageMeta(zeroLimit).percent).toBe(0);
    expect(historyMemoryUsageMeta(overLimit).percent).toBe(100);
    expect(historyMemoryUsageMeta(overLimit).percentLabel).toBe('100%');
  });
});
