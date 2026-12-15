// @vitest-environment jsdom
//
// Proportions are kept by a chain-link toggle between Width and Height, not a
// "Constrain proportions" checkbox row under the anchor pad. The toggle is the
// focused element itself, so its ring comes from its own `focus-ring` class
// (`ring-focus` is not a class: Tailwind emits no rule for it, and an earlier
// row shipped with no focus indication because of it).
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';
import { DIALOG_PINNED_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import { DocumentSizeDialog } from './DocumentSizeDialog';
import { SizeOnlyDialog } from './SizeOnlyDialog';

afterEach(cleanup);

function renderSizeDialog(anchored = false, aspectLocked = true, onAspectLockedChange = vi.fn()) {
  render(
    <TooltipProvider>
      <SizeOnlyDialog
        actionLabel="Resize"
        aspectLocked={aspectLocked}
        height={768}
        // The anchor pad is Canvas Size's half of the dialog and renders only
        // when both anchor props are supplied.
        {...(anchored ? { anchor: 'center' as const, onAnchorChange: vi.fn() } : {})}
        onAspectLockedChange={onAspectLockedChange}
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
 * anchor cells measured 24x24 and the proportions control 32 — a dialog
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

  it('raises the Keep proportions toggle to the 44px floor on a coarse pointer only', () => {
    renderSizeDialog();

    const toggle = screen.getByRole('button', { name: 'Keep proportions' });

    expect(toggle.className).toContain('[@media(pointer:coarse)]:h-11');
    expect(toggle.className).toContain('[@media(pointer:coarse)]:w-11');
    expect(toggle.className).not.toMatch(/(?:^| )[hw]-11(?: |$)/u);
  });
});

describe('SizeOnlyDialog change line', () => {
  function renderWithHint(sizeHint: string | null, summaryLabel = 'Canvas change', title = 'Canvas Size') {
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
          summaryLabel={summaryLabel}
          title={title}
          width={1600}
        />
      </TooltipProvider>,
    );
  }

  it('shows nothing while the size is unchanged', () => {
    renderWithHint(null);

    expect(screen.queryByText('Canvas change')).toBeNull();
  });

  it('shows the change once there is one inside open DialogDetails fact rows without icons', () => {
    renderWithHint('960 × 720 px → 1200 × 720 px · +240 W, 0 H · Anchor Center');

    const summary = screen.getByText('Canvas change');
    const details = summary.closest('details');
    expect(details).not.toBeNull();
    expect(details?.hasAttribute('open')).toBe(true);

    const list = screen.getByRole('list', { name: 'Canvas change' });
    expect(list.querySelectorAll('svg')).toHaveLength(0);
    expect(within(list).getByText('Size')).toBeTruthy();
    expect(within(list).getByText('960 × 720 → 1200 × 720 px')).toBeTruthy();
    expect(within(list).getByText('Change')).toBeTruthy();
    expect(within(list).getByText('+240 W, 0 H')).toBeTruthy();
    expect(within(list).getByText('Anchor')).toBeTruthy();
    expect(within(list).getByText('Center')).toBeTruthy();
    expect(within(list).queryByText('Delta')).toBeNull();
    expect(screen.getByRole('dialog').innerHTML).not.toContain('bg-input');
  });

  it('renders Image Size summary as open iconless fact rows and preserves unknown source text', () => {
    renderWithHint('960 × 720 px → 1200 × 900 px · 125% × 125% · Locked ratio', 'New size', 'Image Size');

    const summary = screen.getByText('New size');
    expect(summary.closest('details')?.hasAttribute('open')).toBe(true);
    const list = screen.getByRole('list', { name: 'New size' });
    expect(list.querySelectorAll('svg')).toHaveLength(0);
    expect(within(list).getByText('960 × 720 → 1200 × 900 px')).toBeTruthy();
    expect(within(list).getByText('Scale')).toBeTruthy();
    expect(within(list).getByText('125% × 125%')).toBeTruthy();
    expect(within(list).getByText('Proportions')).toBeTruthy();
    expect(within(list).getByText('Locked ratio')).toBeTruthy();
    cleanup();

    renderWithHint('Unknown size → 1280 × 720 px · Delta unknown · Anchor Top left');
    const fallbackList = screen.getByRole('list', { name: 'Canvas change' });
    expect(within(fallbackList).getByText('Unknown size → 1280 × 720 px')).toBeTruthy();
    expect(within(fallbackList).getByText('Change')).toBeTruthy();
    expect(within(fallbackList).getByText('Top left')).toBeTruthy();
  });

  it('marks cropping canvas deltas with warning tone and no icons', () => {
    renderWithHint('1600 × 1000 px → 1400 × 1000 px · -200 W, 0 H · Anchor Center');

    const list = screen.getByRole('list', { name: 'Canvas change' });
    expect(list.querySelectorAll('svg')).toHaveLength(0);
    const warnRows = list.querySelectorAll('[data-fact-tone="warn"]');
    expect(warnRows.length).toBe(2);
    expect(within(list).getByText('1600 × 1000 → 1400 × 1000 px')).toBeTruthy();
    expect(within(list).getByText('Crops canvas')).toBeTruthy();
    expect(within(list).getByText('-200 W, 0 H')).toBeTruthy();
  });
});

describe('SizeOnlyDialog dialog language', () => {
  it('renders a DialogIconTile header, quiet anchor grid, preview, and pinned footer', () => {
    renderSizeDialog(true);

    const dialog = screen.getByRole('dialog', { name: 'Image Size' });
    expect(dialog.className).toContain('outline-none');
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(dialog.querySelector('[data-canvas-anchor-preview="true"]')).not.toBeNull();

    const activeCell = screen.getByRole('button', { name: 'Anchor Center' });
    expect(activeCell.getAttribute('aria-pressed')).toBe('true');
    expect(activeCell.className).toContain('bg-action');
    expect(activeCell.className).not.toContain('bg-accent-muted');

    const pad = activeCell.closest('div.grid');
    expect(pad?.className).toContain('bg-control-fill');
    expect(pad?.className).not.toContain('bg-input');
    expect(pad?.className).not.toContain('border-border');

    const action = screen.getByRole('button', { name: 'Resize' }) as HTMLButtonElement;
    expect(action.parentElement?.className).toContain(DIALOG_PINNED_FOOTER_CLASS);
    expect(action.form).not.toBeNull();
    expect(dialog.innerHTML).not.toContain('bg-input');
    expect(dialog.innerHTML).not.toContain('bg-accent-muted');
    expect(dialog.innerHTML).not.toMatch(/text-\[(?:[0-9]|10)px\]/u);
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

});

describe('SizeOnlyDialog keep-proportions link', () => {
  it('shows a pressed Keep proportions toggle between Width and Height and no checkbox row', () => {
    renderSizeDialog();

    const toggle = screen.getByRole('button', { name: 'Keep proportions' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('checkbox', { name: 'Constrain proportions' })).toBeNull();
    expect(screen.queryByText('Constrain proportions')).toBeNull();

    // In place: after the Width field and before the Height field.
    const width = screen.getByRole('spinbutton', { name: 'Width in pixels' });
    const height = screen.getByRole('spinbutton', { name: 'Height in pixels' });
    expect(width.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toggle.compareDocumentPosition(height) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('unlinks on press and links again from the off state', () => {
    const onLocked = vi.fn();
    renderSizeDialog(false, true, onLocked);
    fireEvent.click(screen.getByRole('button', { name: 'Keep proportions' }));
    expect(onLocked).toHaveBeenCalledTimes(1);
    expect(onLocked).toHaveBeenCalledWith(false);
    cleanup();

    const onUnlocked = vi.fn();
    renderSizeDialog(false, false, onUnlocked);
    const toggle = screen.getByRole('button', { name: 'Keep proportions' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toggle);
    expect(onUnlocked).toHaveBeenCalledWith(true);
  });

  it('carries its own focus ring', () => {
    renderSizeDialog();

    const toggle = screen.getByRole('button', { name: 'Keep proportions' });
    expect(toggle.className).toMatch(/(?:^| )focus-ring(?: |$)/u);
    expect(toggle.className).not.toContain('ring-focus');
  });

  it('is not drawn in New Document', () => {
    render(
      <TooltipProvider>
        <DocumentSizeDialog
          actionLabel="Create"
          dpi={72}
          fill="white"
          height={768}
          onFillChange={vi.fn()}
          onHeightChange={vi.fn()}
          onOpenChange={vi.fn()}
          onSubmit={vi.fn()}
          onWidthChange={vi.fn()}
          open
          setDpi={vi.fn()}
          title="New Document"
          width={1024}
        />
      </TooltipProvider>,
    );

    expect(screen.getByRole('spinbutton', { name: 'Width in pixels' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Keep proportions' })).toBeNull();
  });
});

/*
 * Opened on the document's own size the dialog has nothing to do: MenuBar
 * passes a null hint exactly then, and applying used to add an empty
 * "Canvas size" history row. An undefined hint means no document and keeps
 * the action as it was.
 */
describe('SizeOnlyDialog with nothing to change', () => {
  function renderAction(sizeHint: string | null | undefined, onSubmit = vi.fn()) {
    render(
      <TooltipProvider>
        <SizeOnlyDialog
          actionLabel="Resize Canvas"
          height={1000}
          onHeightChange={vi.fn()}
          onOpenChange={vi.fn()}
          onSubmit={onSubmit}
          onWidthChange={vi.fn()}
          open
          {...(sizeHint === undefined ? {} : { sizeHint })}
          title="Canvas Size"
          width={1600}
        />
      </TooltipProvider>,
    );
    return { action: screen.getByRole('button', { name: 'Resize Canvas' }) as HTMLButtonElement, onSubmit };
  }

  it('turns the action off with the reason while the size is unchanged', () => {
    const { action, onSubmit } = renderAction(null);

    expect(action.getAttribute('aria-disabled')).toBe('true');
    expect(action.getAttribute('title')).toBe('Change the width or height first.');
    expect(action.form).not.toBeNull();
    fireEvent.click(action);
    // Enter in a field, or any other route to the form's submit, is refused too.
    fireEvent.submit(action.form as HTMLFormElement);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('turns the action on once there is a change', () => {
    const { action, onSubmit } = renderAction('1600 × 1000 px → 1800 × 1000 px');

    expect(action.getAttribute('aria-disabled')).toBeNull();
    expect(action.hasAttribute('disabled')).toBe(false);
    expect(action.form).not.toBeNull();
    fireEvent.submit(action.form as HTMLFormElement);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('leaves an undefined hint (no document) as it was', () => {
    const { action, onSubmit } = renderAction(undefined);

    expect(action.getAttribute('aria-disabled')).toBeNull();
    expect(action.getAttribute('title')).toBeNull();
    expect(action.form).not.toBeNull();
    fireEvent.submit(action.form as HTMLFormElement);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('applies on Enter after a typed width turns the hint into a change', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const onSubmit = vi.fn();
    function Stateful() {
      const [width, setWidth] = useState(1600);
      return (
        <TooltipProvider>
          <SizeOnlyDialog
            actionLabel="Resize Canvas"
            height={1000}
            onHeightChange={vi.fn()}
            onOpenChange={vi.fn()}
            onSubmit={onSubmit}
            onWidthChange={setWidth}
            open
            sizeHint={width === 1600 ? null : `1600 × 1000 px → ${width} × 1000 px`}
            title="Canvas Size"
            width={width}
          />
        </TooltipProvider>
      );
    }
    render(<Stateful />);
    const user = userEvent.setup();
    const field = screen.getByRole('spinbutton', { name: 'Width in pixels' });

    await user.clear(field);
    await user.type(field, '1600{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();

    await user.clear(field);
    await user.type(field, '1800{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
