// @vitest-environment jsdom
//
// "Clear Search" in the no-match empty state unmounts itself when the list
// comes back. Focus must land in the search field, not fall to the body, so
// the next keystroke still types into the search.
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
