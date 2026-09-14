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

class ResizeObserverMock {
  disconnect() {}
  observe() {}
  unobserve() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

afterEach(cleanup);

describe('PreferencesDialog footer', () => {
  it('gives Reset Colors and Done the phone-sized target every dialog action has', () => {
    render(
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

    for (const name of ['Reset Colors', 'Done']) {
      const action = screen.getByRole('button', { name });
      expect(action.className).toContain('min-h-11');
      expect(action.className).toContain('md:min-h-8');
    }
  });
});
