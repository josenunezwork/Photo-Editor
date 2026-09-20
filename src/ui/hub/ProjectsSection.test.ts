import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { projectDeletionFocusTarget, reconcileProjectColorFilter } from './ProjectsSection';
import { libraryLoadErrorCanRetry, PROJECTS_SECTION_COPY } from './projectsSectionCopy';

describe('reconcileProjectColorFilter', () => {
  it('retains selections that still exist and removes only stale color metadata', () => {
    const selected = new Set(['red', 'blue'] as const);
    expect([...reconcileProjectColorFilter(selected, ['blue', 'green'])]).toEqual(['blue']);
  });

  it('clears the filter when its final tag disappears so the grid cannot become unrecoverable', () => {
    expect([...reconcileProjectColorFilter(new Set(['red']), [])]).toEqual([]);
  });
});

describe('projectDeletionFocusTarget', () => {
  it('chooses the next survivor, then the previous one, and falls back to the empty-state action', () => {
    expect(projectDeletionFocusTarget(['a', 'b', 'c'], 'b')).toBe('c');
    expect(projectDeletionFocusTarget(['a', 'b'], 'b')).toBe('a');
    expect(projectDeletionFocusTarget(['a'], 'a')).toBeNull();
  });
});

describe('the Library load-failure pane', () => {
  it('says which storage failure it hit', () => {
    expect(PROJECTS_SECTION_COPY.loadErrorBody('unavailable')).toBe(
      'Library storage is unavailable. Enable browser storage and try again.',
    );
    expect(PROJECTS_SECTION_COPY.loadErrorBody('blocked')).toBe(
      'Another GIMPshop Web tab has the library database open. Close that tab, then try again.',
    );
    expect(PROJECTS_SECTION_COPY.loadErrorBody('unknown')).toBe(
      'Check your browser storage, then try again.',
    );
  });

  it('reuses the sentence this product already ships for unavailable storage', () => {
    const snapshotModel = readFileSync(
      new URL('../projects/projectSnapshotModel.ts', import.meta.url),
      'utf8',
    );
    expect(snapshotModel).toContain(PROJECTS_SECTION_COPY.loadErrorBody('unavailable'));
  });

  it('names the action for a blocked upgrade rather than repeating generic advice', () => {
    const blocked = PROJECTS_SECTION_COPY.loadErrorBody('blocked');
    expect(blocked).toContain('GIMPshop Web');
    expect(blocked).not.toBe(PROJECTS_SECTION_COPY.loadErrorBody('unknown'));
  });

  it('withholds Try Again only where retrying cannot work', () => {
    expect(libraryLoadErrorCanRetry('unavailable')).toBe(false);
    expect(libraryLoadErrorCanRetry('blocked')).toBe(true);
    expect(libraryLoadErrorCanRetry('unknown')).toBe(true);
  });

  it('keeps the title and the retry label unchanged', () => {
    expect(PROJECTS_SECTION_COPY.loadErrorTitle).toBe('Projects could not be loaded');
    expect(PROJECTS_SECTION_COPY.loadErrorRetry).toBe('Try Again');
  });

  it('gives the retry-less pane its own tab stop and a named role that can hold one', () => {
    const source = readFileSync(new URL('./ProjectsSection.tsx', import.meta.url), 'utf8');
    // Dropping the button leaves the card with no focusable child; a roleless
    // div cannot carry an accessible name, so the card is a named group.
    expect(source).toContain('tabIndex={canRetryLoad ? undefined : 0}');
    expect(source).toContain('role="group"');
    expect(source).toContain('aria-labelledby={LOAD_ERROR_TITLE_ID}');
    expect(source).toContain('{canRetryLoad ? (');
    // The pane must not rebuild any of the sentences the copy module owns.
    expect(source).not.toContain('Check your browser storage');
    expect(source).not.toContain('Projects could not be loaded');
  });
});

describe('the Projects toolbar count', () => {
  it('returns the shipped wording verbatim when nothing narrows the grid', () => {
    expect(PROJECTS_SECTION_COPY.projectCountLabel(1, 1, 0)).toBe('1 project');
    expect(PROJECTS_SECTION_COPY.projectCountLabel(12, 12, 0)).toBe('12 projects');
    expect(PROJECTS_SECTION_COPY.projectCountLabel(0, 0, 0)).toBe('0 projects');
  });

  it('counts the set the grid shows once a filter narrows it', () => {
    expect(PROJECTS_SECTION_COPY.projectCountLabel(2, 12, 0)).toBe('2 of 12 projects');
    expect(PROJECTS_SECTION_COPY.projectCountLabel(0, 12, 0)).toBe('0 of 12 projects');
  });

  it('names cloud-only cards the toolbar would otherwise deny', () => {
    expect(PROJECTS_SECTION_COPY.projectCountLabel(0, 0, 5)).toBe('0 projects · 5 in cloud');
    expect(PROJECTS_SECTION_COPY.projectCountLabel(2, 12, 3)).toBe('2 of 12 projects · 3 in cloud');
  });
});
