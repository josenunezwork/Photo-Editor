// @vitest-environment jsdom
//
// The Constrain proportions row is a bordered frame whose real focus lands on a
// transparent inner checkbox, so its indication has to come from the wrapper.
// It asked for one with `focus-within:ring-focus` — and `ring-focus` is not a
// class: Tailwind emits no rule for it, so that control shipped with no focus
// indication at all. `.focus-ring-within` in index.css is defined for exactly
// this shape.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { SizeOnlyDialog } from './SizeOnlyDialog';

afterEach(cleanup);

function renderSizeDialog(anchored = false) {
  render(
    <TooltipProvider>
      <SizeOnlyDialog
        actionLabel="Resize"
        aspectLocked
        height={768}
        // The anchor pad is Canvas Size's half of the dialog and renders only
        // when both anchor props are supplied.
        {...(anchored ? { anchor: 'center' as const, onAnchorChange: vi.fn() } : {})}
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

/*
 * The coarse-pointer floor, on the controls the tablet tour caught below it.
 *
 * On the 1024x768 touch tablet Cancel and Apply measured 44px while the nine
 * anchor cells measured 24x24 and the Constrain proportions row 32 — a dialog
 * where the actions clear the floor and everything the user touches first does
 * not. Fine-pointer density is deliberately untouched, so each assertion reads
 * the arbitrary variant rather than a height: a test that accepted a bare
 * `h-9`/`h-11` would pass on a change that also thickened the desktop.
 */
const ANCHOR_CELL_PX = 24;
const ANCHOR_CELL_COARSE_PX = 36;
const ANCHOR_GAP_PX = 4;
const ANCHOR_PAD_PX = 4;

/** 3 buttons + 2 gaps + 2 paddings, the size the pad actually has to hold. */
function anchorPadSize(cell: number): number {
  return cell * 3 + ANCHOR_GAP_PX * 2 + ANCHOR_PAD_PX * 2;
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

describe('SizeOnlyDialog coarse-pointer targets', () => {
  it('raises every anchor cell on a coarse pointer and leaves the fine pointer alone', () => {
    renderSizeDialog(true);

    const cells = screen.getAllByRole('button', { name: /^Anchor /u });

    expect(cells).toHaveLength(9);
    for (const cell of cells) {
      expect(cell.className).toContain('[@media(pointer:coarse)]:h-9');
      expect(cell.className).toContain('[@media(pointer:coarse)]:w-9');
      // Desktop density is unchanged: the 24px cell is still the fine default.
      expect(cell.className).toContain('h-6');
      expect(cell.className).not.toMatch(/(?:^| )h-9(?: |$)/u);
    }
  });

  it('sizes the anchor pad to the cells it has to hold, at both densities', () => {
    // 82px with 24px cells left 22px per cell and ate the declared gutter.
    renderSizeDialog(true);

    const pad = screen.getAllByRole('button', { name: /^Anchor /u })[0]?.closest('div.grid');

    expect(pad).not.toBeNull();
    expect(pad?.className).toContain(`h-[${anchorPadSize(ANCHOR_CELL_PX)}px]`);
    expect(pad?.className).toContain(`w-[${anchorPadSize(ANCHOR_CELL_PX)}px]`);
    expect(pad?.className).toContain(
      `[@media(pointer:coarse)]:h-[${anchorPadSize(ANCHOR_CELL_COARSE_PX)}px]`,
    );
    expect(pad?.className).toContain(
      `[@media(pointer:coarse)]:w-[${anchorPadSize(ANCHOR_CELL_COARSE_PX)}px]`,
    );
  });

  it('lets the Constrain proportions row grow on touch instead of clipping', () => {
    renderSizeDialog();

    const row = screen.getByRole('checkbox', { name: 'Constrain proportions' }).closest('label');

    expect(row?.className).toContain('[@media(pointer:coarse)]:min-h-11');
    // `min-h`, never `h`: a fixed height wins the cascade over min-height and
    // would clip a wrapped label back to one 32px line.
    expect(row?.className).toContain('min-h-8');
    expect(row?.className).not.toMatch(/(?:^| )h-(?:8|11)(?: |$)/u);
  });
});

describe('SizeOnlyDialog change line', () => {
  function renderWithHint(sizeHint: string | null) {
    render(
      <TooltipProvider>
        <SizeOnlyDialog
          actionLabel="Apply"
          height={1000}
          onHeightChange={vi.fn()}
          onOpenChange={vi.fn()}
          onSubmit={vi.fn()}
          onWidthChange={vi.fn()}
          open
          sizeHint={sizeHint}
          summaryLabel="Canvas change"
          title="Canvas Size"
          width={1600}
        />
      </TooltipProvider>,
    );
  }

  it('shows nothing while the size is unchanged', () => {
    renderWithHint(null);

    expect(screen.queryByText('Canvas change')).toBeNull();
  });

  it('shows the change once there is one', () => {
    renderWithHint('1600 × 1000 px → 1800 × 1000 px · +200 W, 0 H · Anchor Center');

    expect(screen.getByText('Canvas change')).toBeTruthy();
    expect(screen.getByText('1600 × 1000 px → 1800 × 1000 px · +200 W, 0 H · Anchor Center')).toBeTruthy();
  });
});

describe('SizeOnlyDialog form pattern (E2-6)', () => {
  it('labels the size fields Width and Height, each with a px unit', () => {
    renderSizeDialog();

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Width')).toBeTruthy();
    expect(within(dialog).getByText('Height')).toBeTruthy();
    expect(within(dialog).getAllByText('px')).toHaveLength(2);
  });

  it('puts the proportions box at the left of its label and draws no bordered box around it', () => {
    renderSizeDialog();

    const wrapper = screen.getByRole('checkbox', { name: 'Constrain proportions' }).closest('label');

    expect(wrapper?.firstElementChild?.getAttribute('type')).toBe('checkbox');
    expect(wrapper?.className).not.toMatch(/\bborder-border\b/);
    expect(wrapper?.className).not.toMatch(/\bbg-input\b/);
  });
});
