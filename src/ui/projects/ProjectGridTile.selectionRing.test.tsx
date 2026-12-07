// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { ProjectGridTile, type ProjectGridTileHost, type ProjectGridTileProps } from './ProjectGridTile';

afterEach(cleanup);

const photo: LibraryDocumentRef = { id: 'p1', title: 'Photo one.png', width: 8, height: 6, layerCount: 1, thumbnail: null,
  addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-p1' } };

function renderTile(state: Pick<ProjectGridTileProps, 'selected' | 'searchHit'>) {
  const host = createRef<ProjectGridTileHost>() as { current: ProjectGridTileHost | null };
  host.current = null;
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  pane.current = null;
  return render(<ProjectGridTile host={host as ProjectGridTileProps['host']} photo={photo} projectId="project" pane={pane as ProjectGridTileProps['pane']}
    tabStop={false} working={false} selectionMode square={false} thumbnailHeight={120} {...state}
    triageReason={undefined} preview={null} edited={false} edits={null} lookState="none" detailsOpen={false} details={null} />);
}

describe('grid tile selection ring', () => {
  it.each([
    ['a selected photo', { selected: true, searchHit: false }],
    ['a search hit', { selected: false, searchHit: true }],
  ])('rings the photo of %s and leaves its caption outside the ring', (_name, state) => {
    const { container } = renderTile(state);
    const tile = container.querySelector('[data-project-doc-tile="p1"]');
    const ring = container.querySelector('[data-project-doc-ring="true"]');
    const footer = container.querySelector('[data-project-doc-footer="p1"]');
    expect(ring?.className).toContain('ring-2 ring-accent');
    expect(ring?.querySelector('[data-project-photo-target="p1"]')).not.toBeNull();
    expect(tile?.className).not.toContain('ring-accent');
    expect(footer).not.toBeNull();
    expect(ring?.contains(footer)).toBe(false);
  });

  it('draws no ring on a photo that is neither selected nor a search hit', () => {
    const { container } = renderTile({ selected: false, searchHit: false });
    expect(container.querySelector('[data-project-doc-ring]')).toBeNull();
    expect(container.innerHTML).not.toContain('ring-accent');
  });
});
