// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { ProjectGridTile, type ProjectGridTileHost, type ProjectGridTileProps } from './ProjectGridTile';
import { PROJECT_GRID_COPY } from './projectGridCopy';

beforeEach(() => useAutomationJobsStore.setState({ jobs: [] }));
afterEach(cleanup);

const photo: LibraryDocumentRef = { id: 'b', title: 'Photo b.png', width: 8, height: 6, layerCount: 1, thumbnail: null,
  addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-b' } };

function renderTile(measuring: boolean | undefined) {
  const host = createRef<ProjectGridTileHost>() as { current: ProjectGridTileHost | null };
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  return render(<ProjectGridTile host={host as ProjectGridTileProps['host']} photo={photo} projectId="project" pane={pane as ProjectGridTileProps['pane']}
    selected={false} searchHit={false} tabStop={false} working={false} selectionMode={false} square={false} thumbnailHeight={120}
    triageReason={undefined} preview={null} edited={false} edits={null} lookState="ready" detailsOpen={false} details={null}
    {...(measuring === undefined ? {} : { measuring })} />);
}

describe('a ready draft still being measured at full size', () => {
  it('reads as measuring, never as the finished run still working, and carries no ready label', () => {
    const { container } = renderTile(true);
    expect(container.querySelector('[data-project-run-state]')?.textContent).toBe(PROJECT_GRID_COPY.runStates.measuring);
    expect(container.querySelector('[data-project-run-edge]')).toBeNull();
    expect(container.querySelector('[data-project-look-state]')).toBeNull();
  });

  it('is unchanged when the prop is absent or false', () => {
    for (const measuring of [undefined, false]) {
      const { container, unmount } = renderTile(measuring);
      expect(container.querySelector('[data-project-run-state]')).toBeNull();
      expect(container.querySelector('[data-project-look-state]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates.ready);
      unmount();
    }
  });
});
