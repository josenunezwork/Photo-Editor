// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { DIALOG_PINNED_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import { DocumentSizeDialog } from './DocumentSizeDialog';

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

function renderNewDocument(overrides: {
  dpi?: number;
  fill?: 'transparent' | 'white' | 'foreground' | 'background';
  height?: number;
  includeDpi?: boolean;
  onHeightChange?: (height: number) => void;
  onWidthChange?: (width: number) => void;
  setDpi?: (dpi: number) => void;
  width?: number;
} = {}) {
  const onWidthChange = overrides.onWidthChange ?? vi.fn();
  const onHeightChange = overrides.onHeightChange ?? vi.fn();

  render(
    <TooltipProvider>
      <DocumentSizeDialog
        actionLabel="Create Canvas"
        dpi={overrides.dpi ?? 72}
        fill={overrides.fill ?? 'transparent'}
        height={overrides.height ?? 1000}
        includeDpi={overrides.includeDpi ?? true}
        onFillChange={vi.fn()}
        onHeightChange={onHeightChange}
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
        onWidthChange={onWidthChange}
        open
        setDpi={overrides.setDpi ?? vi.fn()}
        title="New Canvas"
        width={overrides.width ?? 1600}
      />
    </TooltipProvider>,
  );

  return { onHeightChange, onWidthChange };
}

describe('DocumentSizeDialog dialog language', () => {
  it('renders a DialogIconTile header, live subtitle, and pinned footer without legacy wells', () => {
    renderNewDocument();

    const dialog = screen.getByRole('dialog', { name: 'New Canvas' });
    expect(dialog.className).toContain('outline-none');
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(screen.getByText('1600 × 1000 px · 72 DPI · Transparent background')).toBeTruthy();

    const action = screen.getByRole('button', { name: 'Create Canvas' }) as HTMLButtonElement;
    expect(action.parentElement?.className).toContain(DIALOG_PINNED_FOOTER_CLASS);
    expect(action.form).not.toBeNull();

    expect(dialog.innerHTML).not.toContain('bg-input');
    expect(dialog.innerHTML).not.toContain('bg-accent-muted');
    expect(dialog.innerHTML).not.toMatch(/text-\[(?:[0-9]|10)px\]/u);
  });

  it('renders preset cards at 12px+ with clear pressed state and applies chosen preset size', () => {
    const { onHeightChange, onWidthChange } = renderNewDocument();

    const letterCard = screen.getByRole('button', { name: /Letter/u });
    expect(letterCard.getAttribute('aria-pressed')).toBe('false');
    expect(letterCard.className).toContain('bg-control-fill');
    expect(letterCard.innerHTML).toContain('text-[12px]');
    expect(letterCard.innerHTML).not.toContain('text-[10px]');
    // The tile draws the page: Letter is upright, HD lies flat.
    const shape = (card: HTMLElement) => card.querySelector<HTMLElement>('[style]')!.style;
    expect([shape(letterCard).width, shape(letterCard).height]).toEqual(['12.4px', '16px']);
    expect([shape(screen.getByRole('button', { name: /HD/u })).width, shape(screen.getByRole('button', { name: /HD/u })).height]).toEqual(['16px', '9px']);

    fireEvent.click(letterCard);
    expect(onWidthChange).toHaveBeenCalledWith(2550);
    expect(onHeightChange).toHaveBeenCalledWith(3300);
    cleanup();

    renderNewDocument({ dpi: 300, height: 3300, width: 2550 });
    const activeLetter = screen.getByRole('button', { name: /Letter/u });
    expect(activeLetter.getAttribute('aria-pressed')).toBe('true');
    expect(activeLetter.className).toContain('bg-accent-surface');
    expect(screen.getByText('Prints at 8.5 × 11 in')).toBeTruthy();
  });

  it('gives Print 300 px/in and Letter size, and HD and Square 72 px/in', () => {
    const setDpi = vi.fn();
    renderNewDocument({ setDpi });

    fireEvent.click(screen.getByRole('button', { name: /Letter/u }));
    expect(setDpi).toHaveBeenLastCalledWith(300);
    fireEvent.click(screen.getByRole('button', { name: /HD/u }));
    expect(setDpi).toHaveBeenLastCalledWith(72);
    fireEvent.click(screen.getByRole('button', { name: /Square/u }));
    expect(setDpi).toHaveBeenLastCalledWith(72);
    cleanup();

    // The Print card is the chosen one only at its own resolution.
    renderNewDocument({ dpi: 72, height: 3300, width: 2550 });
    expect(screen.getByRole('button', { name: /Letter/u }).getAttribute('aria-pressed')).toBe('false');
  });

  it('turns the canvas on its side in one press, and has nothing to swap on a square', () => {
    const { onHeightChange, onWidthChange } = renderNewDocument({ height: 1080, width: 1920 });
    fireEvent.click(screen.getByRole('button', { name: 'Swap width and height' }));
    expect(onWidthChange).toHaveBeenCalledExactlyOnceWith(1080);
    expect(onHeightChange).toHaveBeenCalledExactlyOnceWith(1920);
    cleanup();

    const square = renderNewDocument({ height: 500, width: 500 });
    const swap = screen.getByRole('button', { name: 'Swap width and height' });
    expect(swap.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(swap);
    expect(square.onWidthChange).not.toHaveBeenCalled();
  });

  it('offers the open document’s size only while there is one and it differs', () => {
    renderNewDocument();
    expect(screen.queryByRole('button', { name: 'Use Open Document’s Size' })).toBeNull();
    cleanup();

    useEditorStore.getState().setDocument({ ...createBlankDocument(800, 600, 'Photo'), dpi: 300 });
    const setDpi = vi.fn();
    const { onHeightChange, onWidthChange } = renderNewDocument({ setDpi });
    fireEvent.click(screen.getByRole('button', { name: 'Use Open Document’s Size' }));
    expect(onWidthChange).toHaveBeenCalledExactlyOnceWith(800);
    expect(onHeightChange).toHaveBeenCalledExactlyOnceWith(600);
    expect(setDpi).toHaveBeenCalledExactlyOnceWith(300);
    expect(document.activeElement).toBe(screen.getByRole('spinbutton', { name: 'Width in pixels' }));
    cleanup();

    renderNewDocument({ dpi: 300, height: 600, width: 800 });
    expect(screen.queryByRole('button', { name: 'Use Open Document’s Size' })).toBeNull();
  });

  it('leaves the resolution alone where the dialog has no DPI field', () => {
    const setDpi = vi.fn();
    renderNewDocument({ includeDpi: false, setDpi });

    fireEvent.click(screen.getByRole('button', { name: /Letter/u }));
    expect(setDpi).not.toHaveBeenCalled();
  });
});
