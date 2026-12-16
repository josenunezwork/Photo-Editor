// @vitest-environment jsdom
//
// Open Documents polish: "N open · M unsaved" subtitle ("N shown" only while filtered),
// one filled primary (Done), quiet Review actions.
import { cleanup, render, screen } from '@testing-library/react';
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
Element.prototype.scrollIntoView = () => undefined;

afterEach(cleanup);

const dirty: DocumentTabSummary = { id: 'a', kind: 'document', title: 'Poster draft', dirty: true, memoryBytes: 1 };
const clean: DocumentTabSummary = { ...dirty, id: 'b', title: 'Clean one', dirty: false };

describe('Open Documents polish', () => {
  it('formats the count line', () => {
    expect(copy.resultCount(2, 2, 1, false)).toBe('2 open · 1 unsaved');
    expect(copy.resultCount(2, 2, 0, false)).toBe('2 open');
    expect(copy.resultCount(1, 2, 1, true)).toBe('1 document shown');
  });

  it('shows open and unsaved counts, then the shown count only while filtered', async () => {
    const user = userEvent.setup();
    render(<TooltipProvider><DocumentNavigator activeTabId="a" busy={false} onActivate={vi.fn(async () => true)} onReviewRecovery={vi.fn()}
      onReviewTabsToClose={vi.fn()} open showTrigger={false} tabs={[dirty, clean]} /></TooltipProvider>);
    await screen.findByRole('combobox', { name: copy.search });
    expect(screen.getByText('2 open · 1 unsaved')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: copy.unsaved }));
    expect(screen.getByText('1 document shown')).toBeTruthy();
    expect(screen.queryByText('2 open · 1 unsaved')).toBeNull();
  });

  it('makes Done the only filled button', async () => {
    render(<TooltipProvider><DocumentNavigator activeTabId="a" busy={false} onActivate={vi.fn(async () => true)} onReviewRecovery={vi.fn()}
      onReviewTabsToClose={vi.fn()} open showTrigger={false} tabs={[dirty, clean]} /></TooltipProvider>);
    await screen.findByRole('combobox', { name: copy.search });
    const filled = screen.getAllByRole('button').filter((button) => /\bbg-action\b/u.test(button.className));
    expect(filled.map((button) => button.textContent)).toEqual([copy.done]);
  });
});
