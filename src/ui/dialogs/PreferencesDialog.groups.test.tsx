// @vitest-environment jsdom
//
// Preferences' four groups used to exist only as styled text: four bare label
// divs and one role="group" that covered the mode cards but not the note
// beside them. Twenty-three controls arrived as one flat list, so Reset
// Workspace was not associated with the three checkboxes it acts beside and
// Foreground/Background were not a pair. These cases pin the association the
// layout only ever implied.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_APPEARANCE } from '@/lib/platform/appearance';
import { TooltipProvider } from '@/ui/primitives';

import { PreferencesDialog } from './PreferencesDialog';

class ResizeObserverMock {
  disconnect() {}
  observe() {}
  unobserve() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

afterEach(cleanup);

function renderPreferences() {
  return render(
    <TooltipProvider>
      <PreferencesDialog
        appearance={DEFAULT_APPEARANCE}
        backgroundColor="#ffffff"
        canResetWorkspace
        experienceMode="pro"
        foregroundColor="#000000"
        onAccentChange={vi.fn()}
        onBackgroundChange={vi.fn()}
        onExperienceModeChange={vi.fn()}
        onForegroundChange={vi.fn()}
        onOpenChange={vi.fn()}
        onResetColors={vi.fn()}
        onResetWorkspace={vi.fn()}
        onThemeChange={vi.fn()}
        onTogglePanels={vi.fn()}
        onTogglePixelGrid={vi.fn()}
        onToggleRulers={vi.fn()}
        open
        showPanels
        showPixelGrid={false}
        showRulers
      />
    </TooltipProvider>,
  );
}

describe('PreferencesDialog groups', () => {
  it('exposes the four visible groups as named regions in reading order', () => {
    renderPreferences();

    const regions = screen.getAllByRole('region');
    expect(regions).toHaveLength(4);
    expect(regions).toEqual([
      screen.getByRole('region', { name: 'Workspace experience' }),
      screen.getByRole('region', { name: 'Appearance' }),
      screen.getByRole('region', { name: 'Workspace' }),
      screen.getByRole('region', { name: 'Colors' }),
    ]);
  });

  it('puts Reset Workspace in the same region as the workspace checkboxes it acts beside', () => {
    renderPreferences();

    const workspace = screen.getByRole('region', { name: 'Workspace' });
    expect(within(workspace).getByRole('button', { name: 'Reset Workspace' })).toBeTruthy();
    expect(within(workspace).getAllByRole('checkbox')).toHaveLength(3);
    expect(within(workspace).queryByRole('button', { name: 'Reset Colors' })).toBeNull();
  });

  it('pairs Foreground and Background inside the Colors region', () => {
    renderPreferences();

    const colors = screen.getByRole('region', { name: 'Colors' });
    expect(within(colors).getByText('Foreground')).toBeTruthy();
    expect(within(colors).getByText('Background')).toBeTruthy();
    expect(within(colors).queryByRole('checkbox')).toBeNull();
  });

  it('carries the workspace-experience note inside the region that names it', () => {
    renderPreferences();

    const experience = screen.getByRole('region', { name: 'Workspace experience' });
    expect(within(experience).getByRole('button', { name: 'Use Essentials workspace' })).toBeTruthy();
    expect(within(experience).getByRole('button', { name: 'Use Pro workspace' })).toBeTruthy();
    expect(within(experience).getByText(/Both workspaces use the same document/)).toBeTruthy();
    // The region replaces the old inner role="group": one name for one thing.
    expect(screen.queryByRole('group', { name: 'Workspace experience' })).toBeNull();
  });

  it('opens straight into the first section, with nothing restating the dialog above it', () => {
    // The deleted "Current preferences" card printed six facts in 11px text
    // and every one of them was a live control in this same dialog, below it.
    // Structural rather than textual: the pin is that NOTHING precedes the
    // first section, so any future restatement of the dialog fails here too.
    renderPreferences();

    const experience = screen.getByRole('region', { name: 'Workspace experience' });
    const body = experience.parentElement;

    expect(body).not.toBeNull();
    expect(body?.firstElementChild).toBe(experience);
  });

  it('keeps the theme and accent controls inside the Appearance region', () => {
    renderPreferences();

    const appearance = screen.getByRole('region', { name: 'Appearance' });
    expect(within(appearance).getByRole('button', { name: 'dark' })).toBeTruthy();
    expect(within(appearance).getByLabelText('Custom accent color')).toBeTruthy();
    expect(within(appearance).queryByRole('button', { name: 'Reset Workspace' })).toBeNull();
  });
});
