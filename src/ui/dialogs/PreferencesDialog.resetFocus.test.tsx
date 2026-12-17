// @vitest-environment jsdom
//
// Confirming the stacked "reset workspace" dialog resets the layout, so the
// Reset Workspace button turns off while it should receive focus back. A native
// `disabled` button drops focus (and the confirm's restore skips it), so focus
// fell to the canvas behind Preferences. The button is aria-disabled instead.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_APPEARANCE } from '@/lib/platform/appearance';
import { TooltipProvider } from '@/ui/primitives';

import { PreferencesDialog } from './PreferencesDialog';

afterEach(cleanup);

function tree(canResetWorkspace: boolean, onResetWorkspace: () => void) {
  return (
    <TooltipProvider>
      <PreferencesDialog
        appearance={DEFAULT_APPEARANCE}
        canResetWorkspace={canResetWorkspace}
        experienceMode="pro"
        onAccentChange={vi.fn()}
        onExperienceModeChange={vi.fn()}
        onOpenChange={vi.fn()}
        onResetWorkspace={onResetWorkspace}
        onThemeChange={vi.fn()}
        onTogglePixelGrid={vi.fn()}
        open
        showPixelGrid={false}
      />
    </TooltipProvider>
  );
}

describe('PreferencesDialog Reset Workspace focus', () => {
  it('keeps focus on Reset Workspace after the reset leaves nothing to reset', () => {
    const onReset = vi.fn();
    const view = render(tree(true, onReset));
    const reset = screen.getByRole('button', { name: 'Reset Workspace' });
    reset.focus();
    fireEvent.click(reset);
    expect(onReset).toHaveBeenCalledTimes(1);

    view.rerender(tree(false, onReset));
    const after = screen.getByRole('button', { name: 'Reset Workspace' });
    expect(after).toBe(reset);
    expect(document.activeElement).toBe(after);
  });
});
