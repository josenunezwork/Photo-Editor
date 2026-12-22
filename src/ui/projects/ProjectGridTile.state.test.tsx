// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { ProjectGridTile, type ProjectGridTileHost, type ProjectGridTileProps } from './ProjectGridTile';

const reads = vi.hoisted(() => ({ items: [] as unknown[], count: 0 }));
vi.mock('@/lib/automation/project/jobs/database', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/project/jobs/database')>();
  return { ...actual, automationJobsDatabase: { ...actual.automationJobsDatabase,
    listItems: async () => { reads.count += 1; return { items: reads.items, corruptCount: 0 }; },
    readMethodCandidate: async () => null } };
});
vi.mock('./useProjectPhotoLookStates', async importOriginal => ({
  ...await importOriginal<typeof import('./useProjectPhotoLookStates')>(),
  useProjectReadyDraft: (_project: string, _photo: string, ready: boolean) => ready ? 'blob:draft' : null,
}));

const photo = (id: string): LibraryDocumentRef => ({ id, title: `${id}.png`, width: 8, height: 6, layerCount: 1, thumbnail: null,
  addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } });



function renderTile(ref: LibraryDocumentRef, lookState: ProjectGridTileProps['lookState']) {
  const host = { current: null } as { current: ProjectGridTileHost | null };
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  return render(<ProjectGridTile host={host as ProjectGridTileProps['host']} photo={ref} projectId="project" pane={pane as ProjectGridTileProps['pane']}
    selected={false} searchHit={false} tabStop working={false} selectionMode={false} square={false} thumbnailHeight={120}
    triageReason={undefined} preview={null} edited={false} edits={null} lookState={lookState} detailsOpen={false} details={null} />);
}

beforeEach(() => { reads.items = []; reads.count = 0; useAutomationJobsStore.setState({ jobs: [] }); });
afterEach(cleanup);

describe('look-state glyphs', () => {
  it('gives each state its own shape, not just its own colour', () => {
    const shapes = (['ready', 'kept', 'needs-check', 'fixed'] as const).map(state => {
      const { container, unmount } = renderTile(photo(state), state);
      const glyph = container.querySelector(`[data-project-look-state="${state}"] svg[data-project-look-glyph="${state}"]`);
      const shape = glyph ? `${glyph.querySelectorAll('circle').length}c${glyph.querySelectorAll('path').length}p${glyph.querySelector('[stroke-dasharray]') ? 'd' : ''}` : null;
      unmount();
      return shape;
    });
    expect(shapes.every(shape => shape !== null)).toBe(true);
    expect(new Set(shapes).size).toBe(4);
    expect(shapes[0]).toContain('d');
  });
});
