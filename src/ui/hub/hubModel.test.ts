import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';

import {
  HUB_SECTION_METAS,
  continueStripCards,
  initialHubSection,
  nextHubSection,
  showHubQuickActions,
  showHubSearch,
  showStartProjectsCta,
} from './hubModel';

function makeTab(overrides: Partial<DocumentTabSummary> = {}): DocumentTabSummary {
  return {
    id: 'tab-' + Math.random().toString(36).slice(2),
    title: 'Untitled',
    kind: 'document',
    dirty: false,
    memoryBytes: 0,
    ...overrides,
  };
}

describe('HUB_SECTION_METAS', () => {
  it('lists exactly Projects, Recents, Start, Review in display order', () => {
    expect(HUB_SECTION_METAS.map((meta) => meta.section)).toEqual([
      'projects',
      'recents',
      'start',
      'review',
    ]);
  });

  it('labels each section for the rail and segmented row', () => {
    expect(HUB_SECTION_METAS.map((meta) => meta.label)).toEqual([
      'Projects',
      'Recents',
      'Start',
      'Review',
    ]);
  });
});

describe('initialHubSection', () => {
  it('lands on Projects when the user has durable projects', () => {
    expect(initialHubSection(1)).toBe('projects');
    expect(initialHubSection(12)).toBe('projects');
  });

  it('lands on Start when there are no projects (fresh IndexedDB)', () => {
    expect(initialHubSection(0)).toBe('start');
  });

  it('treats a negative count defensively as no projects', () => {
    expect(initialHubSection(-1)).toBe('start');
  });

  it('never makes Review the automatic landing section', () => {
    for (const projectCount of [0, 1, 12]) {
      expect(initialHubSection(projectCount)).not.toBe('review');
    }
  });
});

describe('continueStripCards', () => {
  it('is empty when there are no tabs', () => {
    expect(continueStripCards([], null)).toEqual([]);
  });

  it('keeps only live document tabs, dropping empty placeholders', () => {
    const doc = makeTab({ id: 'doc-1', kind: 'document', title: 'Poster', dirty: true });
    const empty = makeTab({ id: 'empty-1', kind: 'empty', title: 'No document' });

    expect(continueStripCards([doc, empty], 'doc-1')).toEqual([
      { tabId: 'doc-1', title: 'Poster', dirty: true, isCurrent: true },
    ]);
  });

  it('preserves tab order and projects id/title/dirty only', () => {
    const first = makeTab({ id: 'a', title: 'A', dirty: false });
    const second = makeTab({ id: 'b', title: 'B', dirty: true });

    expect(continueStripCards([first, second], 'b')).toEqual([
      { tabId: 'a', title: 'A', dirty: false, isCurrent: false },
      { tabId: 'b', title: 'B', dirty: true, isCurrent: true },
    ]);
  });

  it('numbers same-titled documents by their tab position and leaves unique titles unnumbered', () => {
    const empty = makeTab({ id: 'e', kind: 'empty', title: 'Retouch' });
    const unique = makeTab({ id: 'u', title: 'Poster' });
    const first = makeTab({ id: 'a', title: 'Retouch' });
    const second = makeTab({ id: 'b', title: 'Retouch', dirty: true });

    expect(continueStripCards([empty, unique, first, second], 'b')).toEqual([
      { tabId: 'u', title: 'Poster', dirty: false, isCurrent: false },
      { tabId: 'a', title: 'Retouch', dirty: false, isCurrent: false, tabNumber: 3 },
      { tabId: 'b', title: 'Retouch', dirty: true, isCurrent: true, tabNumber: 4 },
    ]);
  });

  it('returns empty when every tab is an empty placeholder', () => {
    const empty = makeTab({ kind: 'empty' });
    expect(continueStripCards([empty], 'empty-1')).toEqual([]);
  });
});

describe('showHubQuickActions', () => {
  it('hides the header quick actions on Start (its tiles already carry them)', () => {
    expect(showHubQuickActions('start')).toBe(false);
  });

  it('shows the header quick actions on Projects, Recents, and Review', () => {
    expect(showHubQuickActions('projects')).toBe(true);
    expect(showHubQuickActions('recents')).toBe(true);
    expect(showHubQuickActions('review')).toBe(true);
  });
});

describe('showHubSearch', () => {
  it('hides search when the library is provably empty', () => {
    expect(showHubSearch(0, 0)).toBe(false);
  });

  it('shows search when there is at least one project', () => {
    expect(showHubSearch(1, 0)).toBe(true);
    expect(showHubSearch(9, 0)).toBe(true);
  });

  it('shows search when there is at least one recent entry, even with no projects', () => {
    expect(showHubSearch(0, 1)).toBe(true);
    expect(showHubSearch(0, 4)).toBe(true);
  });
});

describe('showStartProjectsCta', () => {
  it('shows the empty-library Projects CTA when there are no projects', () => {
    expect(showStartProjectsCta(0)).toBe(true);
  });

  it('hides the CTA once the user has at least one project', () => {
    expect(showStartProjectsCta(1)).toBe(false);
    expect(showStartProjectsCta(12)).toBe(false);
  });

  it('treats a negative count defensively as no projects', () => {
    expect(showStartProjectsCta(-1)).toBe(true);
  });
});

describe('nextHubSection', () => {
  it('ignores keys that are not rail navigation keys', () => {
    expect(nextHubSection('projects', 'a')).toBeNull();
    expect(nextHubSection('projects', 'Enter')).toBeNull();
    expect(nextHubSection('projects', ' ')).toBeNull();
    expect(nextHubSection('projects', 'Tab')).toBeNull();
  });

  it('moves to the next section on ArrowDown/ArrowRight, wrapping at the end', () => {
    expect(nextHubSection('projects', 'ArrowDown')).toBe('recents');
    expect(nextHubSection('recents', 'ArrowRight')).toBe('start');
    expect(nextHubSection('start', 'ArrowDown')).toBe('review');
    expect(nextHubSection('review', 'ArrowDown')).toBe('projects');
  });

  it('moves to the previous section on ArrowUp/ArrowLeft, wrapping at the start', () => {
    expect(nextHubSection('start', 'ArrowUp')).toBe('recents');
    expect(nextHubSection('recents', 'ArrowLeft')).toBe('projects');
    expect(nextHubSection('projects', 'ArrowUp')).toBe('review');
  });

  it('jumps to the first/last section on Home/End', () => {
    expect(nextHubSection('start', 'Home')).toBe('projects');
    expect(nextHubSection('projects', 'End')).toBe('review');
    expect(nextHubSection('recents', 'Home')).toBe('projects');
    expect(nextHubSection('recents', 'End')).toBe('review');
  });
});

describe('the hub shell reads these predicates', () => {
  // Both predicates carried nine assertions while `ProjectHub.tsx` inlined its own
  // equivalent expressions — so changing a rule here moved no pixel and broke no
  // test. The claim under test is literally which identifier the shell calls, so a
  // source pin is the guard that meets the thing it governs (the idiom already
  // shipped at `ProjectsSection.test.ts`).
  const PROJECT_HUB_SOURCE = readFileSync(new URL('./ProjectHub.tsx', import.meta.url), 'utf8');

  it('gates the header search through showHubSearch rather than an inlined copy', () => {
    expect(PROJECT_HUB_SOURCE).toContain('showHubSearch(projectCount, props.recentPreview.length)');
    expect(PROJECT_HUB_SOURCE).not.toContain('projectCount > 0 || props.recentPreview.length > 0');
  });

  it('gates the header quick actions through showHubQuickActions rather than an inlined copy', () => {
    expect(PROJECT_HUB_SOURCE).toContain('showHubQuickActions(hubSection)');
    expect(PROJECT_HUB_SOURCE).not.toContain("{hubSection !== 'start' ? (");
  });
});
