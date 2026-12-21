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

describe('HistoryBookmarkRow keeps every action on one line without crushing the name', () => {
  it('collapses row actions into one More menu button reachable by Tab and invokes reveal, review, rename, and delete', async () => {
    const user = userEvent.setup();
    const handlers = renderBookmarkRow();
    const item = screen.getByRole('listitem');

    expect(item.className).not.toContain('flex-wrap');
    // Only two buttons on the row itself: the bookmark jump button and one More actions trigger.
    const buttons = Array.from(item.querySelectorAll('button'));
    expect(buttons).toHaveLength(2);
    for (const button of buttons) expect(button.className).not.toMatch(/\bw-full\b/);
    expect(item.textContent).not.toContain('Show State in Timeline');
    expect(item.textContent).not.toContain('Review Return');

    const more = screen.getByRole('button', { name: 'More actions for bookmark Sky tone' });
    expect(more.getAttribute('data-history-snapshot-reveal-id')).toBe('bm-1');

    await user.tab();
    expect(document.activeElement?.getAttribute('data-history-snapshot-id')).toBe('bm-1');
    await user.tab();
    expect(document.activeElement).toBe(more);

    await user.click(more);
    const reveal = await screen.findByRole('menuitem', { name: historySnapshotRevealLabel('Sky tone') });
    expect(screen.getByRole('menuitem', { name: historyBookmarkReturnReviewLabel('Sky tone') })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: historyBookmarkRenameLabel('Sky tone') })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: historyBookmarkDeleteLabel('Sky tone') })).toBeTruthy();

    await user.click(reveal);
    expect(handlers.onReveal).toHaveBeenCalledWith(bookmark, more);
    expect(document.activeElement).toBe(more);

    await user.click(more);
    await user.click(await screen.findByRole('menuitem', { name: historyBookmarkReturnReviewLabel('Sky tone') }));
    expect(handlers.onReview).toHaveBeenCalledWith(bookmark, more);

    await user.click(more);
    await user.click(await screen.findByRole('menuitem', { name: historyBookmarkRenameLabel('Sky tone') }));
    expect(handlers.onRename).toHaveBeenCalledWith(bookmark);

    await user.click(more);
    await user.click(await screen.findByRole('menuitem', { name: historyBookmarkDeleteLabel('Sky tone') }));
    expect(handlers.onDelete).toHaveBeenCalledWith(bookmark);
  });

  it('keeps the IME guard on the actions trigger and every bookmark menu item', async () => {
    const handlers = renderBookmarkRow();
    const more = screen.getByRole('button', { name: 'More actions for bookmark Sky tone' });
    // Composing Enter or Space must not open the actions menu.
    expect(fireEvent.keyDown(more, { key: 'Enter', keyCode: 229 })).toBe(false);
    expect(fireEvent.keyDown(more, { key: ' ', keyCode: 229 })).toBe(false);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    // Plain Enter opens the menu (Radix consumes Enter via preventDefault).
    fireEvent.keyDown(more, { key: 'Enter', keyCode: 13 });
    expect(more.getAttribute('aria-expanded')).toBe('true');

    for (const name of [
      historySnapshotRevealLabel('Sky tone'),
      historyBookmarkReturnReviewLabel('Sky tone'),
      historyBookmarkRenameLabel('Sky tone'),
      historyBookmarkDeleteLabel('Sky tone'),
    ]) {
      const item = await screen.findByRole('menuitem', { name });
      item.focus();
      expect(fireEvent.keyDown(item, { key: 'Enter', keyCode: 229 }), `${name} Enter`).toBe(false);
      expect(more.getAttribute('aria-expanded'), `${name} stays open after composing Enter`).toBe('true');
      expect(fireEvent.keyDown(item, { key: ' ', keyCode: 229 }), `${name} Space`).toBe(false);
      expect(more.getAttribute('aria-expanded'), `${name} stays open after composing Space`).toBe('true');
    }
    expect(handlers.onReveal).not.toHaveBeenCalled();
    expect(handlers.onReview).not.toHaveBeenCalled();
    expect(handlers.onRename).not.toHaveBeenCalled();
    expect(handlers.onDelete).not.toHaveBeenCalled();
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

  it('marks the current row once for the eye (wash, bar, bold) and keeps the word for screen readers only', () => {
    const row = renderTimelineRow(1, 1);
    expect(row.textContent).toContain('Current');
    const badge = row.querySelector('[data-history-phase-badge="current"]');
    expect(badge).not.toBeNull();
    // No check-circle glyph at the right edge: it cost the label 22px.
    expect(badge!.querySelector('svg')).toBeNull();
    expect(badge!.querySelector('.sr-only')?.textContent).toBe('Current');
    expect(row.querySelector('[data-history-current-bar]')).not.toBeNull();
  });
});
