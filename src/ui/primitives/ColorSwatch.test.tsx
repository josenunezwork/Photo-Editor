// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { registerRecentColorBridge } from '@/lib/recent/recentColors';

import { ColorSwatch } from './ColorSwatch';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

let recent: string[] = [];
beforeEach(() => {
  recent = [];
  registerRecentColorBridge({ read: () => recent, publish: (hex) => { recent = [hex, ...recent.filter((entry) => entry !== hex)]; } });
});
afterEach(() => { registerRecentColorBridge(null); });

function Controlled({ initial = '#336699', onChange }: { initial?: string; onChange?: (v: string) => void }) {
  const [value, setValue] = useState(initial);
  return <ColorSwatch label="Shadow colour" onChange={(v) => { setValue(v); onChange?.(v); }} value={value} />;
}

describe('ColorSwatch', () => {
  it('is a button named by its label that opens the in-app picker, not the OS colour input', () => {
    render(<Controlled />);
    const swatch = screen.getByRole('button', { name: 'Shadow colour' });
    expect(document.querySelector('input[type="color"]')).toBeNull();
    expect(swatch.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(swatch);
    expect(swatch.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('dialog', { name: 'Shadow colour picker' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Saturation and brightness' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Hue' })).toBeTruthy();
    expect(screen.queryByRole('slider', { name: 'Opacity' })).toBeNull();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' }).value).toBe('#336699');
  });

  it('shows mixed colors as a dash, and a pick over them counts even when it is the first of them', () => {
    const onClose = vi.fn();
    render(<ColorSwatch hideLabel label="Text color" mixed onChange={() => undefined} onClose={onClose} value="#336699" />);
    const swatch = screen.getByRole('button', { name: 'Text color' });
    expect(swatch.textContent).toBe('—');
    expect(screen.getByText('Mixed colors')).toBeTruthy();
    fireEvent.click(swatch);
    fireEvent.click(swatch);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(swatch);
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
    fireEvent.change(hex, { target: { value: '#33669' } });
    fireEvent.change(hex, { target: { value: '#336699' } });
    fireEvent.keyDown(hex, { key: 'Enter' });
    fireEvent.click(swatch);
    expect(onClose).toHaveBeenCalledExactlyOnceWith('#336699');
  });

  it('calls onClose once with the final colour, and only when the colour changed', () => {
    const onClose = vi.fn();
    function Closing() {
      const [value, setValue] = useState('#336699');
      return <ColorSwatch label="Fill colour" onChange={setValue} onClose={onClose} value={value} />;
    }
    render(<Closing />);
    const swatch = screen.getByRole('button', { name: 'Fill colour' });
    fireEvent.click(swatch);
    fireEvent.click(swatch);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(swatch);
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
    fireEvent.change(hex, { target: { value: '#445566' } });
    fireEvent.keyDown(hex, { key: 'Enter' });
    fireEvent.click(swatch);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith('#445566');
  });

  it('reports every open and close through onOpenChange, changed or not', () => {
    const onOpenChange = vi.fn();
    render(<ColorSwatch label="Fill colour" onChange={() => {}} onOpenChange={onOpenChange} value="#336699" />);
    const swatch = screen.getByRole('button', { name: 'Fill colour' });
    fireEvent.click(swatch);
    fireEvent.click(swatch);
    expect(onOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('fill makes the trigger a plain colour fill that still opens the picker', () => {
    render(<ColorSwatch fill hideLabel label="Rail colour" onChange={() => {}} value="#336699" />);
    const swatch = screen.getByRole('button', { name: 'Rail colour' });
    expect(swatch.className).toContain('h-full');
    expect(swatch.querySelector<HTMLElement>('span > span')!.style.backgroundColor).toBe('rgb(51, 102, 153)');
    fireEvent.click(swatch);
    expect(screen.getByRole('dialog', { name: 'Rail colour picker' })).toBeTruthy();
  });

  it('fill keeps the checkerboard and opacity layers for an alpha colour', () => {
    const { container } = render(<ColorSwatch alpha fill hideLabel label="Rail colour" onChange={() => {}} value="#ff000080" />);
    const trigger = screen.getByRole('button', { name: 'Rail colour' });
    expect(trigger.querySelector('.checkerboard')).toBeTruthy();
    const layer = trigger.querySelector<HTMLElement>('.checkerboard > span')!;
    expect(layer.style.backgroundColor).toBe('rgb(255, 0, 0)');
    expect(Number(layer.style.opacity)).toBeCloseTo(0.5, 1);
    expect(container.querySelector('input[type="color"]')).toBeNull();
  });

  it('says the current colour to assistive tech', () => {
    render(<ColorSwatch hideLabel label="Fill colour" onChange={() => {}} value="#ABCDEF" />);
    const swatch = screen.getByRole('button', { name: 'Fill colour' });
    const ids = swatch.getAttribute('aria-describedby')!.split(' ');
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toContain('Current color #abcdef');
    expect(screen.queryByText('Fill colour')).toBeNull();
  });

  it('arrow keys on the hue strip emit #rrggbb through onChange', () => {
    const onChange = vi.fn();
    render(<Controlled initial="#ff0000" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Shadow colour' }));
    const hue = screen.getByRole('slider', { name: 'Hue' });
    fireEvent.keyDown(hue, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(hue, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(hue, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(hue, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(hue, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(hue, { key: 'ArrowRight', shiftKey: true });
    expect(hue.getAttribute('aria-valuenow')).toBe('60');
    expect(onChange).toHaveBeenLastCalledWith('#ffff00');
  });

  it('Esc closes the picker and returns focus to the swatch', async () => {
    render(<Controlled />);
    const swatch = screen.getByRole('button', { name: 'Shadow colour' });
    swatch.focus();
    fireEvent.click(swatch);
    const square = screen.getByRole('slider', { name: 'Saturation and brightness' });
    square.focus();
    fireEvent.keyDown(square, { key: 'Escape' });
    // Radix restores focus from the focus scope's unmount, one task later.
    await act(() => new Promise((resolve) => { setTimeout(resolve, 0); }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(swatch);
  });

  it('Esc puts the starting colour back, keeps it out of Recent and is not a commit', () => {
    const onClose = vi.fn();
    const onOpenChange = vi.fn();
    function Picked() {
      const [value, setValue] = useState('#336699');
      return <ColorSwatch label={`Fill ${value}`} onChange={setValue} onClose={onClose} onOpenChange={onOpenChange} value={value} />;
    }
    render(<Picked />);
    fireEvent.click(screen.getByRole('button', { name: 'Fill #336699' }));
    const hue = screen.getByRole('slider', { name: 'Hue' });
    fireEvent.keyDown(hue, { key: 'End' });
    expect(screen.queryByRole('button', { name: 'Fill #336699', hidden: true })).toBeNull();
    fireEvent.keyDown(hue, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Fill #336699' })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(recent).toEqual([]);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('Esc hands the pick to onCancel instead of onChange when a control has its own way back', () => {
    const onCancel = vi.fn();
    const onChange = vi.fn();
    render(<ColorSwatch label="Fill colour" onCancel={onCancel} onChange={onChange} value="#336699" />);
    fireEvent.click(screen.getByRole('button', { name: 'Fill colour' }));
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Hue' }), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Enter applies a typed hex, and Enter again closes and keeps it', () => {
    render(<Controlled />);
    fireEvent.click(screen.getByRole('button', { name: 'Shadow colour' }));
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
    fireEvent.change(hex, { target: { value: '#445566' } });
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(screen.getByRole('dialog', { name: 'Shadow colour picker' })).toBeTruthy();
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(recent).toEqual(['#445566']);
  });

  it('Esc inside a dialog closes only the picker, not the dialog', async () => {
    const onDialogOpenChange = vi.fn();
    render(
      <DialogPrimitive.Root onOpenChange={onDialogOpenChange} open>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Content aria-describedby={undefined}>
            <DialogPrimitive.Title>Text</DialogPrimitive.Title>
            <Controlled />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Shadow colour' }));
    const hue = screen.getByRole('slider', { name: 'Hue' });
    hue.focus();
    fireEvent.keyDown(hue, { key: 'Escape' });
    await act(async () => {});
    expect(screen.queryByRole('dialog', { name: 'Shadow colour picker' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Text' })).toBeTruthy();
    expect(onDialogOpenChange).not.toHaveBeenCalled();
  });

  it('adds a changed colour to the shared recent colours, and offers it next time', async () => {
    render(<Controlled initial="#000000" />);
    const swatch = screen.getByRole('button', { name: 'Shadow colour' });
    fireEvent.click(swatch);
    const hex = screen.getByRole('textbox', { name: 'Hex' });
    fireEvent.change(hex, { target: { value: '#12ab34' } });
    fireEvent.keyDown(hex, { key: 'Enter' });
    fireEvent.click(swatch);
    await act(async () => {});
    expect(recent).toEqual(['#12ab34']);
    fireEvent.click(swatch);
    expect(screen.getByRole('button', { name: 'Use #12ab34' })).toBeTruthy();
  });

  it('does not remember a colour when the picker closes unchanged', async () => {
    render(<Controlled />);
    const swatch = screen.getByRole('button', { name: 'Shadow colour' });
    fireEvent.click(swatch);
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Hue' }), { key: 'Escape' });
    await act(async () => {});
    expect(recent).toEqual([]);
  });

  it('refuses to open while disabled with a reason, and says why', () => {
    render(<TooltipProvider><ColorSwatch disabled disabledReason="Turn the stroke on first." label="Stroke colour" onChange={() => {}} value="#000000" /></TooltipProvider>);
    const swatch = screen.getByRole<HTMLButtonElement>('button', { name: 'Stroke colour' });
    expect(swatch.disabled).toBe(false);
    expect(swatch.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(swatch);
    expect(screen.queryByRole('dialog')).toBeNull();
    const ids = swatch.getAttribute('aria-describedby')!.split(' ');
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toContain('Turn the stroke on first.');
    // The reason, never the mixed-colors text, is what hovering says.
    act(() => swatch.focus());
    expect(screen.getByRole('tooltip').textContent).toBe('Turn the stroke on first.');
  });

  it('shows the opacity strip and emits #rrggbbaa with alpha', () => {
    const onChange = vi.fn();
    render(<ColorSwatch alpha label="Tint" onChange={onChange} value="#ff000080" />);
    fireEvent.click(screen.getByRole('button', { name: 'Tint' }));
    const opacity = screen.getByRole('slider', { name: 'Opacity' });
    expect(opacity.getAttribute('aria-valuenow')).toBe('50');
    fireEvent.keyDown(opacity, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith('#ff0000ff');
  });

  it('keeps the popover open across outside focus/pointer loss while EyeDropper is active', async () => {
    let settlePick = null as ((result: { sRGBHex: string }) => void) | null;
    const open = vi.fn(() => new Promise<{ sRGBHex: string }>((resolve) => { settlePick = resolve; }));
    (window as unknown as { EyeDropper: unknown }).EyeDropper = class { open = open; };
    try {
      render(
        <div>
          <button type="button">Outside target</button>
          <Controlled initial="#336699" />
        </div>,
      );
      const swatch = screen.getByRole('button', { name: 'Shadow colour' });
      const outside = screen.getByRole('button', { name: 'Outside target' });
      fireEvent.click(swatch);
      fireEvent.click(screen.getByRole('button', { name: 'Pick color from screen' }));
      expect(open).toHaveBeenCalledTimes(1);

      // Simulate focus moving outside and an outside pointer-down while OS picking is active.
      act(() => {
        outside.focus();
        fireEvent.pointerDown(outside);
      });
      expect(screen.getByRole('dialog', { name: 'Shadow colour picker' })).toBeTruthy();

      await act(async () => {
        settlePick?.({ sRGBHex: '#22aa66' });
        await Promise.resolve();
      });
      expect(screen.getByRole('dialog', { name: 'Shadow colour picker' })).toBeTruthy();
      expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' }).value).toBe('#22aa66');

      // Closing afterward commits the picked colour to Recent.
      fireEvent.click(swatch);
      expect(screen.queryByRole('dialog', { name: 'Shadow colour picker' })).toBeNull();
      expect(recent).toEqual(['#22aa66']);
    } finally {
      delete (window as unknown as { EyeDropper?: unknown }).EyeDropper;
    }
  });
});

describe('ColorSwatch hover hex', () => {
  it('shows the hex in a tooltip on hover or focus, and not while the picker is open', async () => {
    render(<TooltipProvider><ColorSwatch label="Shadow colour" onChange={() => {}} value="#336699" /></TooltipProvider>);
    const swatch = screen.getByRole('button', { name: 'Shadow colour' });
    act(() => swatch.focus());
    await waitFor(() => expect(document.querySelector('[data-gimpshop-tooltip]')?.textContent).toContain('#336699'));
    fireEvent.click(swatch);
    await waitFor(() => expect(document.querySelector('[data-gimpshop-tooltip]')).toBeNull());
    expect(screen.getByRole('slider', { name: 'Hue' })).toBeTruthy();
  });
});
