// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  commandPaletteEmptyState,
  commandPaletteQueryInsight,
  rankPaletteCommands,
  type PaletteCommand,
} from '@/lib/command/commandPalette';
import { TooltipProvider } from '@/ui/primitives';

import { CommandPalette } from './CommandPalette';

// The settle in `CommandPalette.tsx`. Kept as a local number so the test pins the
// boundary (nothing at 349 ms, one sentence at 350 ms) rather than importing the
// constant it is checking.
const SETTLE_MS = 350;

const COMMANDS: PaletteCommand[] = [
  { enabled: true, group: 'Layer', id: 'layer.merge-down', run: vi.fn(), title: 'Merge Layer Down' },
  { enabled: true, group: 'Layer', id: 'layer.duplicate', run: vi.fn(), title: 'Duplicate Layer' },
  {
    disabledReason: 'Select an unlocked raster layer first',
    enabled: false,
    group: 'Layer',
    id: 'layer.delete',
    run: vi.fn(),
    title: 'Delete Layer',
  },
  { enabled: true, group: 'File', id: 'file.open-layered', run: vi.fn(), title: 'Open Layered Sample' },
  // A second File row: a group earns a filter chip only with two or more results.
  { enabled: true, group: 'File', id: 'file.save-layered', run: vi.fn(), title: 'Save Layered Copy' },
];

function renderPalette() {
  return render(
    <TooltipProvider>
      <CommandPalette
        commands={COMMANDS}
        contextualSuggestions={[]}
        experienceMode="pro"
        hasDocument
        isFreshBlankCanvas={false}
        onOpenChange={vi.fn()}
        open
      />
    </TooltipProvider>,
  );
}

function announcementRegion(): HTMLElement {
  const region = document.querySelector<HTMLElement>('[data-command-palette-announcement]');

  if (!region) {
    throw new Error('command palette announcement region is missing');
  }

  return region;
}

function typeQuery(value: string): void {
  fireEvent.change(screen.getByRole('combobox'), { target: { value } });
}

function settle(ms = SETTLE_MS): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

// The sentence the live region speaks, rebuilt from the same library the component
// calls — the test never quotes it. Sighted readers see the "All N" chip instead.
function visibleSummary(query: string, group?: string): string {
  const ranked = rankPaletteCommands(COMMANDS, query, 60, []);
  const scoped = group ? ranked.filter((match) => match.command.group === group) : ranked;
  const insight = commandPaletteQueryInsight(scoped, query);

  if (!insight) {
    throw new Error('expected a query insight for ' + query);
  }

  return insight.resultSummary;
}

beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('CommandPalette result announcements', () => {
  it('exposes one polite atomic status region beside the combobox', () => {
    renderPalette();

    const region = announcementRegion();

    expect(region.getAttribute('role')).toBe('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.getAttribute('aria-atomic')).toBe('true');
    expect(region.className).toContain('sr-only');
  });

  it('announces nothing while the palette has no query', () => {
    renderPalette();

    settle(2000);

    expect(announcementRegion().textContent).toBe('');
  });

  it('announces the settled result state once per typing burst, never the states it passed through', () => {
    renderPalette();

    // Three distinct result states in one burst: a multi-result search, a
    // no-match, and a single result. Only the last one may ever be spoken.
    typeQuery('layer');
    settle(200);
    expect(announcementRegion().textContent).toBe('');

    typeQuery('zzqqxx');
    settle(200);
    expect(announcementRegion().textContent).toBe('');

    typeQuery('open');
    settle(SETTLE_MS - 1);
    expect(announcementRegion().textContent).toBe('');

    settle(1);
    expect(announcementRegion().textContent).toBe(visibleSummary('open'));
  });

  it('announces the no-match title when the query narrows to nothing', () => {
    renderPalette();

    typeQuery('zzqqxx');
    settle();

    expect(announcementRegion().textContent).toBe(commandPaletteEmptyState('zzqqxx', 'pro')?.title);
  });

  it('names the group a filter chip narrowed the results to', () => {
    renderPalette();

    typeQuery('layer');
    settle();

    const unscoped = visibleSummary('layer');

    expect(announcementRegion().textContent).toBe(unscoped);

    const chip = document.querySelector<HTMLButtonElement>('[data-command-palette-filter-chip="Layer"]');

    expect(chip).not.toBeNull();
    fireEvent.click(chip as HTMLButtonElement);
    settle();

    const announced = announcementRegion().textContent ?? '';

    expect(announced).not.toBe(unscoped);
    expect(announced.startsWith('Layer')).toBe(true);
    expect(announced.endsWith(visibleSummary('layer', 'Layer'))).toBe(true);
  });
});
