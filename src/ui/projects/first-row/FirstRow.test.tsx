// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SECTION_HEADING } from '@/ui/projects/projectButtonStyles';
import { FIRST_ROW_TILE_MIN_WIDTH, FIRST_ROW_TILE_WIDTH, FirstRow } from './FirstRow';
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
  it('draws the heading with the ready count, ten tiles each under one caption, and "the other 146" for 156 ready', () => {
    const { section } = draw(viewOf('row'));
    expect(section?.tagName).toBe('SECTION');
    expect(section?.dataset.firstRow).toBe('row');
    expect(screen.getByRole('region', { name: 'First row' })).toBe(section);

    const heading = screen.getByRole('heading');
    expect(heading.textContent).toBe('156 ready · look at the first row');
    // The whole heading wears the one small uppercase heading style; the count's span carries no class of its own.
    const count = heading.querySelector('span')!;
    expect(count.textContent).toBe('156 ready');
    expect(count.getAttribute('class')).toBeNull();
    expect(heading.className.split(' ')).toEqual(expect.arrayContaining(SECTION_HEADING.split(' ')));
    expect(heading.className).toContain('uppercase');

    const boxes = all(section!, '[data-first-row-tile]');
    expect(boxes.map(box => box.dataset.firstRowTile)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9']);
    // The row arrives left to right: each tile carries its place for the stagger.
    expect(boxes.map(box => box.style.getPropertyValue('--mo-i'))).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
    for (const box of boxes) {
      expect(box.className.split(' ')).toContain('mo-reveal');
      // The line's columns size the tile, so it can give way in a narrow pane.
      expect(box.style.width).toBe('');
      expect(box.className.split(' ')).toContain('min-w-0');
      expect(all(box, '[data-tile]')).toHaveLength(1);
      expect(all(box, '[data-caption]')).toHaveLength(1);
    }
    expect(all(section!, '[data-caption]').map(caption => caption.textContent)).toEqual(CAPTIONS);
    // One line that never wraps, 8 px between tiles: a column per tile, each from 99 to 104 px, scrolling sideways below that.
    const line = section!.querySelector<HTMLElement>('[data-first-row-tiles]')!;
    expect(line.className.split(' ')).toEqual(expect.arrayContaining(['grid', 'gap-2', 'overflow-x-auto', 'overflow-y-hidden']));
    expect(line.className).not.toContain('flex-wrap');
    expect(line.style.gridTemplateColumns).toBe('repeat(10, minmax(99px, 104px))');
    expect(FIRST_ROW_TILE_WIDTH * 10 + 8 * 9).toBe(1112);
    // Ten tiles at their narrowest fit the project pane of a 1280 px window (1,070 px).
    expect(FIRST_ROW_TILE_MIN_WIDTH * 10 + 8 * 9).toBeLessThanOrEqual(1070);

    const divider = section!.querySelector<HTMLElement>('[data-first-row-divider]')!;
    expect(divider.textContent).toBe('the other 146');
    // A hairline on each side centres the words; the lines are not read out.
    expect(all(divider, '[aria-hidden="true"]')).toHaveLength(2);
    expect(section!.querySelector('[data-first-row-look-through]')).toBeNull();
    expect(screen.queryByRole('button', { name: /Look Through/ })).toBeNull();
  });

  it('draws no divider when every ready result is in the row', () => {
    const { section } = draw(viewOf('row', { ready: 8 }, 8));
    expect(screen.getByRole('heading').textContent).toBe('8 ready · look at the first row');
    expect(all(section!, '[data-first-row-tile]')).toHaveLength(8);
    expect(section!.querySelector<HTMLElement>('[data-first-row-tiles]')!.style.gridTemplateColumns).toBe('repeat(8, minmax(99px, 104px))');
    expect(section!.querySelector('[data-first-row-divider]')).toBeNull();
    expect(section!.textContent).not.toContain('the other');
  });

  it('counts under the divider what the page shows there, and keeps the run\'s count in the heading', () => {
    // A search hides all but 12 ready results: ten in the row, two under it.
    const { section } = draw(viewOf('row', { others: 2 }));
    expect(screen.getByRole('heading').textContent).toBe('156 ready · look at the first row');
    expect(section!.querySelector('[data-first-row-divider]')!.textContent).toBe('the other 2');
  });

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

describe('FirstRow: the button and nothing', () => {
  it('draws the ready count over "Look Through the 13" and hands the button to the page when it is pressed', () => {
    const { section, onLookThrough } = draw(viewOf('button', { ready: 20 }));
    expect(section?.dataset.firstRow).toBe('button');
    expect(screen.getByRole('region', { name: 'First row' })).toBe(section);
    const buttons = screen.getAllByRole('button');
    expect(buttons.map(button => button.textContent)).toEqual(['Look Through the 13']);
    const button = buttons[0]!;
    expect(button.getAttribute('type')).toBe('button');
    expect(button.dataset.firstRowLookThrough).toBe('true');
    // The count the view holds, in the page's section heading; the button under it is the only control.
    const heading = screen.getByRole('heading');
    expect(heading.textContent).toBe('20 ready · 13 picked to look through');
    expect(heading.className.split(' ')).toEqual(expect.arrayContaining(SECTION_HEADING.split(' ')));
    expect(heading.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section!.textContent).toBe('20 ready · 13 picked to look throughLook Through the 13');
    expect(section!.querySelector('[data-first-row-tile], [data-first-row-divider]')).toBeNull();
    // The project page's own button recipe: 28 px tall with a quiet fill, so it reads as a button on a line by itself.
    expect(button.className).toContain('min-h-7');

    expect(onLookThrough).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(onLookThrough).toHaveBeenCalledTimes(1);
    expect(onLookThrough).toHaveBeenCalledWith(button);
  });

  it('draws nothing in the mode "none"', () => {
    const { container } = draw(viewOf('none'));
    expect(container.innerHTML).toBe('');
  });
});
