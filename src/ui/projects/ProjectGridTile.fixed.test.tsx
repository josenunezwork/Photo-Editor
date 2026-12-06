// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { ProjectGridTile, type ProjectGridTileHost, type ProjectGridTileProps } from './ProjectGridTile';
import { PROJECT_GRID_COPY } from './projectGridCopy';

afterEach(cleanup);

const photo: LibraryDocumentRef = { id: 'p1', title: 'Photo one.png', width: 8, height: 6, layerCount: 1, thumbnail: null,
  addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-p1' } };

function renderTile(lookState: ProjectGridTileProps['lookState']) {
  const host = createRef<ProjectGridTileHost>() as { current: ProjectGridTileHost | null };
  host.current = null;
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  pane.current = null;
  return render(<ProjectGridTile host={host as ProjectGridTileProps['host']} photo={photo} projectId="project" pane={pane as ProjectGridTileProps['pane']}
    selected={false} searchHit={false} tabStop={false} working={false} selectionMode={false} square={false} thumbnailHeight={120}
    triageReason={undefined} preview={null} edited={false} edits={null} lookState={lookState} detailsOpen={false} details={null} />);
}

describe('grid tile look pill', () => {
  it('shows a neutral Fixed pill for a photo the person fixed', () => {
    const { container } = renderTile('fixed');
    const pill = container.querySelector('[data-project-look-state="fixed"]');
    expect(pill?.textContent).toBe(PROJECT_GRID_COPY.lookStates.fixed);
    expect(pill?.className).toContain('border-border');
  });

  it('keeps the existing pills unchanged and shows none without a look', () => {
    const { container, unmount } = renderTile('needs-check');
    expect(container.querySelector('[data-project-look-state="needs-check"]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates['needs-check']);
    unmount();
    const none = renderTile('none');
    expect(none.container.querySelector('[data-project-look-state]')).toBeNull();
  });
});
