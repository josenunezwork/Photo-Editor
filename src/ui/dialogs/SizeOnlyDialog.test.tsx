// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { DIALOG_PINNED_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import { DocumentSizeDialog } from './DocumentSizeDialog';
import { SizeOnlyDialog } from './SizeOnlyDialog';

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, resourceBridge: null });
});

type Size = { height: number; width: number };

function openSize({ height = 3000, kind = 'image' as 'content-aware' | 'image', layers = 1, width = 4000 } = {}) {
  const base = createBlankDocument(width, height, 'Photo');
  const more = Array.from({ length: layers - 1 }, (_, index) => ({ ...base.layers[0]!, id: 'extra-' + index.toString() }));
  useEditorStore.setState({ document: { ...base, dpi: 300, layers: [...base.layers, ...more] } });
  const onSubmit = vi.fn<(size: Size) => void>();
  function Host() {
    const [open, setOpen] = useState(true);
    return (
      <TooltipProvider>
        <button onClick={() => setOpen(true)} type="button">Reopen</button>
        <SizeOnlyDialog kind={kind} onOpenChange={setOpen} onSubmit={onSubmit} open={open} />
      </TooltipProvider>
    );
  }
  render(<Host />);
  return { onSubmit, user: userEvent.setup() };
}

const input = (name: string) => screen.getByRole('spinbutton', { name }) as HTMLInputElement;
const link = () => screen.getByRole('button', { name: 'Keep proportions' });
const result = () => screen.getByRole('group', { name: 'New size' });
const action = (name = 'Resize') => screen.getByRole('button', { name }) as HTMLButtonElement;

describe('Image Size', () => {
  it('shows the other side, the new size and the action while a width is still being typed', async () => {
    const { user } = openSize();
    expect(result().textContent).toContain('4000 × 3000 px100%');
    expect(action().getAttribute('aria-disabled')).toBe('true');
    await user.clear(input('Width in pixels'));
    await user.type(input('Width in pixels'), '1200');

    expect(document.activeElement).toBe(input('Width in pixels'));
    expect(input('Height in pixels').value).toBe('900');
    expect(result().textContent).toContain('4000 × 3000 → 1200 × 900 px30%');
    expect(within(result()).getByText('46 MB → 4.1 MB')).toBeTruthy();
    expect(within(result()).getByText('4 × 3 in at 300 ppi')).toBeTruthy();
    expect(screen.getByText('Every pixel is averaged in, so fine lines and small text stay clean.')).toBeTruthy();
    expect(action().getAttribute('aria-disabled')).toBeNull();

    await user.type(input('Width in pixels'), '0');
    expect(screen.getByText('Enlarging can’t add detail, so the photo may look softer.')).toBeTruthy();
  });

  it('works sums from the committed figure, not from what they have already made', async () => {
    const { user } = openSize();
    await user.clear(input('Width in pixels'));
    await user.type(input('Width in pixels'), '/2');
    expect(input('Height in pixels').value).toBe('1500');
    await user.tab();
    expect(input('Width in pixels').value).toBe('2000');
  });

  it('puts the photo’s own size back when the typed figure is dropped with Escape, and stays open', async () => {
    const { user } = openSize();
    await user.clear(input('Width in pixels'));
    await user.type(input('Width in pixels'), '1200{Escape}');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect([input('Width in pixels').value, input('Height in pixels').value]).toEqual(['4000', '3000']);
    expect(action().getAttribute('aria-disabled')).toBe('true');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['1200', 1200, 900], ['1,200', 1200, 900], ['1200px', 1200, 900], ['50%', 2000, 1500], ['4 in', 1200, 900], ['/2', 2000, 1500],
  ])('applies "%s" and Enter from the keyboard alone', async (typed, width, height) => {
    const { onSubmit, user } = openSize();
    await waitFor(() => expect(document.activeElement).toBe(input('Width in pixels')));
    await user.clear(input('Width in pixels'));
    await user.keyboard(typed + '{Enter}');
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ height, width });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('refuses the photo’s own size, from the button and from Enter, and says why', async () => {
    const { onSubmit, user } = openSize();
    expect(action().getAttribute('title')).toBe('Change the width, height or resolution first.');
    fireEvent.click(action());
    fireEvent.submit(action().form as HTMLFormElement);
    await user.clear(input('Width in pixels'));
    await user.type(input('Width in pixels'), '4000{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows the same size in percent and inches, and opens in pixels again from the photo', async () => {
    const { user } = openSize();
    await user.click(screen.getByRole('radio', { name: 'Percent' }));
    expect(input('Width in percent').value).toBe('100');
    await user.clear(input('Width in percent'));
    await user.type(input('Width in percent'), '30');
    expect(input('Height in percent').value).toBe('30');
    await user.tab();
    await user.click(screen.getByRole('radio', { name: 'Inches' }));
    expect([input('Width in inches').value, input('Height in inches').value]).toEqual(['4', '3']);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(input('Width in pixels').value).toBe('4000');
  });

  it('stops at this device’s limit, in any unit, and holds the first Enter', async () => {
    const { onSubmit, user } = openSize();
    act(() => useEditorStore.setState({ resourceBridge: { maxTextureSize: 8192 } as never }));
    await user.click(screen.getByRole('radio', { name: 'Percent' }));
    await user.clear(input('Width in percent'));
    await user.type(input('Width in percent'), '300{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Width set to the 8,192 px maximum.')).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ height: 6144, width: 8192 });
  });

  it('lowers a typed Height until the linked Width fits, says why, and clears that on the next edit', async () => {
    const { onSubmit, user } = openSize({ height: 1000 });
    await user.clear(input('Height in pixels'));
    await user.type(input('Height in pixels'), '5000');
    await user.tab();
    expect([input('Width in pixels').value, input('Height in pixels').value]).toEqual(['16384', '4096']);
    expect(input('Width in pixels').checkValidity()).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('Height set to 4,096 px, the most that keeps Width within the 16,384 px maximum.');

    await user.clear(input('Height in pixels'));
    await user.type(input('Height in pixels'), '2000');
    expect(screen.queryByRole('status')).toBeNull();
    expect(input('Width in pixels').value).toBe('8000');
    await user.click(action());
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ height: 2000, width: 8000 });
  });

  it('unlinks the sides, and links them again at the shape they have now', async () => {
    const { user } = openSize();
    expect(link().getAttribute('aria-pressed')).toBe('true');
    expect(link().className).toMatch(/(?:^| )focus-ring(?: |$)/u);
    expect(input('Width in pixels').compareDocumentPosition(link()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(link());
    await user.clear(input('Width in pixels'));
    await user.type(input('Width in pixels'), '3000');
    await user.tab();
    expect(input('Height in pixels').value).toBe('3000');
    expect(result().textContent).toContain('75% × 100%');
    await user.click(link());
    await user.clear(input('Width in pixels'));
    await user.type(input('Width in pixels'), '1000');
    expect(input('Height in pixels').value).toBe('1000');
  });

  it('puts everything back with Reset, drops the reason and keeps focus', async () => {
    const { user } = openSize();
    const reset = screen.getByRole('button', { name: 'Reset' });
    expect(reset.getAttribute('aria-disabled')).toBe('true');
    await user.clear(input('Width in pixels'));
    await user.type(input('Width in pixels'), '99999{Enter}');
    expect(screen.getByRole('status')).toBeTruthy();
    await user.click(reset);
    expect(input('Width in pixels').value).toBe('4000');
    expect(screen.queryByRole('status')).toBeNull();
    expect(reset.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(reset);
  });

  it('keeps the action in the pinned footer, wired to the form', () => {
    openSize();
    expect(screen.getByRole('dialog', { name: 'Image Size' }).querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(action().parentElement?.className).toContain(DIALOG_PINNED_FOOTER_CLASS);
    expect(action().form).not.toBeNull();
  });
});

describe('Image Size resolution and resampling', () => {
  const RESOLUTION = 'Resolution in pixels per inch';
  const retype = async (user: ReturnType<typeof userEvent.setup>, name: string, text: string) => {
    await user.clear(input(name));
    await user.type(input(name), text);
  };

  it('changes only the resolution in pixels, under its own action name', async () => {
    const { onSubmit, user } = openSize();
    await retype(user, RESOLUTION, '150');
    expect(within(result()).getByText('26.67 × 20 in at 150 ppi')).toBeTruthy();
    await user.click(action('Set Resolution'));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ dpi: 150, height: 3000, width: 4000 });
  });

  it('keeps the paper size and resamples when the fields count in inches', async () => {
    const { onSubmit, user } = openSize();
    await user.click(screen.getByRole('radio', { name: 'Inches' }));
    await retype(user, RESOLUTION, '150');
    expect(within(result()).getByText('12 MP → 3.0 MP')).toBeTruthy();
    expect(within(result()).getByText('13.33 × 10 in at 150 ppi')).toBeTruthy();
    await user.click(action());
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ dpi: 150, height: 1500, width: 2000 });
  });

  it('never touches a pixel with Resample off: width, height and resolution are one figure', async () => {
    const { onSubmit, user } = openSize();
    await retype(user, 'Width in pixels', '1000');
    await user.click(screen.getByRole('checkbox', { name: 'Resample' }));
    expect(result().textContent).toContain('4000 × 3000 px100%');
    expect(screen.queryByRole('radio', { name: 'Pixels' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Inches' }).getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByRole('radio', { name: 'Centimeters' }));
    await retype(user, 'Width in centimeters', '50.8');
    expect(input(RESOLUTION).value).toBe('200');
    expect(input('Height in centimeters').value).toBe('38.1');
    await user.click(action('Set Resolution'));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ dpi: 200, height: 3000, width: 4000 });
  });

  it('asks for the nearest pixel only when Hard edges is chosen', async () => {
    const { onSubmit, user } = openSize();
    await user.click(screen.getByRole('radio', { name: 'Hard edges' }));
    await retype(user, 'Width in pixels', '8000');
    expect(screen.getByText('Every pixel keeps an exact color from the photo, so edges stay hard.')).toBeTruthy();
    await user.click(action());
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ height: 6000, sampling: 'nearest', width: 8000 });
  });

  it('stops the resolution at the largest photo, and says so', async () => {
    const { user } = openSize();
    await user.click(screen.getByRole('radio', { name: 'Inches' }));
    await retype(user, RESOLUTION, '3000');
    await user.tab();
    expect(input(RESOLUTION).value).toBe('1228.8');
    expect(screen.getByRole('status').textContent).toBe('Resolution set to 1,228.8 ppi, the most that keeps the photo within the 16,384 px maximum.');
  });
});

describe('Content-Aware Scale', () => {
  it('has no resolution or resampling', () => {
    openSize({ kind: 'content-aware' });
    expect(screen.queryByRole('checkbox', { name: 'Resample' })).toBeNull();
    expect(screen.queryByRole('spinbutton', { name: 'Resolution in pixels per inch' })).toBeNull();
  });

  it('starts with the sides free and says when it combines the layers', async () => {
    const { onSubmit, user } = openSize({ kind: 'content-aware', layers: 2 });
    expect(link().getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('Combines all layers into one.')).toBeTruthy();
    await user.clear(input('Width in pixels'));
    await user.type(input('Width in pixels'), '3000{Enter}');
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ height: 3000, width: 3000 });
  });
});

it('draws no proportions link in New Canvas', () => {
  render(
    <TooltipProvider>
      <DocumentSizeDialog actionLabel="Create" dpi={72} fill="white" height={768} onFillChange={vi.fn()} onHeightChange={vi.fn()}
        onOpenChange={vi.fn()} onSubmit={vi.fn()} onWidthChange={vi.fn()} open setDpi={vi.fn()} title="New Canvas" width={1024} />
    </TooltipProvider>,
  );
  expect(input('Width in pixels')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Keep proportions' })).toBeNull();
});
