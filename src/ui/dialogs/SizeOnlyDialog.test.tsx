// @vitest-environment jsdom
//
// Proportions are kept by a chain-link toggle between Width and Height, not a
// "Constrain proportions" checkbox row under the anchor pad. The toggle is the
// focused element itself, so its ring comes from its own `focus-ring` class
// (`ring-focus` is not a class: Tailwind emits no rule for it, and an earlier
// row shipped with no focus indication because of it).
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { DIALOG_PINNED_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import { DocumentSizeDialog } from './DocumentSizeDialog';
import { SizeOnlyDialog } from './SizeOnlyDialog';

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, resourceBridge: null });
});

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

const ANCHOR_CELL_PX = 24;
const ANCHOR_GAP_PX = 4;
const ANCHOR_PAD_PX = 4;

/** 3 buttons + 2 gaps + 2 paddings, the size the pad actually has to hold. */
function anchorPadSize(cell: number): number {
  return cell * 3 + ANCHOR_GAP_PX * 2 + ANCHOR_PAD_PX * 2;
}

describe('SizeOnlyDialog anchor geometry and proportions toggle', () => {
  it('keeps the fine-pointer 24px anchor cells', () => {
    renderSizeDialog(true);

    const cells = screen.getAllByRole('button', { name: /^Anchor /u });

    expect(cells).toHaveLength(9);
    for (const cell of cells) {
      // Desktop density is unchanged: the 24px cell is still the fine default.
      expect(cell.className).toContain('h-6');
      expect(cell.className).not.toMatch(/(?:^| )h-9(?: |$)/u);
    }
  });

  it('sizes the anchor pad to the desktop cells it holds', () => {
    // 82px with 24px cells left 22px per cell and ate the declared gutter.
    renderSizeDialog(true);

    const pad = screen.getAllByRole('button', { name: /^Anchor /u })[0]?.closest('div.grid');

    expect(pad).not.toBeNull();
    expect(pad?.className).toContain(`h-[${anchorPadSize(ANCHOR_CELL_PX)}px]`);
    expect(pad?.className).toContain(`w-[${anchorPadSize(ANCHOR_CELL_PX)}px]`);
  });

  it('keeps the Keep proportions toggle at desktop density', () => {
    renderSizeDialog();

    const toggle = screen.getByRole('button', { name: 'Keep proportions' });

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
    expect(within(list).getByText('125%')).toBeTruthy();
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

/*
 * Image Size and Content-Aware Scale keep proportions in the caller: typing one
 * side sets the other from the caller's own ratio. On a 4000 × 1000 photo a
 * Height of 5000 made Width 20000, over the field's 16,384 px limit, and Resize
 * then did nothing but raise the browser's own validation bubble.
 */
describe('SizeOnlyDialog keeps a linked size inside the 16,384 px limit', () => {
  function LinkedImageSize({ onSubmit }: { onSubmit: (width: number, height: number) => void }) {
    // The same linked setters MenuBar gives Image Size, with an unrounded ratio.
    const ratio = 4000 / 1000;
    const [width, setWidth] = useState(4000);
    const [height, setHeight] = useState(1000);
    const setLinkedWidth = (next: number) => {
      const nextWidth = Math.max(1, Math.round(next));
      setWidth(nextWidth);
      setHeight(Math.max(1, Math.round(nextWidth / ratio)));
    };
    const setLinkedHeight = (next: number) => {
      const nextHeight = Math.max(1, Math.round(next));
      setHeight(nextHeight);
      setWidth(Math.max(1, Math.round(nextHeight * ratio)));
    };
    return (
      <TooltipProvider>
        <SizeOnlyDialog
          actionLabel="Resize"
          aspectLocked
          height={height}
          onAspectLockedChange={vi.fn()}
          onHeightChange={setLinkedHeight}
          onOpenChange={vi.fn()}
          onSubmit={() => onSubmit(width, height)}
          onWidthChange={setLinkedWidth}
          open
          sizeHint={`4000 × 1000 px → ${width} × ${height} px`}
          title="Image Size"
          width={width}
        />
      </TooltipProvider>
    );
  }

  it('lowers the typed Height until Width fits, says why, and Resize then applies', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const onSubmit = vi.fn();
    render(<LinkedImageSize onSubmit={onSubmit} />);
    const user = userEvent.setup();
    const widthField = screen.getByRole('spinbutton', { name: 'Width in pixels' }) as HTMLInputElement;
    const heightField = screen.getByRole('spinbutton', { name: 'Height in pixels' }) as HTMLInputElement;

    await user.clear(heightField);
    await user.type(heightField, '5000');
    await user.tab();

    expect(widthField.value).toBe('16384');
    expect(heightField.value).toBe('4096');
    expect(widthField.checkValidity()).toBe(true);
    expect(heightField.checkValidity()).toBe(true);
    expect(screen.getByRole('status').textContent).toBe(
      'Height set to 4,096 px, the most that keeps Width within the 16,384 px maximum.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Resize' }));
    fireEvent.submit(heightField.form as HTMLFormElement);
    expect(onSubmit).toHaveBeenCalledWith(16384, 4096);
  });

  it('clears the reason on the next edit', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    render(<LinkedImageSize onSubmit={vi.fn()} />);
    const user = userEvent.setup();
    const heightField = screen.getByRole('spinbutton', { name: 'Height in pixels' });

    await user.clear(heightField);
    await user.type(heightField, '5000');
    await user.tab();
    expect(screen.queryByRole('status')).not.toBeNull();

    await user.clear(heightField);
    await user.type(heightField, '2000');
    await user.tab();
    expect(screen.queryByRole('status')).toBeNull();
    expect((screen.getByRole('spinbutton', { name: 'Width in pixels' }) as HTMLInputElement).value).toBe('8000');
  });
});

describe('SizeOnlyDialog Reset', () => {
  function Host() {
    const [size, setSize] = useState({ height: 1000, width: 1600 });
    const changed = size.width !== 1600 || size.height !== 1000;
    return (
      <TooltipProvider>
        <SizeOnlyDialog
          actionLabel="Resize"
          height={size.height}
          onHeightChange={(height) => setSize((current) => ({ ...current, height }))}
          onOpenChange={vi.fn()}
          onReset={() => setSize({ height: 1000, width: 1600 })}
          onSubmit={vi.fn()}
          onWidthChange={(width) => setSize((current) => ({ ...current, width }))}
          open
          sizeHint={changed ? '1600 × 1000 px → other' : null}
          title="Image Size"
          width={size.width}
        />
      </TooltipProvider>
    );
  }

  it('puts the size back, drops the clamp reason and keeps focus', async () => {
    const user = userEvent.setup();
    render(<Host />);
    const reset = screen.getByRole('button', { name: 'Reset' });
    expect(reset.getAttribute('aria-disabled')).toBe('true');
    const width = () => screen.getByRole('spinbutton', { name: 'Width in pixels' }) as HTMLInputElement;
    await user.clear(width());
    await user.type(width(), '99999{Enter}');
    expect(screen.getByText('Width set to the 16,384 px maximum.')).toBeTruthy();
    await user.click(reset);
    expect(width().value).toBe('1600');
    expect(screen.queryByText('Width set to the 16,384 px maximum.')).toBeNull();
    expect(reset.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(reset);
  });
});

describe('SizeOnlyDialog against an open document', () => {
  function Host({ canvas = false, onSubmit = vi.fn(), title = canvas ? 'Canvas Size' : 'Image Size' }: {
    canvas?: boolean; onSubmit?: (size: { height: number; width: number }) => void; title?: string;
  }) {
    const [size, setSize] = useState({ height: 3000, width: 4000 });
    const [anchor, setAnchor] = useState<'center' | 'left' | 'top-left' | 'right'>('center');
    const [open, setOpen] = useState(true);
    const linked = (width: number, height: number) => setSize({ height: Math.round(height), width: Math.round(width) });
    return (
      <TooltipProvider>
        <button onClick={() => setOpen(true)} type="button">Reopen</button>
        <SizeOnlyDialog
          actionLabel="Resize"
          {...(canvas ? { anchor, onAnchorChange: (next) => setAnchor(next as typeof anchor) } : { aspectLocked: true, onAspectLockedChange: vi.fn() })}
          height={size.height}
          onHeightChange={(height) => canvas ? setSize({ ...size, height }) : linked(height * 4 / 3, height)}
          onOpenChange={setOpen}
          onSubmit={() => onSubmit(size)}
          onWidthChange={(width) => canvas ? setSize({ ...size, width }) : linked(width, width * 3 / 4)}
          open={open}
          sizeHint={size.width === 4000 && size.height === 3000 ? null : `4000 × 3000 px → ${size.width} × ${size.height} px`}
          summaryLabel="New size"
          title={title}
          width={size.width}
        />
      </TooltipProvider>
    );
  }
  const input = (name: string) => screen.getByRole('spinbutton', { name }) as HTMLInputElement;
  const openDocument = () => useEditorStore.setState({ document: { ...createBlankDocument(4000, 3000, 'Photo'), dpi: 300 } });

  it.each([
    ['1200', 1200, 900], ['1,200', 1200, 900], ['1200px', 1200, 900], ['50%', 2000, 1500], ['4 in', 1200, 900], ['/2', 2000, 1500],
  ])('applies "%s" and Enter from the keyboard alone', async (typed, width, height) => {
    openDocument();
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Host onSubmit={onSubmit} />);
    await waitFor(() => expect(document.activeElement).toBe(input('Width in pixels')));
    await user.clear(input('Width in pixels'));
    await user.keyboard(typed + '{Enter}');
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ height, width });
  });

  it('shows the same size in percent and inches, and opens in pixels again', async () => {
    openDocument();
    const user = userEvent.setup();
    render(<Host />);
    await user.click(screen.getByRole('radio', { name: 'Percent' }));
    expect(input('Width in percent').value).toBe('100');
    await user.clear(input('Width in percent'));
    await user.type(input('Width in percent'), '30');
    await user.tab();
    expect(input('Height in percent').value).toBe('30');
    await user.click(screen.getByRole('radio', { name: 'Inches' }));
    expect([input('Width in inches').value, input('Height in inches').value]).toEqual(['4', '3']);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(input('Width in pixels').value).toBe('1200');
  });

  it('states pixels, megabytes, print size and what happens to detail before applying', async () => {
    openDocument();
    const user = userEvent.setup();
    render(<Host />);
    await user.clear(input('Width in pixels'));
    await user.type(input('Width in pixels'), '1200');
    await user.tab();
    const facts = within(screen.getByRole('list', { name: 'New size' }));
    expect(facts.getByText('4000 × 3000 → 1200 × 900 px')).toBeTruthy();
    expect(facts.getByText('46 MB → 4.1 MB')).toBeTruthy();
    expect(facts.getByText('4 × 3 in at 300 px/in')).toBeTruthy();
    expect(screen.getByText('Every pixel is averaged in, so fine lines and small text stay clean.')).toBeTruthy();

    await user.clear(input('Width in pixels'));
    await user.type(input('Width in pixels'), '8000');
    await user.tab();
    expect(screen.getByText('Enlarging can’t add detail, so the photo may look softer.')).toBeTruthy();
  });

  it('stops at this device’s limit in the dialog, in any unit, and holds the first Enter', async () => {
    openDocument();
    useEditorStore.setState({ resourceBridge: { maxTextureSize: 8192 } as never });
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Host onSubmit={onSubmit} />);
    await user.click(screen.getByRole('radio', { name: 'Percent' }));
    await user.clear(input('Width in percent'));
    await user.type(input('Width in percent'), '300{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Width set to the 8,192 px maximum.')).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ height: 6144, width: 8192 });
  });

  it('gives the anchor pad one tab stop, arrow keys and an edge-by-edge caption', async () => {
    openDocument();
    const user = userEvent.setup();
    render(<Host canvas />);
    await user.clear(input('Width in pixels'));
    await user.type(input('Width in pixels'), '+200');
    await user.tab();
    expect(screen.getByText('Adds 100 px left and right')).toBeTruthy();

    const pad = within(screen.getByRole('group', { name: 'Anchor' }));
    expect(pad.getAllByRole('button').filter((cell) => cell.tabIndex === 0)).toHaveLength(1);
    pad.getByRole('button', { name: 'Anchor Center' }).focus();
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(pad.getByRole('button', { name: 'Anchor Left' }));
    expect(screen.getByText('Adds 200 px right')).toBeTruthy();
  });

  it('says Content-Aware Scale combines the layers', async () => {
    const base = createBlankDocument(4000, 3000, 'Photo');
    useEditorStore.setState({ document: { ...base, layers: [base.layers[0]!, { ...base.layers[0]!, id: 'second' }] } });
    const user = userEvent.setup();
    render(<Host title="Content-Aware Scale" />);
    await user.clear(input('Width in pixels'));
    await user.type(input('Width in pixels'), '3000');
    await user.tab();
    expect(screen.getByText('Combines all layers into one.')).toBeTruthy();
  });
});
