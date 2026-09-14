// @vitest-environment jsdom
//
// The Constrain proportions row is a bordered frame whose real focus lands on a
// transparent inner checkbox, so its indication has to come from the wrapper.
// It asked for one with `focus-within:ring-focus` — and `ring-focus` is not a
// class: Tailwind emits no rule for it, so that control shipped with no focus
// indication at all. `.focus-ring-within` in index.css is defined for exactly
// this shape.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { SizeOnlyDialog } from './SizeOnlyDialog';

afterEach(cleanup);

function renderSizeDialog() {
  render(
    <TooltipProvider>
      <SizeOnlyDialog
        actionLabel="Resize"
        aspectLocked
        height={768}
        onAspectLockedChange={vi.fn()}
        onHeightChange={vi.fn()}
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
        onWidthChange={vi.fn()}
        open
        title="Image Size"
        width={1024}
      />
    </TooltipProvider>,
  );
}

describe('SizeOnlyDialog constrain-proportions row', () => {
  it('wears a focus ring that the stylesheet actually emits', () => {
    renderSizeDialog();

    const wrapper = screen.getByRole('checkbox', { name: 'Constrain proportions' }).closest('label');

    expect(wrapper?.className).toContain('focus-ring-within');
    // The dead name, kept out by assertion rather than by memory.
    expect(wrapper?.className).not.toContain('ring-focus');
  });
});
