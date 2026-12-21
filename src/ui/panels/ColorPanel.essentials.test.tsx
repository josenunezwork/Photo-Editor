// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { colorContrastReadoutMeta, colorContrastSummary } from '@/lib/color/colorContrast';
import { recentColorsEmptyState } from '@/lib/recent/recentColors';
import { savedPaletteEmptyState, SAVED_PALETTE_UNDO_COPY } from '@/lib/shell/savedColors';
import { colorChannelInputMeta, colorHexInputMeta, colorSwatchSelectMeta } from '@/lib/shell/toolbarColors';
import type { ExperienceMode } from '@/lib/shell/experienceMode';
import type { PickedColorReadout } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { ColorPanel } from './ColorPanel';
import { CAPTURED_COLOR_COMPARISON_LAUNCHER_COPY } from './color/capturedColorComparisonLauncherCopy';
import { COLOR_PANEL_MORE_COPY as MORE, colorPanelMoreSummary } from './color/colorPanelMoreCopy';
import { COLOR_PANEL_MORE_STORAGE_KEY, loadColorPanelMoreOpen, saveColorPanelMoreOpen } from './color/colorPanelMoreState';

const FOREGROUND = '#336699';
const BACKGROUND = '#abcdef';
const PICK: PickedColorReadout = { hex: '#123456', sampleSize: 1, source: 'merged', target: 'foreground', x: 4, y: 5 };

function setMode(experienceMode: ExperienceMode): void {
  useEditorStore.setState({
    activeEssentialPanel: 'color',
    backgroundColor: BACKGROUND,
    collapsedPanels: { ...useEditorStore.getState().collapsedPanels, color: false },
    document: null,
    experienceMode,
    foregroundColor: FOREGROUND,
    hubOpen: false,
    lastPickedColor: null,
    lastPickedColorContext: null,
    pinnedColorSamplers: [],
    recentColors: [],
    savedColors: [],
    savedPaletteUndo: null,
    showPanels: true,
    zenMode: false,
  });
}

function renderPanel(): void {
  render(<CanvasActionsProvider><TooltipProvider><ColorPanel /></TooltipProvider></CanvasActionsProvider>);
}

function moreButton(): HTMLElement {
  return screen.getByRole('button', { name: MORE.label });
}

const redField = () => screen.queryByRole('spinbutton', { name: colorChannelInputMeta('foreground', 'r').ariaLabel });
const hueField = () => screen.queryByRole('spinbutton', { name: colorChannelInputMeta('foreground', 'h').ariaLabel });
const contrastGroup = () => {
  const summary = colorContrastSummary(FOREGROUND, BACKGROUND);
  return screen.queryByRole('group', { name: colorContrastReadoutMeta(FOREGROUND, BACKGROUND, summary.ratioText, summary.rating).ariaLabel });
};
const compareButton = () => screen.queryByRole('button', { name: CAPTURED_COLOR_COMPARISON_LAUNCHER_COPY.launch });
const pinnedSection = () => document.getElementById('color-panel-pinned-readouts-heading');
const savedEmptyTitle = () => screen.queryByText(savedPaletteEmptyState(FOREGROUND).title);

beforeEach(() => {
  localStorage.removeItem(COLOR_PANEL_MORE_STORAGE_KEY);
  setMode('essentials');
});

afterEach(() => {
  cleanup();
  localStorage.removeItem(COLOR_PANEL_MORE_STORAGE_KEY);
  setMode('pro');
  vi.restoreAllMocks();
});

describe('ColorPanel in Essentials', () => {
  it('shows the field, targets, HEX, and swatches, and keeps every secondary section behind a closed More', () => {
    renderPanel();

    expect(screen.getByRole('group', { name: /Color spectrum/ })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: colorHexInputMeta('foreground', FOREGROUND).ariaLabel })).toBeTruthy();
    expect(screen.getByRole('button', { name: colorSwatchSelectMeta('palette color', '#000000', 'foreground').label })).toBeTruthy();
    expect(moreButton().getAttribute('aria-expanded')).toBe('false');
    expect(moreButton().hasAttribute('aria-controls')).toBe(false);

    expect(redField()).toBeNull();
    expect(hueField()).toBeNull();
    expect(contrastGroup()).toBeNull();
    expect(compareButton()).toBeNull();
    expect(pinnedSection()).toBeNull();
    expect(savedEmptyTitle()).toBeNull();
    expect(screen.queryByText(recentColorsEmptyState(FOREGROUND, 'foreground').title)).toBeNull();
  });

  it('draws no overlapping swatch well in Essentials or in Pro', () => {
    const well = () => document.querySelector('button[data-color-swatch][aria-label^="Foreground color"]');
    renderPanel();
    expect(well()).toBeNull();
    expect(screen.getByRole('group', { name: /Color spectrum/ }).closest('.grid')?.className).toContain('grid-cols-1');
    cleanup();
    setMode('pro');
    renderPanel();
    expect(well()).toBeNull();
    expect(document.querySelector('button[data-color-swatch]')).toBeNull();
    expect(screen.getByRole('group', { name: /Color spectrum/ }).closest('.grid')?.className).toContain('grid-cols-1');
  });

  it('draws Swap as two opposed arrows and Reset as the contrast glyph, never shuffle or rotate-ccw', () => {
    for (const mode of ['essentials', 'pro'] as const) {
      setMode(mode);
      renderPanel();
      const glyph = (name: RegExp) => screen.getByRole('button', { name }).querySelector('svg')?.getAttribute('class') ?? '';
      expect(glyph(/^Swap foreground and background colors/)).toContain('lucide-arrow-left-right');
      expect(glyph(/^Reset foreground and background colors/)).toContain('lucide-contrast');
      expect(glyph(/^Reset foreground and background colors/)).not.toContain('rotate-ccw');
      cleanup();
    }
  });

  it('names the 24-colour list Palette, and keeps Saved picks as its own section', () => {
    setMode('pro');
    renderPanel();
    const eyebrows = [...document.querySelectorAll('div')].filter((el) => el.children.length === 0).map((el) => el.textContent);
    expect(eyebrows).toContain('Palette');
    expect(eyebrows).not.toContain('Saved');
    expect(document.getElementById('color-panel-pinned-readouts-heading')?.textContent).toBe('Saved picks');
  });

  it('opens More from the keyboard, reveals every section in a named region, and remembers the choice', async () => {
    const user = userEvent.setup();
    renderPanel();

    moreButton().focus();
    await user.keyboard('{Enter}');

    expect(moreButton().getAttribute('aria-expanded')).toBe('true');
    const region = screen.getByRole('region', { name: MORE.regionLabel });
    expect(moreButton().getAttribute('aria-controls')).toBe(region.id);
    expect(redField()).toBeTruthy();
    expect(hueField()).toBeTruthy();
    expect(contrastGroup()).toBeTruthy();
    expect(compareButton()).toBeTruthy();
    expect(pinnedSection()).toBeTruthy();
    expect(savedEmptyTitle()).toBeTruthy();
    expect(localStorage.getItem(COLOR_PANEL_MORE_STORAGE_KEY)).toBe('true');

    await user.tab();
    expect(region.contains(document.activeElement)).toBe(true);

    cleanup();
    renderPanel();
    expect(moreButton().getAttribute('aria-expanded')).toBe('true');
    expect(redField()).toBeTruthy();

    await user.click(moreButton());
    expect(redField()).toBeNull();
    expect(localStorage.getItem(COLOR_PANEL_MORE_STORAGE_KEY)).toBe('false');
  });

  it('keeps the entry status line outside More so a refused RGB or HSV edit is never hidden', () => {
    renderPanel();
    expect(document.getElementById('color-panel-entry-status')).toBeTruthy();
  });

  it('names a canvas pick and saved colors on the closed toggle, and the pick is pinnable one step away', async () => {
    const user = userEvent.setup();
    useEditorStore.setState({ savedColors: ['#ff0000', '#00ff00'] });
    renderPanel();
    act(() => { useEditorStore.getState().recordPickedColor(PICK); });

    const summary = colorPanelMoreSummary({ lastPickHex: PICK.hex, pinnedCount: 0, savedCount: 2 });
    expect(screen.getByText(summary)).toBeTruthy();
    expect(moreButton().getAttribute('aria-describedby')).toContain('color-panel-more-summary');

    await user.click(moreButton());
    expect(screen.queryByText(summary)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save the last pick' }));
    expect(useEditorStore.getState().pinnedColorSamplers).toHaveLength(1);
  });

  it('shows each empty section as one line, with no explanatory paragraph or empty-state box', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(moreButton());

    expect(screen.getByText(MORE.pinnedEmpty).tagName).toBe('P');
    expect(screen.queryByText(MORE.pinnedSnapshotNote)).toBeNull();
    expect(screen.queryByText(savedPaletteEmptyState(FOREGROUND).body)).toBeNull();
    expect(savedEmptyTitle()?.tagName).toBe('P');
    expect(screen.queryByRole('button', { name: SAVED_PALETTE_UNDO_COPY.label })).toBeNull();
    const recent = recentColorsEmptyState(FOREGROUND, 'foreground');
    expect(screen.getByText(recent.title).tagName).toBe('P');
    expect(screen.queryByText(recent.body)).toBeNull();
  });

  it('keeps the snapshot note and Undo once a section has content to explain', async () => {
    const user = userEvent.setup();
    useEditorStore.setState({ lastPickedColor: PICK, savedColors: ['#ff0000'] });
    renderPanel();
    await user.click(moreButton());

    expect(screen.getByText(MORE.pinnedSnapshotNote)).toBeTruthy();
    expect(screen.getByRole('button', { name: SAVED_PALETTE_UNDO_COPY.label })).toBeTruthy();
  });
});

describe('ColorPanel in Pro', () => {
  it('renders every section with no More toggle and keeps the full empty states', () => {
    localStorage.setItem(COLOR_PANEL_MORE_STORAGE_KEY, 'false');
    setMode('pro');
    renderPanel();

    expect(screen.queryByRole('button', { name: MORE.label })).toBeNull();
    expect(redField()).toBeTruthy();
    expect(hueField()).toBeTruthy();
    expect(contrastGroup()).toBeTruthy();
    expect(compareButton()).toBeTruthy();
    expect(pinnedSection()).toBeTruthy();
    expect(screen.getByText(MORE.pinnedSnapshotNote)).toBeTruthy();
    expect(screen.getByText(MORE.pinnedEmpty).tagName).toBe('DIV');
    expect(screen.getByText(savedPaletteEmptyState(FOREGROUND).body)).toBeTruthy();
    expect(screen.getByRole('button', { name: SAVED_PALETTE_UNDO_COPY.label })).toBeTruthy();
  });
});

describe('Color panel More state', () => {
  it('reads closed from missing, malformed, or throwing storage and survives a refused write', () => {
    expect(loadColorPanelMoreOpen(null)).toBe(false);
    localStorage.setItem(COLOR_PANEL_MORE_STORAGE_KEY, 'yes');
    expect(loadColorPanelMoreOpen()).toBe(false);
    const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } } as unknown as Storage;
    expect(loadColorPanelMoreOpen(throwing)).toBe(false);
    expect(() => saveColorPanelMoreOpen(true, throwing)).not.toThrow();
    saveColorPanelMoreOpen(true);
    expect(loadColorPanelMoreOpen()).toBe(true);
  });

  it('summarises only what is present', () => {
    expect(colorPanelMoreSummary({ lastPickHex: null, pinnedCount: 0, savedCount: 0 })).toBe('');
    expect(colorPanelMoreSummary({ lastPickHex: '#abcdef', pinnedCount: 1, savedCount: 3 }))
      .toBe(['Last pick #ABCDEF', '1 saved pick', '3 palette colors'].join(' · '));
  });
});
