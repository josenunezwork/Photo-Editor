import { describe, expect, it } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import {
  batchExportLabel,
  photoQueryBatchExportButtonLabel,
  buildMetadataRows,
  showLayerCountRow,
  captureLine,
  CULL_FILTER_OPTIONS,
  cullFilterEmptyMessage,
  cullTooltip,
  cycleDocumentFlag,
  documentSourceBadge,
  flagBadge,
  formatTimesOpened,
  nextRatingForStarClick,
  notesCharsRemaining,
  firstTextLine,
  notesDefaultOpen,
  projectBriefMoreCount,
  projectBriefPreview,
  NOTES_COUNTER_WINDOW,
  projectFooterSummary,
  ratingLabel,
  relativeAbsoluteTime,
  searchHitNeedsFilterReset,
  shouldShowNotesCounter,
  shouldShowSourceBadge,
  showProjectStorageMeter,
  projectStorageEvictionPlacement,
} from './detailModel';
import { PROJECT_FOOTER_COPY as FOOTER_COPY } from './projectDetailCopy';
import { CATALOGUE_BAND_COPY } from './catalogue-flow/catalogueBandCopy';
import { EMPTY_PROJECT_PHOTO_QUERY } from './projectPhotoQueryModel';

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

describe('closed row previews', () => {
  it('shows the first line of the notes that has words, or nothing', () => {
    expect(firstTextLine('\n  \r\n  Reshoot the blue one \nthen export')).toBe('Reshoot the blue one');
    expect(firstTextLine(' \n ')).toBeNull();
  });

  it('shows the goal, then the first instruction when there is no goal', () => {
    const none = { objective: '', keep: [], avoid: [], successChecks: [] };
    expect(projectBriefPreview({ ...none, objective: 'White background\nsoft shadow', keep: ['Labels'] })).toBe('White background');
    expect(projectBriefPreview({ ...none, avoid: ['Cropping the product'] })).toBe('Cropping the product');
    expect(projectBriefPreview(none)).toBeNull();
  });

  it('counts the instructions the closed row leaves out', () => {
    const none = { objective: '', keep: [], avoid: [], successChecks: [] };
    expect(projectBriefMoreCount(none)).toBe(0);
    expect(projectBriefMoreCount({ ...none, objective: 'White background' })).toBe(0);
    expect(projectBriefMoreCount({ ...none, objective: 'White background', keep: ['Labels', 'Shadow'], avoid: ['Cropping'] })).toBe(3);
  });
});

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
    expect(documentSourceBadge(makeRef({ source: { kind: 'folder', grantId: 'g1', path: 'shoots/a.jpg' } }))).toBe('File');
    expect(documentSourceBadge(makeRef({ source: { kind: 'snapshot', tileDocumentId: 't' } }))).toBe('Snapshot');
    expect(documentSourceBadge(makeRef({ source: { kind: 'placeholder', reason: 'remote-pending' } }))).toBe(
      'On another device',
    );
    expect(documentSourceBadge(makeRef({ source: { kind: 'placeholder', reason: 'remote-handle' } }))).toBe(
      'On another device',
    );
  });
});

describe('shouldShowSourceBadge', () => {
  it('shows a badge only for linked file (handle or folder) and placeholder sources', () => {
    expect(shouldShowSourceBadge(makeRef({ source: { kind: 'handle', handle: {} as FileSystemFileHandle } }))).toBe(true);
    expect(shouldShowSourceBadge(makeRef({ source: { kind: 'folder', grantId: 'g1', path: 'shoots/a.jpg' } }))).toBe(true);
    expect(shouldShowSourceBadge(makeRef({ source: { kind: 'placeholder', reason: 'remote-pending' } }))).toBe(true);
    expect(shouldShowSourceBadge(makeRef({ source: { kind: 'placeholder', reason: 'remote-handle' } }))).toBe(true);
  });

  it('hides the badge on snapshot tiles', () => {
    expect(shouldShowSourceBadge(makeRef({ source: { kind: 'snapshot', tileDocumentId: 't' } }))).toBe(false);
  });
});

describe('notesDefaultOpen', () => {
  it('defaults open only when notes carry content', () => {
    expect(notesDefaultOpen('A note')).toBe(true);
    expect(notesDefaultOpen('  padded  ')).toBe(true);
  });

  it('stays collapsed for empty, whitespace, or missing notes', () => {
    expect(notesDefaultOpen('')).toBe(false);
    expect(notesDefaultOpen('   \n\t ')).toBe(false);
    expect(notesDefaultOpen(null)).toBe(false);
    expect(notesDefaultOpen(undefined)).toBe(false);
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

describe('nextRatingForStarClick', () => {
  it('sets the clicked star and clears when the same star is clicked', () => {
    expect(nextRatingForStarClick(null, 3)).toBe(3);
    expect(nextRatingForStarClick(2, 4)).toBe(4);
    expect(nextRatingForStarClick(3, 3)).toBeNull();
  });
});

describe('cycleDocumentFlag', () => {
  it('cycles none -> pick -> reject -> none', () => {
    expect(cycleDocumentFlag(null)).toBe('pick');
    expect(cycleDocumentFlag('pick')).toBe('reject');
    expect(cycleDocumentFlag('reject')).toBeNull();
  });
});

describe('CULL_FILTER_OPTIONS', () => {
  it('lists All / Picks / Rejects then five star chips in order', () => {
    expect(CULL_FILTER_OPTIONS.map((option) => option.value)).toEqual([
      'all',
      'picks',
      'rejects',
      1,
      2,
      3,
      4,
      5,
    ]);
    expect(CULL_FILTER_OPTIONS.map((option) => option.key)).toHaveLength(new Set(CULL_FILTER_OPTIONS.map((o) => o.key)).size);
  });
});

describe('cullFilterEmptyMessage', () => {
  it('reads the flag / star empty grammar', () => {
    expect(cullFilterEmptyMessage('picks')).toBe('No picks yet.');
    expect(cullFilterEmptyMessage('rejects')).toBe('No rejects yet.');
    expect(cullFilterEmptyMessage(3)).toBe('No documents rated ★3 or higher.');
  });
});

describe('searchHitNeedsFilterReset', () => {
  const pick = makeRef({ id: 'pick', flag: 'pick' });
  const reject = makeRef({ id: 'reject', flag: 'reject' });
  const rated = makeRef({ id: 'rated', rating: 4 });
  const documents = [pick, reject, rated];

  it('is true when the hit belongs to the project but the filter hides it', () => {
    expect(searchHitNeedsFilterReset(documents, 'picks', 'reject')).toBe(true);
    expect(searchHitNeedsFilterReset(documents, 'rejects', 'pick')).toBe(true);
    expect(searchHitNeedsFilterReset(documents, 5, 'rated')).toBe(true);
  });

  it('is false when the hit is already visible', () => {
    expect(searchHitNeedsFilterReset(documents, 'picks', 'pick')).toBe(false);
    expect(searchHitNeedsFilterReset(documents, 'rejects', 'reject')).toBe(false);
    expect(searchHitNeedsFilterReset(documents, 4, 'rated')).toBe(false);
  });

  it('leaves an unfiltered grid alone', () => {
    expect(searchHitNeedsFilterReset(documents, 'all', 'reject')).toBe(false);
  });

  it('is false for an id this project does not hold, and for no hit at all', () => {
    expect(searchHitNeedsFilterReset(documents, 'picks', 'somewhere-else')).toBe(false);
    expect(searchHitNeedsFilterReset(documents, 'picks', null)).toBe(false);
    expect(searchHitNeedsFilterReset([], 'picks', 'pick')).toBe(false);
  });
});

describe('cullTooltip', () => {
  it('keeps the whole-project sentence while nothing is filtered out', () => {
    expect(cullTooltip('all', 12)).toBe('Go through the photos one by one: pick, reject or rate');
    expect(cullTooltip('all', 1)).toBe('Go through the photos one by one: pick, reject or rate');
  });

  it('counts what the narrowed grid will actually walk', () => {
    expect(cullTooltip('rejects', 12)).toBe('Go through the 12 documents shown one by one: pick, reject or rate');
    expect(cullTooltip('picks', 2)).toBe('Go through the 2 documents shown one by one: pick, reject or rate');
    expect(cullTooltip(3, 1)).toBe('Go through the 1 document shown one by one: pick, reject or rate');
  });

  it('takes no trailing period, as a single-sentence tooltip', () => {
    for (const copy of [cullTooltip('all', 3), cullTooltip('picks', 3)]) {
      expect(copy.endsWith('.')).toBe(false);
    }
  });
});

describe('batchExportLabel', () => {
  it('names the picks export and falls back to "Export shown"', () => {
    expect(batchExportLabel('picks')).toBe('Export picks');
    expect(batchExportLabel('rejects')).toBe('Export shown');
    expect(batchExportLabel(2)).toBe('Export shown');
  });
});

describe('photoQueryBatchExportButtonLabel', () => {
  it('names the filtered-grid export buttons in Title Case with the dialog ellipsis', () => {
    expect(photoQueryBatchExportButtonLabel({ ...EMPTY_PROJECT_PHOTO_QUERY, flag: 'pick' })).toBe('Export Picks…');
    expect(photoQueryBatchExportButtonLabel(EMPTY_PROJECT_PHOTO_QUERY)).toBe('Export Shown…');
  });
});

describe('the page has one control named Details', () => {
  it('names the footer disclosure Project Info and leaves the band popover as Details', () => {
    expect(FOOTER_COPY.details).toBe('Project Info');
    expect(CATALOGUE_BAND_COPY.details).toBe('Details');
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
  it('leaves out the rows that would read "—" or "Never" for a project nobody has opened', () => {
    const now = 5_000;
    const rows = buildMetadataRows(makeProject({ createdAt: 1_000, updatedAt: 2_000 }), now);
    expect(rows.map((row) => row.key)).toEqual(['created']);
  });

  it('shows the layer count only when some photo has more than one layer', () => {
    expect(showLayerCountRow(0, 0)).toBe(false);
    expect(showLayerCountRow(3, 3)).toBe(false);
    expect(showLayerCountRow(3, 4)).toBe(true);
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

describe('projectFooterSummary', () => {
  const now = 5 * 60 * 60_000;
  const captured = makeRef({ capture: { make: 'FUJIFILM' } });
  const linked = makeRef({ title: 'Renamed', source: { kind: 'handle', handle: { name: 'camera.JPG' } as FileSystemFileHandle } });

  it('summarizes photos, known local bytes and the project update time', () => {
    const updatedAt = now - 60 * 60_000;
    expect(projectFooterSummary(makeProject({ documents: [captured, linked], updatedAt }), 1024, now)).toEqual({
      count: FOOTER_COPY.count(2, true),
      size: FOOTER_COPY.size('1.0 KB'),
      edited: FOOTER_COPY.edited('1 hour ago'),
      editedAt: new Date(updatedAt).toLocaleString(),
    });
    expect(projectFooterSummary(makeProject({ documents: [captured] }), null, now).count).toBe(FOOTER_COPY.count(1, true));
  });

  it('uses documents for empty, mixed or layered projects, photos for a single-layer import with no file name, and omits unknown size', () => {
    const empty = projectFooterSummary(makeProject(), null, now);
    expect(empty.count).toBe(FOOTER_COPY.count(0, false));
    expect(empty.size).toBeNull();
    const artwork = makeRef({ title: 'Artwork.jpg', source: { kind: 'handle', handle: { name: 'artwork.psd' } as FileSystemFileHandle } });
    expect(projectFooterSummary(makeProject({ documents: [captured, artwork] }), null, now).count).toBe(FOOTER_COPY.count(2, false));
    expect(projectFooterSummary(makeProject({ documents: [makeRef({ layerCount: 1 })] }), null, now).count).toBe(FOOTER_COPY.count(1, true));
    expect(projectFooterSummary(makeProject({ documents: [makeRef({ layerCount: 3 })] }), null, now).count).toBe(FOOTER_COPY.count(1, false));
  });
});

describe('showProjectStorageMeter', () => {
  it('shows the bar only at the unrounded 80% threshold, whether or not the browser granted persistence', () => {
    expect(showProjectStorageMeter({ usageBytes: 799, quotaBytes: 1000 })).toBe(false);
    expect(showProjectStorageMeter({ usageBytes: 800, quotaBytes: 1000 })).toBe(true);
    expect(showProjectStorageMeter({ usageBytes: 1, quotaBytes: 1000 })).toBe(false);
    expect(showProjectStorageMeter(null)).toBe(false);
    expect(showProjectStorageMeter({ usageBytes: 100, quotaBytes: 0 })).toBe(false);
  });
});

describe('projectStorageEvictionPlacement', () => {
  it('keeps the warning for a browser without persistence: under the footer when space is low, inside Details otherwise', () => {
    expect(projectStorageEvictionPlacement({ usageBytes: 1, quotaBytes: 1000 }, false, false)).toBe('details');
    expect(projectStorageEvictionPlacement(null, false, false)).toBe('details');
    expect(projectStorageEvictionPlacement({ usageBytes: 800, quotaBytes: 1000 }, false, false)).toBe('footer');
    expect(projectStorageEvictionPlacement({ usageBytes: 800, quotaBytes: 1000 }, true, false)).toBeNull();
    expect(projectStorageEvictionPlacement({ usageBytes: 800, quotaBytes: 1000 }, null, false)).toBeNull();
    expect(projectStorageEvictionPlacement({ usageBytes: 800, quotaBytes: 1000 }, false, true)).toBeNull();
  });
});

describe('footer words', () => {
  it('reads as one short line', () => {
    expect(FOOTER_COPY.size('19 MB')).toBe('19 MB');
    expect(FOOTER_COPY.edited('18 minutes ago')).toBe('edited 18 min ago');
    expect(FOOTER_COPY.edited('1 minute ago')).toBe('edited 1 min ago');
    expect(FOOTER_COPY.edited('Just now')).toBe('edited just now');
  });
});

describe('captureLine', () => {
  const captured = new Date(2024, 4, 17, 9, 31, 2).getTime();

  it('renders the local capture date alongside the camera', () => {
    const line = captureLine(makeRef({ capture: { capturedAt: captured, make: 'FUJIFILM', model: 'X-T5' } }));
    expect(line?.value).toBe(new Date(captured).toLocaleDateString());
    expect(line?.camera).toBe('FUJIFILM X-T5');
  });

  it('reports a null camera when none was recorded', () => {
    expect(captureLine(makeRef({ capture: { capturedAt: captured } }))?.camera).toBeNull();
  });

  it('returns null when the document carries no capture time', () => {
    expect(captureLine(makeRef())).toBeNull();
    expect(captureLine(makeRef({ capture: { make: 'Canon' } }))).toBeNull();
  });
});
