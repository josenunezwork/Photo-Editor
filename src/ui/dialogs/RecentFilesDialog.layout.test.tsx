// @vitest-environment jsdom
//
// Open Recent follows the dialogParts language: rich header tile + subtitle,
// borderless clickable list rows with full filename width and relative timestamps
// (full timestamp in tooltip), DialogEmptyState, and a pinned footer with a
// single filled primary action.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RecentFileEntry } from '@/lib/recent/recent';
import { TooltipProvider } from '@/ui/primitives';
import { BUTTON_DANGER_GHOST } from '@/ui/primitives/buttonStyles';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';

import { RecentFilesDialog } from './RecentFilesDialog';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const NOW = Date.UTC(2026, 11, 15, 18, 0, 0);

function renderDialog(
  entries: RecentFileEntry[],
  overrides: Partial<Parameters<typeof RecentFilesDialog>[0]> = {},
) {
  const onPickFile = vi.fn();
  const onClear = vi.fn();
  const onOpenChange = vi.fn();
  const onOpenFile = vi.fn().mockResolvedValue({ opened: true });
  render(
    <TooltipProvider>
      <RecentFilesDialog
        entries={entries}
        onClear={onClear}
        onOpenChange={onOpenChange}
        onOpenFile={onOpenFile}
        onPickFile={onPickFile}
        open
        {...overrides}
      />
    </TooltipProvider>,
  );
  return { onClear, onOpenChange, onOpenFile, onPickFile };
}

describe('RecentFilesDialog dialogParts redesign', () => {
  it('renders a rich header tile and subtitle without boxed overview or bg-input wells', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    renderDialog([
      { id: 'image:studio-ceramic-glaze-01.png', kind: 'image', name: 'studio-ceramic-glaze-01.png', timestamp: NOW - 2 * 60_000 },
      { id: 'project:studio-catalogue.gimpshop', kind: 'project', name: 'studio-catalogue.gimpshop', timestamp: NOW - 2 * 24 * 60 * 60_000 },
    ]);

    const dialog = screen.getByRole('dialog', { name: 'Open Recent' });
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(dialog.textContent).toContain('1 image and 1 project');

    // List container is borderless control-fill, not a recessed bg-input well.
    const list = dialog.querySelector('[data-recent-files-list="true"]');
    expect(list).not.toBeNull();
    expect(list?.className).toContain('bg-control-fill');
    expect(list?.className).not.toContain('bg-input');

    // No text smaller than 11 px inside the file list.
    expect(list?.innerHTML).not.toContain('text-[10px]');
  });

  it('makes each entry a full clickable list item with no nested buttons', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { onPickFile } = renderDialog([
      { id: 'image:studio-ceramic-glaze-01.png', kind: 'image', name: 'studio-ceramic-glaze-01.png', timestamp: NOW - 2 * 24 * 60 * 60_000 },
    ]);

    const row = document.body.querySelector<HTMLElement>('[data-recent-entry="image"]');
    const rowButton = row?.querySelector<HTMLButtonElement>('[data-recent-action="pick"]');
    expect(rowButton).not.toBeNull();
    expect(rowButton?.querySelectorAll('button').length).toBe(0);

    // Clicking the filename inside the row activates the row action.
    fireEvent.click(screen.getByText('studio-ceramic-glaze-01.png'));
    expect(onPickFile).toHaveBeenCalledTimes(1);

    // Clicking the relative time (wrapped in Tooltip) also activates the row.
    cleanup();
    const second = renderDialog([
      { id: 'image:studio-ceramic-glaze-01.png', kind: 'image', name: 'studio-ceramic-glaze-01.png', timestamp: NOW - 2 * 24 * 60 * 60_000 },
    ]);
    fireEvent.click(screen.getByText('2 days ago'));
    expect(second.onPickFile).toHaveBeenCalledTimes(1);
  });

  it('shows relative time on the row, keeps the full date in the time tooltip, and handles non-finite timestamps', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const twoDaysAgo = NOW - 2 * 24 * 60 * 60_000;
    renderDialog([
      { id: 'image:recent.png', kind: 'image', name: 'recent.png', timestamp: twoDaysAgo },
      { id: 'image:unknown.png', kind: 'image', name: 'unknown.png', timestamp: Number.NaN },
    ]);

    const timeEl = screen.getByText('2 days ago');
    expect(timeEl.tagName).toBe('TIME');
    expect(timeEl.getAttribute('datetime')).toBe(new Date(twoDaysAgo).toISOString());
    expect(screen.getByText('—')).toBeTruthy();

    // Hovering / focusing the time trigger reveals the full formatted timestamp tooltip.
    fireEvent.pointerMove(timeEl);
    fireEvent.focus(timeEl);
    const expectedFull = new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(twoDaysAgo));
    expect(document.body.textContent).toContain(expectedFull);
  });

  it('uses a filled primary Open… button and quiet Clear Recent link in the pinned footer', () => {
    renderDialog([
      { id: 'image:a.png', kind: 'image', name: 'a.png', timestamp: NOW },
    ]);

    const openBtn = screen.getByRole('button', { name: 'Open…' });
    expect(openBtn.className).toContain('bg-action');
    expect(openBtn.className).not.toContain('bg-accent-muted');

    const clearBtn = screen.getByRole('button', { name: 'Clear Recent' });
    expect(clearBtn.className).toContain('text-ai-error-raised');
    expect(clearBtn.className).not.toContain('bg-input');
    // The shared left-hand danger ghost: red words, red wash on hover, never an underline.
    expect(clearBtn.className).toBe(`${BUTTON_DANGER_GHOST} ${DIALOG_ACTION_HEIGHT_CLASS} mr-auto`);
    expect(clearBtn.className).not.toContain('underline');
  });

  it('renders DialogEmptyState without a dashed bg-input box when there are no recents', () => {
    renderDialog([]);
    const dialog = screen.getByRole('dialog', { name: 'Open Recent' });
    expect(dialog.textContent).toContain('No recent files yet');
    expect(dialog.textContent).toContain('Open an image or project and it will appear here.');
    expect(dialog.innerHTML).not.toContain('border-dashed');
    expect(dialog.innerHTML).not.toContain('bg-input');
  });

  it('does not nest an overflow-y-auto list inside the scrolling dialog body and pins search', () => {
    renderDialog([
      { id: 'image:a.png', kind: 'image', name: 'a.png', timestamp: NOW },
      { id: 'image:b.png', kind: 'image', name: 'b.png', timestamp: NOW - 60_000 },
    ]);
    const dialog = screen.getByRole('dialog', { name: 'Open Recent' });
    const list = dialog.querySelector<HTMLElement>('[data-recent-files-list="true"]');
    expect(list?.className ?? '').not.toContain('overflow-y-auto');
    expect(list?.className ?? '').not.toContain('max-h-');
    const scrollers = [...dialog.querySelectorAll<HTMLElement>('*')].filter((element) =>
      /(?:^|\s)(?:overflow-auto|overflow-y-auto)/u.test(element.className),
    );
    expect(scrollers).toHaveLength(1);
    const searchRow = screen.getByRole('searchbox', { name: 'Search recent files' }).closest('.sticky');
    expect(searchRow?.className ?? '').toContain('-top-4');
    expect(searchRow?.className ?? '').toContain('bg-elevated');
  });
});
