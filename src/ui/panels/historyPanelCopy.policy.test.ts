import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { historyStateLabel } from '@/lib/history/historySummary';

import * as historyBookmarkReturnReviewCopy from './historyBookmarkReturnReviewCopy';
import {
  HISTORY_BOOKMARK_RETURN_REVIEW_COPY,
  historyBookmarkReturnReviewLabel,
} from './historyBookmarkReturnReviewCopy';
import * as historyPanelCopy from './historyPanelCopy';
import {
  HISTORY_BOOKMARKS_HEADING,
  HISTORY_BOOKMARK_CREATE_SUBMIT,
  HISTORY_BOOKMARK_CREATE_TITLE,
  HISTORY_BOOKMARK_LIMIT_TOAST,
  HISTORY_BOOKMARK_RENAME_SUBMIT,
  HISTORY_BOOKMARK_RENAME_TITLE,
  HISTORY_CLEAR_LABEL,
  HISTORY_COPY_SUMMARY_LABEL,
  HISTORY_FIND_LABEL,
  HISTORY_RECORD_NO_DOCUMENT_HINT,
  HISTORY_SNAPSHOT_BOUNDARY,
  HISTORY_SNAPSHOT_CREATE_LABEL,
  HISTORY_SNAPSHOT_EMPTY_BODY,
  HISTORY_SNAPSHOT_EXPLAINER,
  HISTORY_SNAPSHOT_REFRESH_LABEL,
  HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE,
  HISTORY_SNAPSHOT_SHOW_STATE_LABEL,
  HISTORY_SNAPSHOT_STATE_HEADING,
  HISTORY_SNAPSHOT_STATE_LABEL,
  HISTORY_TIMELINE_RETURN_SHOW,
  HISTORY_TIMELINE_RETURN_SHOW_FILTERED,
  historyBookmarkStateLabel,
  historySnapshotLimitLabel,
  historyStaleSnapshotNotice,
} from './historyPanelCopy';

const PANEL_SOURCE = readFileSync(
  join(import.meta.dirname ?? __dirname, 'HistoryPanel.tsx'),
  'utf8',
);

const DELEGATED_STEP_INDEX = 3;
const DELEGATED_STATE_PREFIX = historyStateLabel(DELEGATED_STEP_INDEX);

/** Typed sample calls for every template function in `historyPanelCopy.ts`, split by whether they compose `historyStateLabel`. */
const TEMPLATE_SAMPLES: Readonly<Record<string, { readonly delegatesStateLabel?: boolean; readonly sample: () => string[] }>> = {
  historyBookmarkDeleteLabel: { sample: () => [historyPanelCopy.historyBookmarkDeleteLabel('Sky tone')] },
  historyBookmarkJumpLabel: {
    sample: () => [
      historyPanelCopy.historyBookmarkJumpLabel(true, 'Sky tone', 'Levels'),
      historyPanelCopy.historyBookmarkJumpLabel(false, 'Sky tone', 'Levels'),
    ],
  },
  historyBookmarkJumpTooltip: { sample: () => [historyPanelCopy.historyBookmarkJumpTooltip('Levels')] },
  historyBookmarkRenameLabel: { sample: () => [historyPanelCopy.historyBookmarkRenameLabel('Sky tone')] },
  historyBookmarkStateLabel: {
    delegatesStateLabel: true,
    sample: () => [historyPanelCopy.historyBookmarkStateLabel(DELEGATED_STEP_INDEX, 'Levels')],
  },
  historyCurrentStateReadout: {
    delegatesStateLabel: true,
    sample: () => [historyPanelCopy.historyCurrentStateReadout(DELEGATED_STEP_INDEX, 'Levels')],
  },
  historyDraftActionMeta: {
    sample: () => (['undo', 'redo'] as const).flatMap((action) => [true, false].flatMap((open) => {
      const meta = historyPanelCopy.historyDraftActionMeta(action, { stepLabel: 'Pen anchor', canUndo: open, canRedo: open });
      return [meta.ariaLabel, meta.label, meta.tooltip];
    })),
  },
  historyFilteredTimelineScope: { sample: () => [historyPanelCopy.historyFilteredTimelineScope(1, 5)] },
  historyFooterRedoTitle: { sample: () => [historyPanelCopy.historyFooterRedoTitle(1), historyPanelCopy.historyFooterRedoTitle(2)] },
  historyFooterUndoTitle: { sample: () => [historyPanelCopy.historyFooterUndoTitle(1), historyPanelCopy.historyFooterUndoTitle(2)] },
  historyKindFilterTooltip: {
    sample: () => [
      historyPanelCopy.historyKindFilterTooltip(false, 'Filter', 1),
      historyPanelCopy.historyKindFilterTooltip(true, 'Filter', 2),
    ],
  },
  historyRecordingStepCount: { sample: () => [historyPanelCopy.historyRecordingStepCount(1), historyPanelCopy.historyRecordingStepCount(2)] },
  historyRecordingStatusLabel: { sample: () => [historyPanelCopy.historyRecordingStatusLabel(1), historyPanelCopy.historyRecordingStatusLabel(2)] },
  historyRecordingMergedBadge: { sample: () => [historyPanelCopy.historyRecordingMergedBadge(3)] },
  historyRecordingMergedSuffix: { sample: () => [historyPanelCopy.historyRecordingMergedSuffix(3)] },
  historyRecordingElsewhereLabel: { sample: () => [historyPanelCopy.historyRecordingElsewhereLabel('Beach walk')] },
  historyShowRecordingTabLabel: { sample: () => [historyPanelCopy.historyShowRecordingTabLabel('Beach walk')] },
  historySnapshotCreatedToast: { sample: () => [historyPanelCopy.historySnapshotCreatedToast('Sky tone')] },
  historySnapshotDeletedToast: { sample: () => [historyPanelCopy.historySnapshotDeletedToast('Sky tone')] },
  historySnapshotJumpedToast: { sample: () => [historyPanelCopy.historySnapshotJumpedToast('Sky tone')] },
  historySnapshotLimitLabel: {
    sample: () => [historyPanelCopy.historySnapshotLimitLabel(20), historyPanelCopy.historySnapshotLimitLabel(24)],
  },
  historySnapshotMatchCount: {
    sample: () => [historyPanelCopy.historySnapshotMatchCount(1, 1), historyPanelCopy.historySnapshotMatchCount(2, 5)],
  },
  historySnapshotRenamedToast: { sample: () => [historyPanelCopy.historySnapshotRenamedToast('Sky tone')] },
  historySnapshotRetentionCount: {
    sample: () => [historyPanelCopy.historySnapshotRetentionCount(1, 24), historyPanelCopy.historySnapshotRetentionCount(2, 24)],
  },
  historySnapshotRevealLabel: { sample: () => [historyPanelCopy.historySnapshotRevealLabel('Sky tone')] },
  historySnapshotRevealTooltip: { sample: () => [historyPanelCopy.historySnapshotRevealTooltip('Sky tone')] },
  historySnapshotStateChoice: {
    delegatesStateLabel: true,
    sample: () => [
      historyPanelCopy.historySnapshotStateChoice(DELEGATED_STEP_INDEX, 'Levels', DELEGATED_STEP_INDEX),
      historyPanelCopy.historySnapshotStateChoice(DELEGATED_STEP_INDEX, 'Levels', DELEGATED_STEP_INDEX + 1),
      historyPanelCopy.historySnapshotStateChoice(DELEGATED_STEP_INDEX, 'Levels', DELEGATED_STEP_INDEX - 1),
    ],
  },
  historyStepLimitNote: { sample: () => [historyPanelCopy.historyStepLimitNote(1), historyPanelCopy.historyStepLimitNote(2000)] },
  historyStaleSnapshotNotice: {
    sample: () => [historyPanelCopy.historyStaleSnapshotNotice(1), historyPanelCopy.historyStaleSnapshotNotice(2)],
  },
  historyTimelineRequestedState: {
    delegatesStateLabel: true,
    sample: () => [historyPanelCopy.historyTimelineRequestedState(DELEGATED_STEP_INDEX, 'Levels')],
  },
  historyTimelineRowTooltip: {
    delegatesStateLabel: true,
    sample: () => [historyPanelCopy.historyTimelineRowTooltip(DELEGATED_STEP_INDEX, 'Levels', 'Undo')],
  },
};

/** Every authored sentence across both History copy modules, excluding delegated `historyStateLabel` prefixes. */
function everyAuthoredHistorySentence(): Array<{ readonly source: string; readonly text: string }> {
  const entries: Array<{ readonly source: string; readonly text: string }> = [];

  for (const [name, value] of Object.entries(historyPanelCopy)) {
    if (typeof value === 'string') {
      entries.push({ source: name, text: value });
      continue;
    }

    if (typeof value === 'function') {
      const entry = TEMPLATE_SAMPLES[name];
      if (!entry) {
        throw new Error(`Add a typed sample in TEMPLATE_SAMPLES for exported function ${name}`);
      }
      for (const output of entry.sample()) {
        const authored = entry.delegatesStateLabel ? output.replace(DELEGATED_STATE_PREFIX, '') : output;
        entries.push({ source: name, text: authored });
      }
    }
  }

  for (const [key, value] of Object.entries(HISTORY_BOOKMARK_RETURN_REVIEW_COPY)) {
    entries.push({ source: `HISTORY_BOOKMARK_RETURN_REVIEW_COPY.${key}`, text: value });
  }
  entries.push({
    source: 'historyBookmarkReturnReviewLabel',
    text: historyBookmarkReturnReviewCopy.historyBookmarkReturnReviewLabel('Sky tone'),
  });

  return entries;
}

/** Every sentence `historyPanelCopy.ts` can produce, constants and template functions alike. */
function everyExportedSentence(): string[] {
  return everyAuthoredHistorySentence().map(({ text }) => text);
}

/**
 * Single-quoted string literals in the panel, minus module specifiers.
 *
 * `'@/lib/history/historyBookmarks'` is an import path, not a sentence, and a path-shaped literal
 * is the one place the internal name legitimately reaches a quote.
 */
function panelStringLiterals(): string[] {
  return [...PANEL_SOURCE.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)]
    .map((match) => match[1])
    .filter((literal) => !literal.startsWith('@/') && !literal.startsWith('./') && !literal.includes('history-snapshot'));
}

describe('the History panel says "bookmark", never "snapshot"', () => {
  it('exports no sentence that calls a bookmark a snapshot', () => {
    expect(everyExportedSentence().length).toBeGreaterThan(0);

    for (const sentence of everyExportedSentence()) {
      expect(sentence, sentence).not.toMatch(/snapshot/i);
    }
  });

  it('leaves no user-facing "snapshot" literal behind at the render site', () => {
    // Identifiers are untouched by design, so a source-wide /snapshot/i would be red on
    // `MAX_HISTORY_BOOKMARKS` forever. Only quoted text is user-facing.
    for (const literal of panelStringLiterals()) {
      expect(literal, literal).not.toMatch(/snapshot/i);
    }
  });

  it('moved the six sentences rather than duplicating them', () => {
    // A copy module a render site does not import is decoration. Each sentence must be reachable
    // from the panel by name and absent from it as text.
    for (const [name, sentence] of [
      ['HISTORY_SNAPSHOT_BOUNDARY', HISTORY_SNAPSHOT_BOUNDARY],
      ['HISTORY_SNAPSHOT_CREATE_LABEL', HISTORY_SNAPSHOT_CREATE_LABEL],
      ['HISTORY_SNAPSHOT_EMPTY_BODY', HISTORY_SNAPSHOT_EMPTY_BODY],
      ['HISTORY_SNAPSHOT_EXPLAINER', HISTORY_SNAPSHOT_EXPLAINER],
      ['HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE', HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE],
    ] as const) {
      expect(PANEL_SOURCE, name).toContain(name);
      expect(PANEL_SOURCE, name).not.toContain(sentence);
    }

    expect(PANEL_SOURCE).toContain('historySnapshotLimitLabel(');
    expect(PANEL_SOURCE).toContain('historyStaleSnapshotNotice(');
    // The two template functions cannot be compared whole, so compare the part that is fixed text.
    // The limit LABEL carries its count in parentheses; the limit TOAST drops the count and lives in the copy module too.
    expect(PANEL_SOURCE).not.toContain('Bookmark limit reached');
    expect(PANEL_SOURCE).not.toContain('is no longer in History');
  });

  it('keeps the plural branch and the terminal punctuation the voice asks for', () => {
    expect(historyStaleSnapshotNotice(1)).toContain('1 history bookmark ');
    expect(historyStaleSnapshotNotice(2)).toContain('2 history bookmarks ');

    // A standalone status sentence (including the two-sentence limit guidance) ends with a period;
    // a single-phrase control name does not.
    for (const sentence of [
      HISTORY_SNAPSHOT_EXPLAINER,
      HISTORY_SNAPSHOT_BOUNDARY,
      HISTORY_BOOKMARK_LIMIT_TOAST,
      historySnapshotLimitLabel(12),
      historyStaleSnapshotNotice(1),
    ]) {
      expect(sentence.endsWith('.'), sentence).toBe(true);
    }

    for (const label of [HISTORY_SNAPSHOT_CREATE_LABEL]) {
      expect(label.endsWith('.'), label).toBe(false);
    }
  });
});

describe('the History panel speaks in steps and bookmarks, not engineering words', () => {
  it('exports no sentence that says retained, runtime or replay', () => {
    for (const sentence of everyExportedSentence()) {
      expect(sentence, sentence).not.toMatch(/\bretain|\bruntime\b|\breplay/i);
    }
  });

  it('exports no visible History string that calls a step a state', () => {
    const sentences = everyAuthoredHistorySentence();
    expect(sentences.length).toBeGreaterThan(0);

    for (const { source, text } of sentences) {
      expect(text, `${source}: ${text}`).not.toMatch(/\bstates?\b/i);
    }
  });

  it('uses sentence case for panel controls and dialogs, and names comparison clearly', () => {
    expect(HISTORY_BOOKMARKS_HEADING).toBe('Bookmarks');
    expect(HISTORY_FIND_LABEL).toBe('Find in history');
    expect(HISTORY_SNAPSHOT_SHOW_STATE_LABEL).toBe('Show step in timeline');
    expect(HISTORY_SNAPSHOT_STATE_LABEL).toBe('Step to name');
    expect(HISTORY_SNAPSHOT_STATE_HEADING).toBe('Step');
    expect(HISTORY_SNAPSHOT_REFRESH_LABEL).toBe('Refresh steps');
    expect(HISTORY_TIMELINE_RETURN_SHOW).toBe('Show current step');
    expect(HISTORY_TIMELINE_RETURN_SHOW_FILTERED).toBe('Clear filters and show current step');
    expect(HISTORY_BOOKMARK_CREATE_TITLE).toBe('Add bookmark');
    expect(HISTORY_BOOKMARK_RENAME_TITLE).toBe('Rename history bookmark');
    expect(HISTORY_BOOKMARK_CREATE_SUBMIT).toBe('Add bookmark');
    expect(HISTORY_BOOKMARK_RENAME_SUBMIT).toBe('Save name');
    expect(HISTORY_BOOKMARK_RETURN_REVIEW_COPY.title).toBe('Preview the return');
    expect(HISTORY_BOOKMARK_RETURN_REVIEW_COPY.launch).toBe('Preview the return');
    expect(HISTORY_BOOKMARK_RETURN_REVIEW_COPY.close).toBe('Close');
    expect(HISTORY_BOOKMARK_RETURN_REVIEW_COPY.failed).toBe('The preview could not load. Close it and choose Preview the return again.');
    expect(historyBookmarkReturnReviewLabel('Sky tone')).toBe('Preview the return to “Sky tone”');
    for (const value of Object.values(HISTORY_BOOKMARK_RETURN_REVIEW_COPY)) {
      expect(value, value).not.toMatch(/review return|return review/i);
    }
  });

  it('tells the person to delete a bookmark when the limit is reached', () => {
    expect(historySnapshotLimitLabel(20)).toBe('Bookmark limit reached (20). Delete one to add another.');
    expect(historySnapshotLimitLabel(20)).toContain('Delete');
    expect(HISTORY_BOOKMARK_LIMIT_TOAST).toBe('Bookmark limit reached. Delete one to add another.');
    expect(HISTORY_BOOKMARK_LIMIT_TOAST).toContain('Delete');
  });

  it('builds historyBookmarkStateLabel from historyStateLabel rather than hand-rolling the step number', async () => {
    expect(historyBookmarkStateLabel(3, 'Levels')).toBe(historyStateLabel(3) + ' · Levels');

    // If historyStateLabel ever changes its numbering or wording, bookmark rows must follow it.
    vi.resetModules();
    vi.doMock('@/lib/history/historySummary', () => ({
      historyStateLabel: (index: number) => `Step ${(index + 2).toString()}`,
    }));
    try {
      const fresh = await import('./historyPanelCopy');
      expect(fresh.historyBookmarkStateLabel(3, 'Levels')).toBe('Step 5 · Levels');
    } finally {
      vi.doUnmock('@/lib/history/historySummary');
      vi.resetModules();
    }
  });

  it('keeps the fact that a bookmark disappears when its step is trimmed', () => {
    expect(HISTORY_SNAPSHOT_BOUNDARY).toMatch(/trimmed/);
    expect(HISTORY_SNAPSHOT_BOUNDARY).toMatch(/bookmark is removed/);
    expect(HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE).toMatch(/lost when you close the app/);
  });

  it('holds no sentence inline at the render site', () => {
    // Every sentence the header, menu and rows used to spell out inline now comes from the copy module.
    for (const inline of [
      "'Record the next steps",
      '>Copy summary<',
      '>Clear history<',
      "'Recording in '",
      "'Show '",
      "'Enter a bookmark name.'",
      "'History bookmark limit reached.'",
      "'Created history bookmark",
      '"History timeline"',
      "'Create History Bookmark'",
    ]) {
      expect(PANEL_SOURCE, inline).not.toContain(inline);
    }
  });

  it('titles the menu items like the menu bar and marks the one that opens a dialog', () => {
    expect(HISTORY_COPY_SUMMARY_LABEL).toBe('Copy Summary');
    expect(HISTORY_CLEAR_LABEL).toBe('Clear History…');
    expect(PANEL_SOURCE).toContain('{HISTORY_COPY_SUMMARY_LABEL}');
    expect(PANEL_SOURCE).toContain('{HISTORY_CLEAR_LABEL}');
    expect(HISTORY_RECORD_NO_DOCUMENT_HINT).toBe('Open a photo to record steps');
  });
});
