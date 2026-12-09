// @vitest-environment jsdom
//
// Preferences is the fourth hand-rolled dialog footer. The other three are
// pinned beside their own suites; this file exists so the family cannot drift
// apart one dialog at a time.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_APPEARANCE } from '@/lib/platform/appearance';
import { TooltipProvider } from '@/ui/primitives';

import { PreferencesDialog } from './PreferencesDialog';


afterEach(cleanup);

function renderPreferences() {
  render(
    <TooltipProvider>
      <PreferencesDialog
        appearance={DEFAULT_APPEARANCE}
        canResetWorkspace
        experienceMode="pro"
        onAccentChange={vi.fn()}
        onExperienceModeChange={vi.fn()}
        onOpenChange={vi.fn()}
        onResetWorkspace={vi.fn()}
        onThemeChange={vi.fn()}
        onTogglePixelGrid={vi.fn()}
        open
        showPixelGrid={false}
      />
    </TooltipProvider>,
  );
}

describe('PreferencesDialog actions', () => {
  it('gives Reset Workspace the phone-sized target every dialog action has', () => {
    renderPreferences();

    const action = screen.getByRole('button', { name: 'Reset Workspace' });
    expect(action.className).toContain('min-h-11');
    expect(action.className).toContain('md:min-h-8');
  });

  it('has no footer: the header close and live-applied controls make Done redundant', () => {
    renderPreferences();

    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset Colors' })).toBeNull();
  });
});

/*
 * The controls above that footer, which the same tablet measured below it.
 *
 * On the 1024x768 touch tablet the footer actions were 44px while the eight
 * accent swatches were 24x24, the three theme toggles 28 and the three
 * workspace toggle rows 32 — the dialog's own settings were the hardest thing
 * in it to hit. Every assertion reads the arbitrary variant, never a bare
 * height: raising the fine-pointer density would change desktop Preferences,
 * which this round does not do.
 */
describe('PreferencesDialog coarse-pointer targets', () => {
  it('raises the accent swatches on a coarse pointer without thickening the desktop', () => {
    renderPreferences();

    const swatches = screen.getAllByRole('button', { name: /^Accent /u });

    expect(swatches.length).toBeGreaterThanOrEqual(8);
    for (const swatch of swatches) {
      expect(swatch.className).toContain('[@media(pointer:coarse)]:h-9');
      expect(swatch.className).toContain('[@media(pointer:coarse)]:w-9');
      expect(swatch.className).toContain('h-6');
      expect(swatch.className).not.toMatch(/(?:^| )h-9(?: |$)/u);
    }
  });

  it('raises the theme toggles to the floor the action buttons already meet', () => {
    renderPreferences();

    for (const mode of ['dark', 'light', 'system']) {
      const toggle = screen.getByRole('button', { name: mode });

      expect(toggle.className).toContain('[@media(pointer:coarse)]:h-11');
      expect(toggle.className).toContain('h-7');
    }
  });

  it('lets the workspace toggle rows grow on touch instead of clipping', () => {
    renderPreferences();

    const rows = screen.getAllByRole('checkbox').map((box) => box.closest('label'));

    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row?.className).toContain('[@media(pointer:coarse)]:min-h-11');
      // `min-h`, never `h`: `height` resolves before `min-height`, so a fixed
      // height would clip the row with the pixel-grid description in it.
      expect(row?.className).toContain('min-h-8');
      expect(row?.className).not.toMatch(/(?:^| )h-(?:8|11)(?: |$)/u);
    }
  });
});
