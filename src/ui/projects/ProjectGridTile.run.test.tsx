// @vitest-environment jsdom
import { createRef } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { publishProjectMethodInFlight } from '@/lib/automation/project/jobs/projectMethodTypes';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { fakeRunJob } from './catalogue-flow/runJobFixture';
import { ProjectGridTile, type ProjectGridTileHost, type ProjectGridTileProps } from './ProjectGridTile';
import { PROJECT_GRID_COPY } from './projectGridCopy';

beforeEach(() => useAutomationJobsStore.setState({ jobs: [] }));
afterEach(() => { cleanup(); publishProjectMethodInFlight('job-1', null); });

const photo: LibraryDocumentRef = { id: 'b', title: 'Photo b.png', width: 8, height: 6, layerCount: 1, thumbnail: null,
  addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-b' } };

function renderTile(lookState: ProjectGridTileProps['lookState'] = 'none', ref: LibraryDocumentRef = photo) {
  const host = createRef<ProjectGridTileHost>() as { current: ProjectGridTileHost | null };
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  return render(<ProjectGridTile host={host as ProjectGridTileProps['host']} photo={ref} projectId="project" pane={pane as ProjectGridTileProps['pane']}
    selected={false} searchHit={false} tabStop={false} working={false} selectionMode={false} square={false} thumbnailHeight={120}
    triageReason={undefined} preview={null} edited={false} edits={null} lookState={lookState} detailsOpen={false} details={null} />);
}
const run = (nextOrdinal: number, activeOrdinal: number | null, status: 'running' | 'succeeded' = 'running') =>
  act(() => useAutomationJobsStore.setState({ jobs: [fakeRunJob(['a', 'b', 'c'], { nextOrdinal, activeOrdinal }, status)] }));

describe('grid tile during a live look run', () => {
  it('shows Waiting, then Working with a moving edge, then the settled look label', () => {
    const { container } = renderTile('ready');
    const state = () => container.querySelector('[data-project-run-state]')?.textContent ?? null;
    expect(state()).toBeNull();
    expect(container.querySelector('[data-project-look-state]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates.ready);
    run(0, 0);
    expect(state()).toBe(PROJECT_GRID_COPY.runStates.waiting);
    expect(container.querySelector('[data-project-run-edge]')).toBeNull();
    expect(container.querySelector('[data-project-run-dot="waiting"]')?.className).toContain('project-tile-run-dot-waiting');
    run(1, 1);
    expect(container.querySelector('[data-project-run-dot="working"]')?.className).toContain('project-tile-run-dot-working');
    expect(state()).toBe(PROJECT_GRID_COPY.runStates.working);
    // The working photo is lit by the energy edge beside its thumbnail, sized for a tile, and it is not Ask's work.
    const edge = container.querySelector('[data-project-run-edge] [data-energy-live]') as HTMLElement | null;
    expect(edge?.dataset).toMatchObject({ energy: 'working', energyProgress: 'unknown', energySize: 'small' });
    expect(edge?.closest('[data-project-photo-target]')).toBeNull();
    run(2, null);
    expect(state()).toBeNull();
    expect(container.querySelector('[data-project-look-state]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates.ready);
    expect(container.querySelector('[data-project-run-edge]')).toBeNull();
  });

  it('shows a settled photo that needs a check as Needs a check', () => {
    run(2, null);
    const { container } = renderTile('needs-check');
    expect(container.querySelector('[data-project-look-state="needs-check"]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates['needs-check']);
  });
});

describe('run glyphs on a tile caption', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('swaps the look glyph for a drawn check and flashes the photo once when its made result lands, then settles', () => {
    vi.useFakeTimers();
    const { container } = renderTile('ready');
    expect(container.querySelector('[data-project-run-glyph="done"]')).toBeNull();
    run(1, 1);
    expect(container.querySelector('[data-project-run-flash]')).toBeNull();
    run(2, null);
    expect(container.querySelector('[data-project-look-state="ready"] [data-project-run-glyph="done"]')).not.toBeNull();
    expect(container.querySelector('[data-project-look-glyph]')).toBeNull();
    expect(container.querySelector('[data-project-run-flash]')?.getAttribute('aria-hidden')).toBe('true');
    act(() => { vi.advanceTimersByTime(1500); });
    expect(container.querySelector('[data-project-run-glyph="done"]')).toBeNull();
    expect(container.querySelector('[data-project-run-flash]')).toBeNull();
    expect(container.querySelector('[data-project-look-glyph="ready"]')).not.toBeNull();
  });

  it('does not celebrate a photo that was only waiting, or one the run held for a check', () => {
    const waiting = renderTile('ready');
    run(0, 0);
    run(3, null, 'succeeded');
    expect(waiting.container.querySelector('[data-project-run-glyph="done"]')).toBeNull();
    waiting.unmount();
    const held = renderTile('needs-check');
    run(1, 1);
    run(2, null);
    expect(held.container.querySelector('[data-project-run-glyph="done"]')).toBeNull();
    expect(held.container.querySelector('[data-project-run-flash]')).toBeNull();
  });
});
