import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  effectiveProjectSortOrder,
  filterProjectsByStatus,
  hasWaitingProjectStatus,
  projectDeletionFocusTarget,
  projectStatusRankMap,
  reconcileProjectColorFilter,
} from './ProjectsSection';
import type { LibraryProject } from '@/lib/library/types';
import { summarizeProjectStatuses, type HubProjectStatus } from './hubProjectStatus';
import { PROJECTS_SECTION_COPY, libraryLoadErrorCanRetry } from './projectsSectionCopy';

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
      'This browser isn’t letting Projects store anything on this device. Allow site data for this page in your browser settings (private windows block it), then try again.',
    );
    expect(PROJECTS_SECTION_COPY.loadErrorBody('blocked')).toBe(
      'Another GIMPshop Web tab has the library database open. Close that tab, then try again.',
    );
    expect(PROJECTS_SECTION_COPY.loadErrorBody('unknown')).toBe(
      'Reload the page, then choose Try Again.',
    );
  });

  it('says the projects are still saved above the cause, except where storage is refused and that cannot be known', () => {
    expect(PROJECTS_SECTION_COPY.loadErrorStillSaved('blocked')).toBe('Your projects are still saved on this device.');
    expect(PROJECTS_SECTION_COPY.loadErrorStillSaved('unknown')).toBe('Your projects are still saved on this device.');
    expect(PROJECTS_SECTION_COPY.loadErrorStillSaved('unavailable')).toBeNull();
    const source = readFileSync(new URL('./ProjectsSection.tsx', import.meta.url), 'utf8');
    // Its own line, before the cause sentence, inside the same card.
    expect(source.indexOf('loadErrorStillSaved(loadErrorCause)')).toBeGreaterThan(source.indexOf('className="max-w-sm rounded-panel'));
    expect(source.indexOf('loadErrorStillSaved(loadErrorCause)')).toBeLessThan(source.indexOf('loadErrorBody(loadErrorCause)'));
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
    expect(source).not.toContain('Reload the page, then choose Try Again');
    expect(source).not.toContain('still saved on this device');
    expect(source).not.toContain('Projects could not be loaded');
  });
});

describe('the Projects toolbar count', () => {
  it('is the number alone when nothing narrows the grid', () => {
    expect(PROJECTS_SECTION_COPY.projectCountLabel(1, 1, 0)).toBe('1');
    expect(PROJECTS_SECTION_COPY.projectCountLabel(30, 30, 0)).toBe('30');
    expect(PROJECTS_SECTION_COPY.projectCountLabel(0, 0, 0)).toBe('0');
  });

  it('counts the set the grid shows once a filter narrows it', () => {
    expect(PROJECTS_SECTION_COPY.projectCountLabel(12, 30, 0)).toBe('12 of 30');
    expect(PROJECTS_SECTION_COPY.projectCountLabel(0, 12, 0)).toBe('0 of 12');
  });

  it('names cloud-only cards the toolbar would otherwise deny', () => {
    expect(PROJECTS_SECTION_COPY.projectCountLabel(30, 30, 5)).toBe('30 · 5 in cloud');
    expect(PROJECTS_SECTION_COPY.projectCountLabel(0, 0, 5)).toBe('0 · 5 in cloud');
  });

  it('still speaks the full wording to a screen reader', () => {
    const spoken = (shown: number, total: number, cloud: number) =>
      PROJECTS_SECTION_COPY.projectCountSpoken(PROJECTS_SECTION_COPY.projectCountLabel(shown, total, cloud));
    expect(spoken(1, 1, 0)).toBe('1 project');
    expect(spoken(30, 30, 0)).toBe('30 projects');
    expect(spoken(0, 0, 0)).toBe('0 projects');
    expect(spoken(2, 12, 0)).toBe('2 of 12 projects');
    expect(spoken(0, 12, 0)).toBe('0 of 12 projects');
    expect(spoken(30, 30, 5)).toBe('30 projects · 5 in cloud');
    expect(spoken(2, 12, 3)).toBe('2 of 12 projects · 3 in cloud');
  });
});

describe('hub status rollup helpers', () => {
  const entry = (projectId: string, kind: HubProjectStatus['kind'], projectCreatedAt = 10): HubProjectStatus => ({
    projectId, projectCreatedAt, kind, waiting: null, secondaryWaiting: null,
  });

  it('defaults to needs-you only when a rollup waiting status exists and no sort was chosen', () => {
    const idleSummary = summarizeProjectStatuses([entry('a', 'idle'), entry('b', 'cull')]);
    const waitingSummary = summarizeProjectStatuses([entry('a', 'idle'), entry('b', 'review')]);

    expect(hasWaitingProjectStatus(idleSummary)).toBe(false);
    expect(hasWaitingProjectStatus(waitingSummary)).toBe(true);
    expect(effectiveProjectSortOrder(null, idleSummary)).toBe('updated');
    expect(effectiveProjectSortOrder(null, waitingSummary)).toBe('needs-you');
    expect(effectiveProjectSortOrder('updated', waitingSummary)).toBe('updated');
    expect(effectiveProjectSortOrder('name', waitingSummary)).toBe('name');
    expect(effectiveProjectSortOrder('needs-you', idleSummary)).toBe('needs-you');
  });

  it('treats Exported as a filter chip kind that never counts as waiting', () => {
    const exportedOnly = summarizeProjectStatuses([entry('p-done', 'exported', 10)]);
    expect(exportedOnly.exported).toBe(1);
    expect(hasWaitingProjectStatus(exportedOnly)).toBe(false);
    expect(effectiveProjectSortOrder(null, exportedOnly)).toBe('updated');
    expect(PROJECTS_SECTION_COPY.statusChipLabel('exported')).toBe('Exported');
    expect(filterProjectsByStatus([{ id: 'p-done', createdAt: 10 } as LibraryProject, { id: 'p-idle', createdAt: 10 } as LibraryProject],
      [entry('p-done', 'exported', 10), entry('p-idle', 'idle', 10)], new Set(['exported'])).map(p => p.id)).toEqual(['p-done']);
  });

  it('ranks only matching project incarnations in running -> stopped -> review -> new-photos -> stale-look order', () => {
    const projects = [
      { id: 'p-run', createdAt: 10 },
      { id: 'p-stop', createdAt: 10 },
      { id: 'p-rev', createdAt: 10 },
      { id: 'p-new', createdAt: 10 },
      { id: 'p-stale', createdAt: 10 },
      { id: 'p-cull', createdAt: 10 },
      { id: 'p-idle', createdAt: 10 },
      { id: 'p-recreated', createdAt: 20 },
    ];
    const statuses: HubProjectStatus[] = [
      entry('p-run', 'running', 10),
      entry('p-stop', 'stopped', 10),
      entry('p-rev', 'review', 10),
      entry('p-new', 'new-photos', 10),
      entry('p-stale', 'stale-look', 10),
      entry('p-cull', 'cull', 10),
      entry('p-idle', 'idle', 10),
      entry('p-recreated', 'running', 10),
    ];

    const ranks = projectStatusRankMap(projects, statuses);
    expect(ranks.get('p-run')).toBe(0);
    expect(ranks.get('p-stop')).toBe(1);
    expect(ranks.get('p-rev')).toBe(2);
    expect(ranks.get('p-new')).toBe(3);
    expect(ranks.get('p-stale')).toBe(4);
    expect(ranks.has('p-cull')).toBe(false);
    expect(ranks.has('p-idle')).toBe(false);
    expect(ranks.has('p-recreated')).toBe(false);
  });

  it('filters projects by selected rollup kinds while ignoring stale createdAt entries', () => {
    const projects = [
      { id: 'a', createdAt: 1, name: 'A', updatedAt: 1, documents: [] },
      { id: 'b', createdAt: 1, name: 'B', updatedAt: 2, documents: [] },
      { id: 'c', createdAt: 2, name: 'C', updatedAt: 3, documents: [] },
    ];
    const statuses: HubProjectStatus[] = [
      entry('a', 'running', 1),
      entry('b', 'review', 1),
      entry('c', 'running', 1),
    ];

    expect(filterProjectsByStatus(projects, statuses, new Set()).map((project) => project.id)).toEqual(['a', 'b', 'c']);
    expect(filterProjectsByStatus(projects, statuses, new Set(['running'])).map((project) => project.id)).toEqual(['a']);
    expect(filterProjectsByStatus(projects, statuses, new Set(['running', 'review'])).map((project) => project.id)).toEqual(['a', 'b']);
  });

  it('describes color, status and combined filter empty states', () => {
    expect(PROJECTS_SECTION_COPY.filteredEmpty(['red'])).toBe('No projects match the red color label.');
    // The chip counts only projects with photos to review; "Needs you first" (the sort) also lifts running and stale ones.
    expect(PROJECTS_SECTION_COPY.statusChipLabel('review')).toBe('To review');
    expect(PROJECTS_SECTION_COPY.filteredEmpty([], ['review'])).toBe('No projects match the To review status.');
    expect(PROJECTS_SECTION_COPY.filteredEmpty(['blue'], ['running', 'stopped'])).toBe(
      'No projects match the Running, Stopped statuses and the blue color label.',
    );
  });
});

describe('no-result wording is one pattern', () => {
  it('says "No <things> match “q”." in the hub search and has one Projects filter sentence', async () => {
    const { PROJECT_HUB_SEARCH_COPY } = await import('./projectHubSearchCopy');
    expect(PROJECT_HUB_SEARCH_COPY.noMatches('zebra')).toBe('No projects or photos match “zebra”.');
    expect(PROJECT_HUB_SEARCH_COPY.clearLabel).toBe('Clear Search');
    const source = readFileSync('src/ui/hub/ProjectsSection.tsx', 'utf8');
    expect(source).not.toContain("'No projects match the current filters.'");
    expect(source).toContain('PROJECTS_SECTION_COPY.filteredEmpty([], [])');
  });
});
