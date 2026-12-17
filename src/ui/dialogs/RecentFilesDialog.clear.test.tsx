// @vitest-environment jsdom
//
// Clear Recent only asks to clear (the menu bar opens a confirm). A reopen
// failure and focus must survive a cancelled confirm; only an actual clear,
// seen as the entries going empty, retires the failure and moves focus.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { recentAssetId } from '@/lib/library/libraryDb';
import type { RecentFileEntry } from '@/lib/recent/recent';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';

import { RecentFilesDialog } from './RecentFilesDialog';
import { recentFileReopenAction, recentFileReopenMessage } from './recentFileReopenCopy';

vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  ensureReadPermission: vi.fn(async () => false),
  supportsFileSystemAccess: () => true,
}));

const entry: RecentFileEntry = { id: 'recent-1', kind: 'image', name: 'Beach.jpg', timestamp: 1_600_000_000_000 };
const refused = recentFileReopenMessage(entry.name, 'access-refused');
const retryLabel = recentFileReopenAction(entry.name, true).ariaLabel;

afterEach(cleanup);

beforeEach(() => {
  const handle = { kind: 'file', name: entry.name } as unknown as FileSystemFileHandle;
  useLibraryStore.setState({
    hydrated: true,
    recentAssets: {
      [recentAssetId(entry.name, entry.kind)]: { handle } as never,
    },
  });
});

function dialog(entries: RecentFileEntry[], onClear: () => void) {
  return (
    <TooltipProvider>
      <RecentFilesDialog
        entries={entries}
        onClear={onClear}
        onOpenChange={vi.fn()}
        onOpenFile={vi.fn()}
        onPickFile={vi.fn()}
        open
      />
    </TooltipProvider>
  );
}

async function renderWithFailure(onClear: () => void) {
  const view = render(dialog([entry], onClear));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Reopen/u }));
  });
  expect(screen.getByRole('status').textContent).toBe(refused);
  return view;
}

describe('Clear Recent keeps a reopen failure until the list is actually cleared', () => {
  it('keeps the failure and Retry after Clear Recent while entries are unchanged', async () => {
    const onClear = vi.fn();
    await renderWithFailure(onClear);
    const clear = screen.getByRole('button', { name: 'Clear Recent' });
    clear.focus();
    fireEvent.click(clear);

    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toBe(refused);
    expect(screen.getByRole('button', { name: retryLabel })).toBeTruthy();
    expect(document.activeElement).toBe(clear);
  });

  it('clears the presentation and focuses Open… when entries drop to none', async () => {
    const onClear = vi.fn();
    const view = await renderWithFailure(onClear);
    fireEvent.click(screen.getByRole('button', { name: 'Clear Recent' }));
    view.rerender(dialog([], onClear));

    expect(screen.queryByText(refused)).toBeNull();
    expect(screen.queryByRole('button', { name: retryLabel })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open…' }));
  });
});
