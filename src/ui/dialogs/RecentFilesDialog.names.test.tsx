// @vitest-environment jsdom
//
// Open Recent names one action, choosing a file again, with one verb. The
// dialog once said "Pick", "Pick Again" and "re-pick" for it.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { RecentFilesDialog } from './RecentFilesDialog';
import { recentFileReopenCopy, recentFileReopenMessage, recentFilePickAgainLabel } from './recentFileReopenCopy';

afterEach(cleanup);

function renderDialog(entries: Parameters<typeof RecentFilesDialog>[0]['entries']): void {
  render(
    <TooltipProvider>
      <RecentFilesDialog
        entries={entries}
        onClear={vi.fn()}
        onOpenChange={vi.fn()}
        onOpenFile={vi.fn()}
        onPickFile={vi.fn()}
        open
      />
    </TooltipProvider>,
  );
}

function visibleWords(): string {
  const labels = Array.from(document.body.querySelectorAll('[aria-label]')).map((node) => node.getAttribute('aria-label') ?? '');
  return [document.body.textContent ?? '', ...labels].join('\n');
}

describe('Open Recent names choosing a file again with one verb', () => {
  it('has no "pick" anywhere in the dialog with entries', () => {
    renderDialog([{ id: 'recent-1', kind: 'image', name: 'Beach.jpg', timestamp: 1_600_000_000_000 }]);
    const words = visibleWords();
    expect(words).toContain('Choose…');
    expect(words).toContain('Choose “Beach.jpg” again');
    expect(words).not.toMatch(/pick/iu);
  });

  it('has no "pick" in the empty state', () => {
    renderDialog([]);
    const words = visibleWords();
    expect(words).toContain('Photos and projects you open, save or export appear here.');
    expect(words).not.toMatch(/pick/iu);
  });

  it('has no "pick" in the reopening copy', () => {
    const phases = ['permission', 'reading', 'opening', 'access-refused', 'access-failed', 'read-failed', 'open-unconfirmed'] as const;
    const all = [
      ...Object.values(recentFileReopenCopy),
      recentFilePickAgainLabel('a.jpg'),
      ...phases.map((phase) => recentFileReopenMessage('a.jpg', phase)),
    ].join('\n');
    expect(all).toContain('Choose Again…');
    expect(all).not.toMatch(/pick|remembered/iu);
  });
});
