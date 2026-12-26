// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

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
const result = () => screen.getByRole('group', { name: 'New size' });
const action = (name: string | RegExp = /^Resize to/) => screen.getByRole('button', { name }) as HTMLButtonElement;

describe('Image Size resolution and resampling', () => {
  const RESOLUTION = 'Resolution in pixels per inch';
  const retype = async (user: ReturnType<typeof userEvent.setup>, name: string, text: string) => {
    await user.clear(input(name));
    await user.type(input(name), text);
  };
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
  it('enables Detail by default when enlarging smoothly, omits it when turned off or shrinking', async () => {
    const { onSubmit, user } = openSize();
    expect(screen.queryByRole('checkbox', { name: 'Detail' })).toBeNull();
    await retype(user, 'Width in pixels', '6000');
    const detailBox = screen.getByRole('checkbox', { name: 'Detail' }) as HTMLInputElement;
    expect(detailBox.checked).toBe(true);
    expect(screen.getByRole('slider', { name: 'Detail, from natural to crisp' })).toBeTruthy();
    await user.click(action());
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ detail: 0.5, height: 4500, width: 6000 });

    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    await retype(user, 'Width in pixels', '6000');
    await user.click(screen.getByRole('checkbox', { name: 'Detail' }));
    expect(screen.queryByRole('slider')).toBeNull();
    await user.click(action());
    expect(onSubmit).toHaveBeenLastCalledWith({ height: 4500, width: 6000 });

    // Unlinked mixed-axis resize (grow width, shrink height) hides Detail and omits it on submit.
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    await user.click(screen.getByRole('button', { name: 'Keep proportions' }));
    await retype(user, 'Width in pixels', '6000');
    await retype(user, 'Height in pixels', '2000');
    expect(screen.queryByRole('checkbox', { name: 'Detail' })).toBeNull();
    await user.click(action());
    expect(onSubmit).toHaveBeenLastCalledWith({ height: 2000, width: 6000 });
  });
  it('sets proportional dimensions in one click from common web width presets', async () => {
    const { onSubmit, user } = openSize();
    await user.click(screen.getByRole('radio', { name: 'Set width to 1,080 px' }));
    await user.click(action());
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ height: 810, width: 1080 });
  });
  it('blocks Resize on zero, huge, or non-numeric width instead of offering a 1 px resize', async () => {
    const { onSubmit, user } = openSize();
    await retype(user, 'Width in pixels', '0');
    expect(screen.getByRole('alert').textContent).toContain('at least 1 px');
    expect(screen.queryByRole('button', { name: /^Resize to/ })).toBeNull();
    expect(action(/^Resize$/).getAttribute('aria-disabled')).toBe('true');

    await retype(user, 'Width in pixels', '999999');
    expect(screen.getByRole('alert').textContent).toContain('at most');
    expect(action(/^Resize$/).getAttribute('aria-disabled')).toBe('true');

    await retype(user, 'Width in pixels', 'abc');
    expect(screen.getByRole('alert').textContent).toContain('Enter a number');
    expect(action(/^Resize$/).getAttribute('aria-disabled')).toBe('true');
    expect(onSubmit).not.toHaveBeenCalled();

    await retype(user, 'Width in pixels', '1');
    expect(result().textContent).toContain('< 0.1 MP');
    expect(result().textContent).toContain('< 0.01');

    // Reset after unchecking Resample restores pixels and Web width presets.
    await user.click(screen.getByRole('checkbox', { name: 'Resample' }));
    expect(screen.getByRole('radio', { name: 'Inches' }).getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByRole('radio', { name: 'Pixels' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Set width to 1,080 px' })).toBeTruthy();
  });
});
