// @vitest-environment jsdom
//
// "Clear Search" in the no-match empty state unmounts itself when the list
// comes back. Focus must land in the search field, not fall to the body, so
// the next keystroke still types into the search. The same field drives the list
// from the keyboard: arrows move into the rows, Enter opens the top match.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { RecentFilesDialog } from './RecentFilesDialog';

afterEach(cleanup);

describe('Open Recent "Clear Search" keeps focus in the search field', () => {
  it('focuses the search input, empties it and lists every entry again', () => {
    render(
      <TooltipProvider>
        <RecentFilesDialog
          entries={[
            { id: 'recent-1', kind: 'image', name: 'Beach.jpg', timestamp: 1_600_000_000_000 },
            { id: 'recent-2', kind: 'image', name: 'Harbor.png', timestamp: 1_600_000_100_000 },
            ...Array.from({ length: 4 }, (_, index) => ({
              id: `more-${index.toString()}`, kind: 'image' as const, name: `Forest-${index.toString()}.jpg`, timestamp: 1_600_000_000_000,
            })),
          ]}
          onClear={vi.fn()}
          onOpenChange={vi.fn()}
          onOpenFile={vi.fn()}
          onPickFile={vi.fn()}
          open
        />
      </TooltipProvider>,
    );

    const search = screen.getByRole('searchbox', { name: 'Search recent files' }) as HTMLInputElement;
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(document.body.textContent).not.toContain('Beach.jpg');

    const clear = screen.getByRole('button', { name: 'Clear Search' });
    clear.focus();
    expect(document.activeElement).toBe(clear);
    fireEvent.click(clear);

    expect(screen.queryByRole('button', { name: 'Clear Search' })).toBeNull();
    expect(document.activeElement).toBe(search);
    expect(search.value).toBe('');
    expect(document.body.textContent).toContain('Beach.jpg');
    expect(document.body.textContent).toContain('Harbor.png');
  });
});

describe('Open Recent from the keyboard', () => {
  const entries = ['Beach.jpg', 'Harbor.png', 'Forest.jpg', 'Forest-wide.jpg', 'Lake.jpg'].map((name) => ({
    id: `image:${name}`, kind: 'image' as const, name, timestamp: 1_600_000_000_000,
  }));

  function open() {
    const onPickFile = vi.fn();
    render(
      <TooltipProvider>
        <RecentFilesDialog entries={entries} onClear={vi.fn()} onOpenChange={vi.fn()} onOpenFile={vi.fn()} onPickFile={onPickFile} open />
      </TooltipProvider>,
    );
    const row = (name: string) => screen.getByRole('button', { name: `Choose “${name}” again` });
    return { onPickFile, row, search: screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search recent files' }) };
  }

  it('moves between the search field and the rows with the arrow keys, Home and End', () => {
    const { row, search } = open();
    search.focus();
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    press('ArrowDown');
    expect(document.activeElement).toBe(row('Beach.jpg'));
    press('ArrowDown');
    expect(document.activeElement).toBe(row('Harbor.png'));
    press('End');
    expect(document.activeElement).toBe(row('Lake.jpg'));
    press('ArrowDown');
    expect(document.activeElement).toBe(row('Lake.jpg'));
    press('Home');
    press('ArrowUp');
    expect(document.activeElement).toBe(search);
  });

  it('opens the top match on Enter, and nothing while the search is empty, unmatched or composing', () => {
    const { onPickFile, search } = open();
    fireEvent.keyDown(search, { key: 'Enter' });
    fireEvent.change(search, { target: { value: 'zzz' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    fireEvent.change(search, { target: { value: 'forest' } });
    fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
    expect(onPickFile).not.toHaveBeenCalled();

    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onPickFile).toHaveBeenCalledTimes(1);
  });
});
