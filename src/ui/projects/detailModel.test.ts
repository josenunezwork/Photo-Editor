import { describe, expect, it } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import {
  buildMetadataRows,
  documentSourceBadge,
  flagBadge,
  formatTimesOpened,
  notesCharsRemaining,
  NOTES_COUNTER_WINDOW,
  ratingLabel,
  relativeAbsoluteTime,
  shouldShowNotesCounter,
} from './detailModel';

const CAP = 10_000;

function makeRef(
  overrides: Partial<LibraryDocumentRef> & { rating?: number; flag?: 'pick' | 'reject' } = {},
): LibraryDocumentRef {
  return {
    id: 'ref-1',
    title: 'Doc',
    width: 100,
    height: 100,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
    addedAt: 0,
    ...overrides,
  } as LibraryDocumentRef;
}

function makeProject(overrides: Partial<LibraryProject> = {}): LibraryProject {
  return {
    id: 'p1',
    name: 'Project',
    createdAt: 1_000,
    updatedAt: 2_000,
    documents: [],
    ...overrides,
  };
}

describe('shouldShowNotesCounter', () => {
  it('hides the counter well below the cap', () => {
    expect(shouldShowNotesCounter(0)).toBe(false);
    expect(shouldShowNotesCounter(CAP - NOTES_COUNTER_WINDOW - 1)).toBe(false);
  });

  it('shows the counter once within the window of the cap', () => {
    expect(shouldShowNotesCounter(CAP - NOTES_COUNTER_WINDOW)).toBe(true);
    expect(shouldShowNotesCounter(CAP)).toBe(true);
    expect(shouldShowNotesCounter(CAP + 50)).toBe(true);
  });

  it('rejects non-finite / negative lengths', () => {
    expect(shouldShowNotesCounter(Number.NaN)).toBe(false);
    expect(shouldShowNotesCounter(-5)).toBe(false);
  });
});

describe('notesCharsRemaining', () => {
  it('reports the gap to the cap and clamps at zero', () => {
    expect(notesCharsRemaining(0)).toBe(CAP);
    expect(notesCharsRemaining(CAP - 3)).toBe(3);
    expect(notesCharsRemaining(CAP + 500)).toBe(0);
    expect(notesCharsRemaining(Number.NaN)).toBe(CAP);
  });
});

describe('documentSourceBadge', () => {
  it('maps each source kind to its badge label', () => {
    expect(documentSourceBadge(makeRef({ source: { kind: 'handle', handle: {} as FileSystemFileHandle } }))).toBe('File');
    expect(documentSourceBadge(makeRef({ source: { kind: 'snapshot', tileDocumentId: 't' } }))).toBe('Snapshot');
    expect(documentSourceBadge(makeRef({ source: { kind: 'placeholder', reason: 'remote-pending' } }))).toBe(
      'On another device',
    );
    expect(documentSourceBadge(makeRef({ source: { kind: 'placeholder', reason: 'remote-handle' } }))).toBe(
      'On another device',
    );
  });
});

describe('ratingLabel', () => {
  it('labels unrated / singular / plural star ratings', () => {
    expect(ratingLabel(makeRef())).toBe('Unrated');
    expect(ratingLabel(makeRef({ rating: 0 }))).toBe('Unrated');
    expect(ratingLabel(makeRef({ rating: 1 }))).toBe('1 star');
    expect(ratingLabel(makeRef({ rating: 4 }))).toBe('4 stars');
    expect(ratingLabel(makeRef({ rating: Number.NaN }))).toBe('Unrated');
  });
});

describe('flagBadge', () => {
  it('maps pick / reject and returns null when unflagged', () => {
    expect(flagBadge(makeRef({ flag: 'pick' }))).toBe('Pick');
    expect(flagBadge(makeRef({ flag: 'reject' }))).toBe('Reject');
    expect(flagBadge(makeRef())).toBeNull();
  });
});

describe('relativeAbsoluteTime', () => {
  it('returns em dash and empty absolute for missing timestamps', () => {
    expect(relativeAbsoluteTime(undefined)).toEqual({ relative: '—', absolute: '' });
    expect(relativeAbsoluteTime(null)).toEqual({ relative: '—', absolute: '' });
    expect(relativeAbsoluteTime(Number.NaN)).toEqual({ relative: '—', absolute: '' });
  });

  it('renders a relative label and a non-empty absolute for finite timestamps', () => {
    const now = 10 * 60_000;
    const result = relativeAbsoluteTime(now - 5 * 60_000, now);
    expect(result.relative).toBe('5 minutes ago');
    expect(result.absolute.length).toBeGreaterThan(0);
  });
});

describe('formatTimesOpened', () => {
  it('formats zero / singular / plural', () => {
    expect(formatTimesOpened(undefined)).toBe('Never');
    expect(formatTimesOpened(0)).toBe('Never');
    expect(formatTimesOpened(1)).toBe('1 time');
    expect(formatTimesOpened(4)).toBe('4 times');
    expect(formatTimesOpened(-2)).toBe('Never');
  });
});

describe('buildMetadataRows', () => {
  it('builds the four ordered rows with em dash for a never-opened project', () => {
    const now = 5_000;
    const rows = buildMetadataRows(makeProject({ createdAt: 1_000, updatedAt: 2_000 }), now);
    expect(rows.map((row) => row.key)).toEqual(['created', 'updated', 'lastOpened', 'timesOpened']);
    const lastOpened = rows.find((row) => row.key === 'lastOpened');
    expect(lastOpened?.value).toBe('—');
    expect(lastOpened?.tooltip).toBe('');
    const timesOpened = rows.find((row) => row.key === 'timesOpened');
    expect(timesOpened?.value).toBe('Never');
  });

  it('renders opened counters when present', () => {
    const now = 100 * 60_000;
    const rows = buildMetadataRows(
      makeProject({ lastOpenedAt: now - 60_000, openCount: 3 }),
      now,
    );
    const lastOpened = rows.find((row) => row.key === 'lastOpened');
    expect(lastOpened?.value).toBe('1 minute ago');
    expect(lastOpened?.tooltip.length).toBeGreaterThan(0);
    expect(rows.find((row) => row.key === 'timesOpened')?.value).toBe('3 times');
  });
});
