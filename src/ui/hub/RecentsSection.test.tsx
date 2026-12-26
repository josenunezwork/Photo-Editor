// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RecentFileEntry } from '@/lib/recent/recentFiles';
import { useLibraryStore } from '@/state/libraryStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import type { RecentFileWork } from '@/ui/dialogs/recent/recentWork';
import { RECENT_WORK_COPY } from '@/ui/dialogs/recent/recentWorkCopy';
import { TooltipProvider } from '@/ui/primitives';
import { RecentsSection } from './RecentsSection';

const removeRecentFileMock = vi.fn<(id: string) => Promise<boolean>>();

vi.mock('@/state/removeRecentFile', () => ({
  removeRecentFile: (id: string) => removeRecentFileMock(id),
}));

function makeFileWork(id: string, name: string, under?: RecentFileWork['under']): RecentFileWork {
  const entry: RecentFileEntry = {
    id,
    name,
    kind: 'image',
    timestamp: Date.now(),
  };
  return { kind: 'file', id, name, at: entry.timestamp, entry, ...(under ? { under } : {}) };
}

function Host({
  initialWorks,
  showToast,
}: {
  initialWorks: RecentFileWork[];
  showToast: ReturnType<typeof vi.fn>;
}) {
  const [works, setWorks] = useState(initialWorks);
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions({ showToast } as unknown as CanvasActions);
    return () => setActions(null);
  }, [setActions, showToast]);
  useEffect(() => {
    const original = removeRecentFileMock.getMockImplementation();
    if (!original) return;
    removeRecentFileMock.mockImplementation(async (id: string) => {
      const ok = await original(id);
      if (ok) setWorks((current) => current.filter((item) => item.id !== id));
      return ok;
    });
  }, []);
  return (
    <RecentsSection
      onOpenFilePicker={vi.fn()}
      onOpenRecent={vi.fn()}
      onShowTab={vi.fn()}
      recentAssets={{}}
      works={works}
    />
  );
}

function renderRecents(initialWorks: RecentFileWork[], showToast = vi.fn()) {
  useLibraryStore.setState({ hydrationStatus: 'ready', projects: [] });
  return {
    showToast,
    ...render(
      <TooltipProvider>
        <CanvasActionsProvider>
          <Host initialWorks={initialWorks} showToast={showToast} />
        </CanvasActionsProvider>
      </TooltipProvider>,
    ),
  };
}

afterEach(() => {
  cleanup();
  removeRecentFileMock.mockReset();
  useLibraryStore.setState({ hydrationStatus: 'ready', projects: [] });
});

describe('RecentsSection card removal', () => {
  it('moves keyboard focus to the next card and then the empty-state button instead of body', async () => {
    removeRecentFileMock.mockImplementation(async () => true);
    renderRecents([makeFileWork('r1', 'first.jpg'), makeFileWork('r2', 'second.jpg')]);

    const firstRemove = screen.getByRole('button', { name: RECENT_WORK_COPY.removeLabel('first.jpg') });
    firstRemove.focus();
    fireEvent.click(firstRemove);

    await waitFor(() => expect(screen.queryByRole('button', { name: RECENT_WORK_COPY.removeLabel('first.jpg') })).toBeNull());
    const secondCard = document.querySelector<HTMLElement>('[data-recent-card="r2"]');
    expect(document.activeElement).toBe(secondCard);

    const secondRemove = screen.getByRole('button', { name: RECENT_WORK_COPY.removeLabel('second.jpg') });
    secondRemove.focus();
    fireEvent.click(secondRemove);

    const openEmpty = await screen.findByRole('button', { name: RECENT_WORK_COPY.startAction });
    await waitFor(() => expect(document.activeElement).toBe(openEmpty));
  });

  it('guards in-flight removal against double-clicks and toasts when removal fails', async () => {
    let resolveRemove!: (value: boolean) => void;
    removeRecentFileMock.mockImplementation(() => new Promise<boolean>((resolve) => {
      resolveRemove = resolve;
    }));
    const { showToast } = renderRecents([makeFileWork('r1', 'broken.jpg')]);

    const removeButton = screen.getByRole('button', { name: RECENT_WORK_COPY.removeLabel('broken.jpg') });
    fireEvent.click(removeButton);
    fireEvent.click(removeButton);

    await waitFor(() => expect(removeRecentFileMock).toHaveBeenCalledTimes(1));
    expect(removeButton.getAttribute('aria-disabled')).toBe('true');
    resolveRemove(false);

    await waitFor(() => expect(showToast).toHaveBeenCalledWith(RECENT_WORK_COPY.removeFailed('broken.jpg'), 'error'));
    await waitFor(() => expect(removeButton.getAttribute('aria-disabled')).toBeNull());
  });

  it('keeps Remove available on a file card that also has an under link', () => {
    const under = makeFileWork('orig', 'original.jpg');
    renderRecents([makeFileWork('r1', 'edited.gates', under)]);

    expect(screen.getByRole('button', { name: `${RECENT_WORK_COPY.openOriginal}: edited.gates` })).toBeTruthy();
    expect(screen.getByRole('button', { name: RECENT_WORK_COPY.removeLabel('edited.gates') })).toBeTruthy();
  });
});
