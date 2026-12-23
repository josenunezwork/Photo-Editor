// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SpotCheckCounts } from './SpotCheckCounts';
import type { SpotCheckView } from './spotCheckTally';

const view = (over: Partial<SpotCheckView> = {}): SpotCheckView => ({
  spot: { opened: 13, changed: 1 }, others: { opened: 0, changed: 0 }, mayBound: false, foundLater: 0,
  changedResultIds: [], lookedResultIds: new Set(), checkedResultIds: new Set(), ...over,
});

afterEach(cleanup);

describe('SpotCheckCounts', () => {
  it('draws the spot-check line and the restart line', () => {
    render(<SpotCheckCounts counts={{ view: view(), unreadable: false }} />);
    expect(screen.getByText('You opened 13. You changed 1.')).toBeTruthy();
    expect(screen.getByText('The count starts again when the look changes.')).toBeTruthy();
  });

  it('hides the other-results line at 0 opened and shows its own numbers otherwise', () => {
    const { rerender } = render(<SpotCheckCounts counts={{ view: view(), unreadable: false }} />);
    expect(screen.queryByText(/Other results you opened/)).toBeNull();
    rerender(<SpotCheckCounts counts={{ view: view({ others: { opened: 4, changed: 0 } }), unreadable: false }} />);
    expect(screen.getByText('Other results you opened: 4. Changed: 0.')).toBeTruthy();
    expect(screen.queryByText(/17/)).toBeNull();
  });

  it('says nothing is opened yet when no spot check was opened', () => {
    render(<SpotCheckCounts counts={{ view: view({ spot: { opened: 0, changed: 0 } }), unreadable: false }} />);
    expect(screen.getByText('You have not opened any yet.')).toBeTruthy();
    expect(screen.getByText('The count starts again when the look changes.')).toBeTruthy();
  });

  it('shows only the unavailable sentence when the record could not be read', () => {
    const { container } = render(<SpotCheckCounts counts={{ view: null, unreadable: true }} />);
    expect(container.textContent).toBe('Counts are not available at the moment.');
  });

  it('holds its place with one 16 px waiting line and no words while the counts are loading', () => {
    const { container, rerender } = render(<SpotCheckCounts counts={{ view: null, unreadable: false }} />);
    expect(container.textContent).toBe('');
    expect(container.querySelector('[data-spot-check-counts]')?.getAttribute('data-spot-check-counts')).toBe('loading');
    const sheens = container.querySelectorAll('[data-skeleton-sheen]');
    expect(sheens).toHaveLength(1);
    // The sheen fills its parent, which must clip it: one text line tall.
    expect(sheens[0]!.parentElement!.className.split(' ')).toEqual(expect.arrayContaining(['relative', 'h-4', 'overflow-hidden']));
    rerender(<SpotCheckCounts counts={{ view: view(), unreadable: false }} />);
    expect(container.querySelector('[data-skeleton-sheen]')).toBeNull();
    expect(container.querySelector('[data-spot-check-counts]')?.getAttribute('data-spot-check-counts')).toBe('ready');
  });

  it('shows the bound sentence only when allowed, and found-later only when there is one', () => {
    const { rerender } = render(<SpotCheckCounts counts={{ view: view({ spot: { opened: 60, changed: 0 } }), unreadable: false }} />);
    expect(screen.queryByText(/fewer than 3/)).toBeNull();
    expect(screen.queryByText(/Found later/)).toBeNull();
    rerender(<SpotCheckCounts counts={{ view: view({ spot: { opened: 60, changed: 0 }, mayBound: true, foundLater: 2 }), unreadable: false }} />);
    expect(screen.getByText('None changed in 60, which points to fewer than 3 in 60.')).toBeTruthy();
    expect(screen.getByText('Found later: 2.')).toBeTruthy();
  });
});
