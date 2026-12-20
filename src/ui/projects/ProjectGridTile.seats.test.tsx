// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { ProjectGridTile, type ProjectGridTileHost, type ProjectGridTileProps } from './ProjectGridTile';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { USUAL_CHOICE_CAPTION } from '@/ui/projects/remember/rememberCopy';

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



function renderTile(ref: LibraryDocumentRef, lookState: ProjectGridTileProps['lookState'], extra: Partial<ProjectGridTileProps> = {}) {
  const host = { current: null } as { current: ProjectGridTileHost | null };
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  return render(<ProjectGridTile host={host as ProjectGridTileProps['host']} photo={ref} projectId="project" pane={pane as ProjectGridTileProps['pane']}
    selected={false} searchHit={false} tabStop working={false} selectionMode={false} square={false} thumbnailHeight={120}
    triageReason={undefined} preview={null} edited={false} edits={null} lookState={lookState} detailsOpen={false} details={null} {...extra} />);
}

beforeEach(() => { reads.items = []; reads.count = 0; useAutomationJobsStore.setState({ jobs: [] }); });
afterEach(cleanup);

// Wave 2 and 3 seats on the tile: the run's Not This One corner, the set-aside state word and "Your usual choice".
describe('the tile seats of the first row, Not This One and Remember this', () => {
  it('says "Your usual choice" after the state word, in the words Remember this uses', () => {
    expect(PROJECT_GRID_COPY.usualChoice).toBe(USUAL_CHOICE_CAPTION);
    const { container } = renderTile(photo('a'), 'ready', { usualChoice: true });
    expect(container.querySelector('[data-usual-choice]')?.textContent).toBe(USUAL_CHOICE_CAPTION);
    cleanup();
    expect(renderTile(photo('b'), 'ready').container.querySelector('[data-usual-choice]')).toBeNull();
  });

  it('draws the first row\'s compact tile with a one-line caption and the name across the whole width', () => {
    const { container } = renderTile(photo('a'), 'ready', { triageReason: 'Spot check', compact: true });
    const caption = container.querySelector<HTMLElement>('[data-project-triage-reason]')!;
    // One 24 px line straight above the name, where the grid's tile keeps a two-line box for its longer reasons.
    expect(caption.className.split(' ')).toEqual(expect.arrayContaining(['h-6', 'truncate', 'px-0.5']));
    expect(caption.className).not.toContain('line-clamp-2');
    expect(caption.title).toBe('Spot check');
    const footer = container.querySelector<HTMLElement>('[data-project-doc-footer]')!;
    expect(footer.className.split(' ')).toEqual(expect.arrayContaining(['mt-1', 'px-0.5', 'group-hover:pr-6', 'group-focus-within:pr-6', 'has-[[aria-expanded=true]]:pr-6']));
    expect(footer.className.split(' ')).not.toContain('mt-2');
    // The details button lies over the footer's right end, out of the name's way.
    const details = footer.querySelector<HTMLElement>(`button[aria-label="${PROJECT_GRID_COPY.details('a.png')}"]`)!;
    expect(details.parentElement!.className.split(' ')).toEqual(expect.arrayContaining(['absolute', 'right-0.5']));
    expect(details.parentElement!.parentElement).toBe(footer);
    cleanup();

    const plain = renderTile(photo('b'), 'ready', { triageReason: 'Spot check' }).container;
    expect(plain.querySelector<HTMLElement>('[data-project-triage-reason]')!.className.split(' ')).toEqual(expect.arrayContaining(['h-10', 'line-clamp-2', 'px-1.5']));
    const plainFooter = plain.querySelector<HTMLElement>('[data-project-doc-footer]')!;
    expect(plainFooter.className.split(' ')).toEqual(expect.arrayContaining(['mt-2', 'gap-1.5', 'px-1.5']));
    expect(plainFooter.className).not.toContain('pr-6');
    expect(plainFooter.querySelector<HTMLElement>(`button[aria-label="${PROJECT_GRID_COPY.details('b.png')}"]`)!.parentElement).toBe(plainFooter);
  });

  it('draws a corner control and a state word only when the page gives them', () => {
    const press = vi.fn();
    const { container } = renderTile(photo('a'), 'held', { corner: <button type="button" onClick={press}>Not This One</button>, lookStateWord: 'Set aside' });
    fireEvent.click(container.querySelector('[data-project-doc-corner] button')!);
    expect(press).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-project-look-state="held"]')?.textContent).toBe('Set aside');
    cleanup();
    const plain = renderTile(photo('b'), 'held').container;
    expect(plain.querySelector('[data-project-doc-corner]')).toBeNull();
    expect(plain.querySelector('[data-project-look-state="held"]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates.held);
  });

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
