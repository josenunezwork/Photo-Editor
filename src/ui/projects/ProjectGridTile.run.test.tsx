// @vitest-environment jsdom
import { createRef } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { fakeRunJob } from './catalogue-flow/runJobFixture';
import { ProjectGridTile, type ProjectGridTileHost, type ProjectGridTileProps } from './ProjectGridTile';
import { PROJECT_GRID_COPY } from './projectGridCopy';

beforeEach(() => useAutomationJobsStore.setState({ jobs: [] }));
afterEach(cleanup);

const photo: LibraryDocumentRef = { id: 'b', title: 'Photo b.png', width: 8, height: 6, layerCount: 1, thumbnail: null,
  addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-b' } };

function renderTile(lookState: ProjectGridTileProps['lookState'] = 'none') {
  const host = createRef<ProjectGridTileHost>() as { current: ProjectGridTileHost | null };
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  return render(<ProjectGridTile host={host as ProjectGridTileProps['host']} photo={photo} projectId="project" pane={pane as ProjectGridTileProps['pane']}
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
    expect(container.querySelector('[data-project-run-edge]')?.className).toContain('project-tile-working-edge');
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

  it('leaves Kept and Fixed labels unchanged after the run ends', () => {
    run(3, null, 'succeeded');
    for (const label of ['kept', 'fixed'] as const) {
      const { container, unmount } = renderTile(label);
      expect(container.querySelector('[data-project-look-state]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates[label]);
      expect(container.querySelector('[data-project-run-state]')).toBeNull();
      unmount();
    }
  });
});
