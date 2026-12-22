// @vitest-environment jsdom
//
// Open Documents key help and empty-count copy:
// - The keys appear once as a single short visible line that also serves as
//   the search field's accessible description (no second sr-only copy).
// - When no documents are open, the count line says "No open documents" once
//   (never "0 documents shown of 0", and not echoed a second time in status).
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { TooltipProvider } from '@/ui/primitives';

import { DocumentNavigator } from './DocumentNavigator';
import { DOCUMENT_NAVIGATOR_COPY as copy } from './documentNavigatorCopy';
import { passTime, skippableClock } from '@/test/skippableClock';

vi.stubGlobal('ResizeObserver', class {
  disconnect() {}
  observe() {}
  unobserve() {}
});

// The finder scrolls its inspected row into view; jsdom has no layout to scroll.
Element.prototype.scrollIntoView = () => undefined;

afterEach(cleanup);

const tab: DocumentTabSummary = { id: 'a', kind: 'document', title: 'Layered sample project', dirty: true, memoryBytes: 1024 };

describe('Open Documents key help', () => {
  it('keeps focus on Review Tabs to Close while a switch is busy and says why it waits', async () => {
    const onReview = vi.fn();
    const props = { activeTabId: 'a', onActivate: vi.fn(async () => true), onReviewTabsToClose: onReview, open: true, showTrigger: false, tabs: [tab] };
    const { rerender } = render(<TooltipProvider><DocumentNavigator busy={false} {...props} /></TooltipProvider>);
    const review = await screen.findByRole('button', { name: copy.reviewTabsToClose });
    expect(review.getAttribute('aria-disabled')).toBeNull();
    act(() => review.focus());
    rerender(<TooltipProvider><DocumentNavigator busy {...props} /></TooltipProvider>);
    expect(document.activeElement).toBe(review);
    expect(review.getAttribute('aria-disabled')).toBe('true');
    expect((review as HTMLButtonElement).disabled).toBe(false);
    const reason = document.getElementById(review.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toBe(copy.reviewTabsWaiting);
    act(() => review.click());
    expect(onReview).not.toHaveBeenCalled();
  });

  it('says Review Tabs to Close needs an open document', async () => {
    const onReview = vi.fn();
    render(<TooltipProvider><DocumentNavigator activeTabId={null} busy={false} onActivate={vi.fn(async () => true)} onReviewTabsToClose={onReview} open showTrigger={false} tabs={[]} /></TooltipProvider>);
    const review = await screen.findByRole('button', { name: copy.reviewTabsToClose });
    expect(review.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(review.getAttribute('aria-describedby') ?? '')?.textContent).toBe(copy.reviewTabsNoDocuments);
    act(() => review.click());
    expect(onReview).not.toHaveBeenCalled();
  });

  it('retires a pending activation on close and starts the next visit with fresh filters', async () => {
    const user = userEvent.setup();
    let current = () => false;
    let finish = (_value: boolean) => {};
    const onActivate = vi.fn((_tabId: string, isCurrent: () => boolean) => {
      current = isCurrent;
      return new Promise<boolean>(resolve => { finish = resolve; });
    });
    render(<TooltipProvider><DocumentNavigator activeTabId="a" busy={false} onActivate={onActivate} tabs={[tab]} /></TooltipProvider>);
    await user.click(screen.getByRole('button', { name: copy.open }));
    const search = await screen.findByRole('combobox', { name: copy.search });
    await user.type(search, 'Layered');
    await user.click(screen.getByRole('option'));
    expect(current()).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(current()).toBe(false);
    await act(async () => finish(true));
    await user.click(screen.getByRole('button', { name: copy.open }));
    const freshSearch = await screen.findByRole('combobox', { name: copy.search });
    expect((freshSearch as HTMLInputElement).value).toBe('');
  });

  it('shows the keys once as both the visible line and the search field description', async () => {
    render(<TooltipProvider><DocumentNavigator activeTabId="a" busy={false} onActivate={vi.fn(async () => true)} open showTrigger={false} tabs={[tab]} /></TooltipProvider>);

    const search = await screen.findByRole('combobox', { name: copy.search });
    const description = document.getElementById(search.getAttribute('aria-describedby') ?? '');

    const short = screen.getByText(copy.keyboardHintShort);
    expect(description).toBe(short);
    expect(short.getAttribute('aria-hidden')).toBeNull();
    expect(short.className).not.toContain('sr-only');
    expect(screen.getAllByText(copy.keyboardHintShort)).toHaveLength(1);
    expect(screen.queryByText(copy.keyboardHint)).toBeNull();
    expect(copy.keyboardHintShort.split(/\s+/u).length).toBeLessThanOrEqual(12);
  });

  it('puts the count in the header, filters with All and Unsaved, and closes from the filled Done in the footer', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<TooltipProvider><DocumentNavigator activeTabId="a" busy={false} onActivate={vi.fn(async () => true)} onOpenChange={onOpenChange} open
      onReviewRecovery={vi.fn()} onReviewTabsToClose={vi.fn()} showTrigger={false} tabs={[tab, { ...tab, id: 'b', title: 'Clean one', dirty: false }]} /></TooltipProvider>);

    await screen.findByRole('combobox', { name: copy.search });
    expect(screen.getByText(copy.resultCount(2, 2, 1, false))).toBeTruthy();
    expect(screen.getByRole('radio', { name: copy.filterAll }).getAttribute('data-state')).toBe('on');
    await user.click(screen.getByRole('radio', { name: copy.unsaved }));
    expect(screen.getAllByRole('option')).toHaveLength(1);
    const done = screen.getByRole('button', { name: copy.done });
    expect(done.className).toMatch(/bg-action/u);
    expect(screen.getByRole('button', { name: copy.reviewTabsToClose }).className).not.toMatch(/bg-action/u);
    expect(screen.getByRole('button', { name: copy.reviewTabsToClose }).textContent).not.toContain('...');
    await user.click(done);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows "No open documents" once and omits "0 documents shown" when no documents are open', async () => {
    skippableClock();
    render(<TooltipProvider><DocumentNavigator activeTabId={null} busy={false} onActivate={vi.fn(async () => true)} open showTrigger={false} tabs={[]} /></TooltipProvider>);

    await screen.findByRole('combobox', { name: copy.search });
    // Wait past ANNOUNCEMENT_SETTLE_MS (350 ms) to verify the status live region does not repeat the count.
    await act(async () => {
      await passTime(400);
    });

    expect(screen.getAllByText('No open documents')).toHaveLength(1);
    expect(screen.queryByText(/0 documents shown/i)).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.getAllByText(copy.keyboardHintShort)).toHaveLength(1);
    expect(screen.queryByText(copy.keyboardHint)).toBeNull();
  });

  it('keeps the filtered count when documents are open and still announces lost selection if the last document closes', async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn(async () => true);
    const { rerender } = render(<TooltipProvider><DocumentNavigator activeTabId="a" busy={false} onActivate={onActivate} open showTrigger={false} tabs={[tab]} /></TooltipProvider>);

    const search = await screen.findByRole('combobox', { name: copy.search });
    await user.type(search, 'no-such-document');

    expect(screen.getByText(copy.resultCount(0, 1, 1, true))).toBeTruthy();
    expect(screen.getByText(copy.empty)).toBeTruthy();
    expect(screen.queryByText('No open documents')).toBeNull();

    await user.clear(search);
    expect(screen.getByRole('option')).toBeTruthy();

    rerender(<TooltipProvider><DocumentNavigator activeTabId={null} busy={false} onActivate={onActivate} open showTrigger={false} tabs={[]} /></TooltipProvider>);

    expect(screen.getAllByText('No open documents')).toHaveLength(1);
    expect(screen.getByRole('status').textContent).toBe(copy.selectionLost);
  });

  it('spells the jump keys for one platform, never both at once', () => {
    const platform = vi.spyOn(navigator, 'platform', 'get');
    try {
      platform.mockReturnValue('MacIntel');
      expect(copy.keyboardHintShort).toBe('↑ ↓ inspect · Enter switch · ⌘Home/End first or last');
      expect(copy.keyboardHint).toContain('Command with Home or End');
      platform.mockReturnValue('Win32');
      expect(copy.keyboardHintShort).toBe('↑ ↓ inspect · Enter switch · Ctrl+Home/End first or last');
      expect(copy.keyboardHint).toContain('Ctrl with Home or End');
      for (const text of [copy.keyboardHint, copy.keyboardHintShort]) {
        expect(text).not.toMatch(/Ctrl or|Ctrl\/⌘/u);
      }
    } finally {
      platform.mockRestore();
    }
  });
});
