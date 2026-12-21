// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { ProjectGridTile, type ProjectGridTileHost, type ProjectGridTileProps } from './ProjectGridTile';

const photo: LibraryDocumentRef = { id: 'p1', title: 'p1.png', width: 8, height: 6, layerCount: 1, thumbnail: null,
  addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-p1' } };

function renderTile(flags: { selected: boolean; searchHit: boolean }) {
  const host = { current: null } as { current: ProjectGridTileHost | null };
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  const { container } = render(<ProjectGridTile host={host as ProjectGridTileProps['host']} photo={photo} projectId="project" pane={pane as ProjectGridTileProps['pane']}
    selected={flags.selected} searchHit={flags.searchHit} tabStop working={false} selectionMode={false} square={false} thumbnailHeight={120}
    triageReason={undefined} preview={null} edited={false} edits={null} lookState="none" detailsOpen={false} details={null} />);
  return container.querySelector<HTMLElement>('[data-project-doc-tile="p1"]')!;
}

afterEach(cleanup);

describe('selected is not found', () => {
  it('fills a selected tile (frame and thumbnail box) as well as ringing it', () => {
    const tile = renderTile({ selected: true, searchHit: false });
    expect(tile.classList).toContain('ring-accent');
    expect(tile.classList).toContain('bg-accent-surface');
    expect(tile.firstElementChild!.classList).toContain('bg-accent-surface');
    expect(tile.firstElementChild!.classList).not.toContain('bg-panel');
  });
  it('rings a search hit and nothing more', () => {
    const tile = renderTile({ selected: false, searchHit: true });
    expect(tile.classList).toContain('ring-accent');
    expect(tile.classList).not.toContain('bg-accent-surface');
    expect(tile.firstElementChild!.classList).not.toContain('bg-accent-surface');
    expect(tile.getAttribute('data-doc-search-hit')).toBe('true');
  });
  it('a selected search hit is a selected tile', () => {
    const tile = renderTile({ selected: true, searchHit: true });
    expect(tile.classList).toContain('bg-accent-surface');
  });
});
