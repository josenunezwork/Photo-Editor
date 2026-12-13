// @vitest-environment jsdom
//
// UX13 C3: the finder explained its keys in a 24-word sentence above the list.
// The keys now sit in one short visible line, and the full sentence is the
// search field's accessible description, so a screen reader still hears every
// key and no fact is dropped.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { TooltipProvider } from '@/ui/primitives';

import { DocumentNavigator } from './DocumentNavigator';
import { DOCUMENT_NAVIGATOR_COPY as copy } from './documentNavigatorCopy';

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

  it('shows the keys in one short line and keeps the full sentence as the field description', async () => {
    render(<TooltipProvider><DocumentNavigator activeTabId="a" busy={false} onActivate={vi.fn(async () => true)} open showTrigger={false} tabs={[tab]} /></TooltipProvider>);

    const search = await screen.findByRole('combobox', { name: copy.search });
    const description = document.getElementById(search.getAttribute('aria-describedby') ?? '');

    expect(description?.textContent).toBe(copy.keyboardHint);
    expect(description?.className).toContain('sr-only');
    // One line a person reads, not a second copy a screen reader hears.
    const short = screen.getByText(copy.keyboardHintShort);
    expect(short.getAttribute('aria-hidden')).toBe('true');
    expect(copy.keyboardHintShort.split(/\s+/u).length).toBeLessThanOrEqual(12);
    // The long sentence is printed nowhere a person reads it.
    expect(screen.getAllByText(copy.keyboardHint)).toEqual([description]);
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
