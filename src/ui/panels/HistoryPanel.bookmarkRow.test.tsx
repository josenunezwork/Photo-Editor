// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HistoryBookmarkRow, HistoryRow } from './HistoryPanel';
import { historyBookmarkReturnReviewLabel } from './historyBookmarkReturnReviewCopy';
import {
  historyBookmarkDeleteLabel,
  historyBookmarkRenameLabel,
  historySnapshotRevealLabel,
} from './historyPanelCopy';
import type { ResolvedHistoryBookmark } from '@/lib/history/historyBookmarks';
import { TooltipProvider } from '@/ui/primitives';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const bookmark = {
  createdAt: 1,
  entryIndex: 1,
  id: 'bm-1',
  name: 'Sky tone',
  targetLabel: 'Paint stroke',
} as unknown as ResolvedHistoryBookmark;

function renderBookmarkRow() {
  const handlers = {
    onDelete: vi.fn(),
    onJump: vi.fn(),
    onRename: vi.fn(),
    onReveal: vi.fn(),
    onReview: vi.fn(),
  };
  render(
    <TooltipProvider>
      <ul>
        <HistoryBookmarkRow bookmark={bookmark} current={false} {...handlers} />
      </ul>
    </TooltipProvider>,
  );
  return handlers;
}

describe('HistoryBookmarkRow keeps every action on one line', () => {
  it('renders reveal and review as named icon buttons inside the one row, reachable by Tab', async () => {
    const user = userEvent.setup();
    const handlers = renderBookmarkRow();
    const item = screen.getByRole('listitem');

    expect(item.className).not.toContain('flex-wrap');
    const buttons = Array.from(item.querySelectorAll('button'));
    expect(buttons).toHaveLength(5);
    // No action takes a line of its own any more.
    for (const button of buttons) expect(button.className).not.toMatch(/\bw-full\b/);
    expect(item.textContent).not.toContain('Show State in Timeline');
    expect(item.textContent).not.toContain('Review Return');

    const reveal = screen.getByRole('button', { name: historySnapshotRevealLabel('Sky tone') });
    const review = screen.getByRole('button', { name: historyBookmarkReturnReviewLabel('Sky tone') });
    expect(reveal.getAttribute('data-history-snapshot-reveal-id')).toBe('bm-1');

    await user.tab();
    expect(document.activeElement?.getAttribute('data-history-snapshot-id')).toBe('bm-1');
    await user.tab();
    expect(document.activeElement).toBe(reveal);
    await user.tab();
    expect(document.activeElement).toBe(review);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: historyBookmarkRenameLabel('Sky tone') }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: historyBookmarkDeleteLabel('Sky tone') }));

    await user.click(reveal);
    expect(handlers.onReveal).toHaveBeenCalledWith(bookmark, expect.anything());
    await user.click(review);
    expect(handlers.onReview).toHaveBeenCalledWith(bookmark, review);
  });

  it('keeps the IME guard: Enter that confirms a composition does not press reveal or review', () => {
    renderBookmarkRow();
    for (const name of [historySnapshotRevealLabel('Sky tone'), historyBookmarkReturnReviewLabel('Sky tone')]) {
      const button = screen.getByRole('button', { name });
      const composing = fireEvent.keyDown(button, { key: 'Enter', keyCode: 229 });
      expect(composing, name).toBe(false);
      const plain = fireEvent.keyDown(button, { key: 'Enter', keyCode: 13 });
      expect(plain, name).toBe(true);
    }
  });
});

function renderTimelineRow(index: number, currentIndex: number) {
  render(
    <TooltipProvider>
      <HistoryRow
        annotation={null}
        command={null}
        currentIndex={currentIndex}
        focusable
        index={index}
        label="Brush stroke"
        onFocus={() => undefined}
        onJump={() => undefined}
        onKeyDown={() => undefined}
        onPreview={() => undefined}
        onPreviewClear={() => undefined}
        onRequestThumbnail={() => undefined}
        thumbnail={null}
        thumbnailKey="row"
        thumbnailStatus="placeholder"
      />
    </TooltipProvider>,
  );
  return screen.getByRole('option');
}

describe('HistoryRow phase badge', () => {
  it('shows no visible Undo pill on a past row, while its name still starts with the action', () => {
    const row = renderTimelineRow(0, 2);
    expect(row.textContent).not.toMatch(/Undo/);
    expect(row.getAttribute('aria-label')).toMatch(/^Undo to this state: Brush stroke/);
  });

  it('marks a redo row with an icon whose word is only for screen readers', () => {
    const row = renderTimelineRow(3, 1);
    const badge = row.querySelector('[data-history-phase-badge="future"]');
    expect(badge).not.toBeNull();
    expect(badge!.querySelector('svg')).not.toBeNull();
    const word = Array.from(badge!.querySelectorAll('span')).find(span => span.textContent === 'Redo');
    expect(word?.className).toContain('sr-only');
  });

  it('keeps the Current pill on the current row', () => {
    const row = renderTimelineRow(1, 1);
    expect(row.textContent).toContain('Current');
  });
});
