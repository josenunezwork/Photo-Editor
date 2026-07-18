import { describe, expect, it } from 'vitest';

import type { DocumentTabSummary } from '@/lib/documentTabs';

import { HUB_SECTION_METAS, continueStripCards, initialHubSection, nextHubSection } from './hubModel';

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
  it('lists exactly Projects, Recents, Start in display order', () => {
    expect(HUB_SECTION_METAS.map((meta) => meta.section)).toEqual(['projects', 'recents', 'start']);
  });

  it('labels each section for the rail and segmented row', () => {
    expect(HUB_SECTION_METAS.map((meta) => meta.label)).toEqual(['Projects', 'Recents', 'Start']);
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
});

describe('continueStripCards', () => {
  it('is empty when there are no tabs', () => {
    expect(continueStripCards([])).toEqual([]);
  });

  it('keeps only live document tabs, dropping empty placeholders', () => {
    const doc = makeTab({ id: 'doc-1', kind: 'document', title: 'Poster', dirty: true });
    const empty = makeTab({ id: 'empty-1', kind: 'empty', title: 'No document' });

    expect(continueStripCards([doc, empty])).toEqual([
      { tabId: 'doc-1', title: 'Poster', dirty: true },
    ]);
  });

  it('preserves tab order and projects id/title/dirty only', () => {
    const first = makeTab({ id: 'a', title: 'A', dirty: false });
    const second = makeTab({ id: 'b', title: 'B', dirty: true });

    expect(continueStripCards([first, second])).toEqual([
      { tabId: 'a', title: 'A', dirty: false },
      { tabId: 'b', title: 'B', dirty: true },
    ]);
  });

  it('returns empty when every tab is an empty placeholder', () => {
    const empty = makeTab({ kind: 'empty' });
    expect(continueStripCards([empty])).toEqual([]);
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
    expect(nextHubSection('start', 'ArrowDown')).toBe('projects');
  });

  it('moves to the previous section on ArrowUp/ArrowLeft, wrapping at the start', () => {
    expect(nextHubSection('start', 'ArrowUp')).toBe('recents');
    expect(nextHubSection('recents', 'ArrowLeft')).toBe('projects');
    expect(nextHubSection('projects', 'ArrowUp')).toBe('start');
  });

  it('jumps to the first/last section on Home/End', () => {
    expect(nextHubSection('start', 'Home')).toBe('projects');
    expect(nextHubSection('projects', 'End')).toBe('start');
    expect(nextHubSection('recents', 'Home')).toBe('projects');
    expect(nextHubSection('recents', 'End')).toBe('start');
  });
});
