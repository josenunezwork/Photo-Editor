// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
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




beforeEach(() => { reads.items = []; reads.count = 0; useAutomationJobsStore.setState({ jobs: [] }); });
afterEach(cleanup);

// Wave 2 and 3 seats on the tile: the run's Not This One corner, the set-aside state word and "Your usual choice".
describe('the tile seats of the first row, Not This One and Remember this', () => {

  it('renders Not This One inside the memoized tile when offerSetAside is true and routes clicks through host.setAside', () => {
    const setAside = vi.fn();
    const ref = photo('a');
    const host = { current: { setAside } as unknown as ProjectGridTileHost };
    const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
    const { container } = render(
      <ProjectGridTile host={host as ProjectGridTileProps['host']} photo={ref} projectId="project" pane={pane as ProjectGridTileProps['pane']}
        selected={false} searchHit={false} tabStop working={false} selectionMode={false} square={false} thumbnailHeight={120}
        triageReason={undefined} preview={null} edited={false} edits={null} lookState="ready" detailsOpen={false} details={null}
        offerSetAside />,
    );
    const button = container.querySelector<HTMLButtonElement>('[data-not-this-one]')!;
    expect(button).not.toBeNull();
    fireEvent.click(button);
    expect(setAside).toHaveBeenCalledTimes(1);
    expect(setAside).toHaveBeenCalledWith(ref);
  });
});
