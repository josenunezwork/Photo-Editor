// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FirstRow } from './FirstRow';
import type { FirstRowMode, FirstRowView } from './useFirstRow';

afterEach(cleanup);

interface Photo { readonly id: string }
const CAPTIONS = ['Logo removed', 'Logo removed', 'Enlarged', 'Spot check', 'Spot check', 'Spot check', 'Spot check', 'Spot check', 'Spot check', 'Spot check'];

function viewOf(mode: FirstRowMode, change: Partial<FirstRowView<Photo>> = {}, tiles = 10): FirstRowView<Photo> {
  const row = mode === 'row' ? Array.from({ length: tiles }, (_, index) => ({ id: `p${index}` })) : [];
  const captions = new Map(row.map((photo, index) => [photo.id, CAPTIONS[index] ?? 'Spot check']));
  const ready = change.ready ?? 156;
  return { mode, row, rowIds: new Set(captions.keys()), captions, ready, others: mode === 'row' ? ready - row.length : 0, spotChecks: 13, plan: null, ...change };
}
function draw(view: FirstRowView<Photo>) {
  const onLookThrough = vi.fn<(opener: HTMLElement) => void>();
  // What the page does: its own tile, with the caption in the tile's caption slot.
  const rendered = render(<FirstRow view={view} onLookThrough={onLookThrough}
    renderTile={photo => <div data-tile={photo.id}><button type="button">{photo.id}</button><p data-caption="">{view.captions.get(photo.id)}</p></div>} />);
  return { ...rendered, onLookThrough, section: rendered.container.querySelector<HTMLElement>('[data-first-row]') };
}
const all = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)];

describe('FirstRow: the row', () => {

  it('follows the view: a tile that left is gone and the next one stands last', () => {
    const first = viewOf('row');
    const { rerender, onLookThrough, container } = draw(first);
    const row = [...first.row.slice(0, 3), ...first.row.slice(4), { id: 'p10' }];
    const next = { ...first, row, ready: 155, others: 145 };
    rerender(<FirstRow view={next} onLookThrough={onLookThrough} renderTile={photo => <div data-tile={photo.id} />} />);
    expect(all(container, '[data-first-row-tile]').map(box => box.dataset.firstRowTile)).toEqual(['p0', 'p1', 'p2', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10']);
    expect(screen.getByRole('heading').textContent).toBe('155 ready · look at the first row');
    expect(container.querySelector('[data-first-row-divider]')!.textContent).toBe('the other 145');
  });
});
