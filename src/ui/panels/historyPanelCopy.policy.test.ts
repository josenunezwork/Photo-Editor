import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import * as historyPanelCopy from './historyPanelCopy';
import {
  HISTORY_SNAPSHOT_BOUNDARY,
  HISTORY_SNAPSHOT_CREATE_LABEL,
  HISTORY_SNAPSHOT_EMPTY_BODY,
  HISTORY_SNAPSHOT_EXPLAINER,
  HISTORY_SNAPSHOT_RUNTIME_ONLY_NOTICE,
  historySnapshotLimitLabel,
  historyStaleSnapshotNotice,
} from './historyPanelCopy';

const PANEL_SOURCE = readFileSync(
  join(import.meta.dirname ?? __dirname, 'HistoryPanel.tsx'),
  'utf8',
);

/** Every sentence this module can produce, constants and template functions alike. */
function everyExportedSentence(): string[] {
  const sentences: string[] = [];

  for (const value of Object.values(historyPanelCopy)) {
    if (typeof value === 'string') {
      sentences.push(value);
      continue;
    }

    if (typeof value === 'function') {
      // Both template functions take one number; 1 and 2 also cover the singular/plural branch.
      sentences.push((value as (n: number) => string)(1), (value as (n: number) => string)(2));
    }
  }

  return sentences;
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
    // The limit LABEL carries its count in parentheses; the unrelated limit TOAST at the create
    // handler is a different sentence and deliberately stays at the render site.
    expect(PANEL_SOURCE).not.toContain(historySnapshotLimitLabel(0).replace('0)', ''));
    expect(PANEL_SOURCE).not.toContain('is no longer retained');
  });

  it('keeps the plural branch and the terminal punctuation the voice asks for', () => {
    expect(historyStaleSnapshotNotice(1)).toContain('1 history bookmark ');
    expect(historyStaleSnapshotNotice(2)).toContain('2 history bookmarks ');

    // A standalone status sentence ends with a period; a control's name does not.
    for (const sentence of [HISTORY_SNAPSHOT_EXPLAINER, HISTORY_SNAPSHOT_BOUNDARY, historyStaleSnapshotNotice(1)]) {
      expect(sentence.endsWith('.'), sentence).toBe(true);
    }

    for (const label of [HISTORY_SNAPSHOT_CREATE_LABEL, historySnapshotLimitLabel(12)]) {
      expect(label.endsWith('.'), label).toBe(false);
    }
  });
});
