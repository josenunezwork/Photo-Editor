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

function renderTile(lookState: ProjectGridTileProps['lookState'], item: LibraryDocumentRef = photo, fixKind?: ProjectGridTileProps['fixKind']) {
  const host = createRef<ProjectGridTileHost>() as { current: ProjectGridTileHost | null };
  host.current = null;
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  pane.current = null;
  return render(<ProjectGridTile host={host as ProjectGridTileProps['host']} photo={item} projectId="project" pane={pane as ProjectGridTileProps['pane']}
    selected={false} searchHit={false} tabStop={false} working={false} selectionMode={false} square={false} thumbnailHeight={120}
    triageReason={undefined} preview={null} edited={false} edits={null} lookState={lookState} fixKind={fixKind} detailsOpen={false} details={null} />);
}

describe('grid tile look state', () => {

  it('says how a photo was settled when nothing about it was repaired', () => {
    const read = (kind: ProjectGridTileProps['fixKind']) => {
      const view = renderTile('fixed', photo, kind);
      const pill = view.container.querySelector('[data-project-look-state="fixed"]')!;
      const seen = { word: pill.textContent, mark: pill.querySelector('path')?.getAttribute('d') };
      view.unmount();
      return seen;
    };
    expect(read('left-out').word).toBe('Left out');
    expect(read('original').word).toBe('Original');
    expect(read('by-hand').word).toBe(PROJECT_GRID_COPY.lookStates.fixed);
    expect(read('ask').word).toBe(PROJECT_GRID_COPY.lookStates.fixed);
    // A tick on a photo that was left out would read as done.
    expect(read('left-out').mark).not.toBe(read('by-hand').mark);
  });
});

describe('grid tile caption', () => {
  it('puts the state in the caption, never over the photo', () => {
    const { container } = renderTile('needs-check');
    const state = container.querySelector('[data-project-look-state]')!;
    expect(state.closest('[data-project-doc-footer]')).not.toBeNull();
    expect(container.querySelector('[data-project-photo-target]')?.parentElement?.contains(state)).toBe(false);
  });
});
