// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BRAND_KITS_STORAGE_KEY } from '@/lib/library/brandKitColors';
import { saveBrandKit } from '@/lib/library/brandKitStore';
import { registerRecentColorBridge } from '@/lib/recent/recentColors';

import { ColorPickerPanel, hexToHsva, hsvaToHex, normalizeHex, recentPickerColors, rememberPickerColor } from './ColorPickerPopover';

afterEach(cleanup);

describe('colour maths', () => {
  it('normalises the hex forms it accepts and refuses the rest', () => {
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    expect(normalizeHex('12ab34')).toBe('#12ab34');
    expect(normalizeHex('#12ab3480')).toBeNull();
    expect(normalizeHex('#12ab3480', true)).toBe('#12ab3480');
    expect(normalizeHex('#12ab34', true)).toBe('#12ab34ff');
    expect(normalizeHex('red')).toBeNull();
    expect(normalizeHex('#12ab3')).toBeNull();
  });

  it('round-trips every 17th RGB triple through HSV exactly', () => {
    let checked = 0;
    for (let r = 0; r < 256; r += 17) for (let g = 0; g < 256; g += 17) for (let b = 0; b < 256; b += 17) {
      const hex = `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
      expect(hsvaToHex(hexToHsva(hex))).toBe(hex);
      checked += 1;
    }
    expect(checked).toBe(16 * 16 * 16);
  });

  it('wraps hue 360 to red and carries alpha', () => {
    expect(hsvaToHex({ h: 360, s: 1, v: 1, a: 1 })).toBe('#ff0000');
    expect(hsvaToHex({ h: 120, s: 1, v: 1, a: 0.5 }, true)).toBe('#00ff0080');
  });
});

describe('recent colours', () => {
  it('shows one row of the shared list and adds opaque colours to it', () => {
    let shared = Array.from({ length: 12 }, (_, index) => `#0000${(index + 10).toString()}`);
    const publish = vi.fn((hex: string) => { shared = [hex, ...shared]; });
    registerRecentColorBridge({ read: () => shared, publish });
    try {
      expect(recentPickerColors()).toEqual(shared.slice(0, 9));
      rememberPickerColor('nope');
      expect(publish).not.toHaveBeenCalled();
      rememberPickerColor('#12AB34');
      rememberPickerColor('#ff000080');
      expect(publish.mock.calls).toEqual([['#12ab34'], ['#ff0000']]);

      const onChange = vi.fn();
      render(<ColorPickerPanel alpha onChange={onChange} value="#00000080" />);
      fireEvent.click(screen.getByRole('button', { name: 'Use #12ab34' }));
      expect(onChange).toHaveBeenLastCalledWith('#12ab3480');
    } finally {
      registerRecentColorBridge(null);
    }
  });

  it('offers the saved palette and brand kit colours, one tab stop per row with arrows inside', async () => {
    const lookText = JSON.stringify({ schema: 'general-image-method-v6' });
    expect(saveBrandKit({ name: 'Harbor', swatches: ['#445566'], lookName: 'Look', lookText }).status).toBe('saved');
    registerRecentColorBridge({ read: () => [], publish: () => {}, readPalette: () => ['#112233', '#223344'] });
    try {
      const onChange = vi.fn();
      render(<ColorPickerPanel onChange={onChange} value="#112233" />);
      const first = screen.getByRole('button', { name: 'Use #112233' });
      const second = screen.getByRole('button', { name: 'Use #223344' });
      expect(first.getAttribute('aria-pressed')).toBe('true');
      expect([first.tabIndex, second.tabIndex]).toEqual([0, -1]);
      act(() => first.focus());
      fireEvent.keyDown(first, { key: 'ArrowRight' });
      expect(document.activeElement).toBe(second);
      expect([first.tabIndex, second.tabIndex]).toEqual([-1, 0]);
      fireEvent.click(await screen.findByRole('button', { name: 'Use #445566 from Harbor' }));
      expect(onChange).toHaveBeenLastCalledWith('#445566');
    } finally {
      registerRecentColorBridge(null);
      localStorage.removeItem(BRAND_KITS_STORAGE_KEY);
    }
  });

  it('shows no Recent row before the workspace shares its list', () => {
    render(<ColorPickerPanel onChange={() => {}} value="#000000" />);
    expect(screen.queryByText('Recent')).toBeNull();
  });
});

describe('ColorPickerPanel keyboard', () => {
  it('moves saturation with left/right and brightness with up/down, 10x with Shift', () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel onChange={onChange} value="#808080" />);
    const square = screen.getByRole('slider', { name: 'Saturation and brightness' });
    expect(square.getAttribute('aria-valuetext')).toBe('Saturation 0%, brightness 50%');
    fireEvent.keyDown(square, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(square, { key: 'ArrowUp' });
    expect(square.getAttribute('aria-valuetext')).toBe('Saturation 10%, brightness 51%');
    fireEvent.keyDown(square, { key: 'End' });
    fireEvent.keyDown(square, { key: 'PageUp' });
    expect(square.getAttribute('aria-valuetext')).toBe('Saturation 100%, brightness 61%');
    expect(onChange).toHaveBeenLastCalledWith('#9c0000');
  });

  it('keeps the hue while the colour is grey, so the square does not snap to red', () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel onChange={onChange} value="#0000ff" />);
    const square = screen.getByRole('slider', { name: 'Saturation and brightness' });
    fireEvent.keyDown(square, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith('#ffffff');
    fireEvent.keyDown(square, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith('#0000ff');
    expect(screen.getByRole('slider', { name: 'Hue' }).getAttribute('aria-valuenow')).toBe('240');
  });

  it('clamps the hue strip and the opacity strip at their ends', () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel alpha onChange={onChange} value="#ff0000ff" />);
    const hue = screen.getByRole('slider', { name: 'Hue' });
    fireEvent.keyDown(hue, { key: 'ArrowLeft' });
    expect(hue.getAttribute('aria-valuenow')).toBe('0');
    fireEvent.keyDown(hue, { key: 'End' });
    expect(hue.getAttribute('aria-valuenow')).toBe('359');
    const opacity = screen.getByRole('slider', { name: 'Opacity' });
    fireEvent.keyDown(opacity, { key: 'ArrowUp' });
    expect(opacity.getAttribute('aria-valuenow')).toBe('100');
    fireEvent.keyDown(opacity, { key: 'Home' });
    expect(opacity.getAttribute('aria-valuetext')).toBe('0%');
    expect(onChange).toHaveBeenLastCalledWith('#ff000400');
  });

  it('flags an invalid hex and does not emit it; Enter commits a valid one', () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel onChange={onChange} value="#000000" />);
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
    fireEvent.change(hex, { target: { value: '#12zz' } });
    expect(hex.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Type a color such as #3366cc, rgb(51 102 153) or tomato.');
    fireEvent.blur(hex);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(hex, { target: { value: 'f80' } });
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('#ff8800');
    expect(hex.value).toBe('#ff8800');
  });

  it('keeps the starting color beside the new one and goes back to it', () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel onChange={onChange} value="#336699" />);
    const before = screen.getByRole('button', { name: 'The color you started with' });
    expect(before.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(before);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Hue' }), { key: 'End' });
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Go back to #336699' }));
    expect(onChange).toHaveBeenLastCalledWith('#336699');
    expect(screen.getByRole('button', { name: 'The color you started with' })).toBe(before);
  });

  it('follows a new value from outside', () => {
    const { rerender } = render(<ColorPickerPanel onChange={() => {}} value="#000000" />);
    rerender(<ColorPickerPanel onChange={() => {}} value="#00ff00" />);
    expect(screen.getByRole('slider', { name: 'Hue' }).getAttribute('aria-valuenow')).toBe('120');
  });
});

describe('ColorPickerPanel value formats', () => {
  afterEach(() => {
    // The format is remembered between pickers; leave the next test on Hex.
    cleanup();
    render(<ColorPickerPanel onChange={() => {}} value="#000000" />);
    fireEvent.click(screen.getByRole('radio', { name: 'Hex' }));
  });
  const field = (name: string) => screen.getByRole<HTMLInputElement>('spinbutton', { name });

  it('edits RGB channels: Enter applies, Escape reverts, arrows step, and the next picker opens in RGB', () => {
    const onChange = vi.fn();
    const onDone = vi.fn();
    const { unmount } = render(<ColorPickerPanel onChange={onChange} onDone={onDone} value="#336699" />);
    fireEvent.click(screen.getByRole('radio', { name: 'RGB' }));
    expect(screen.queryByRole('textbox', { name: 'Hex' })).toBeNull();
    expect(['Red', 'Green', 'Blue'].map((name) => field(name).value)).toEqual(['51', '102', '153']);

    fireEvent.change(field('Red'), { target: { value: '300' } });
    expect(field('Red').getAttribute('data-draft-active')).toBe('true');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(field('Red'), { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('#ff6699');
    expect(onDone).not.toHaveBeenCalled();

    onChange.mockClear();
    fireEvent.change(field('Green'), { target: { value: '7' } });
    fireEvent.keyDown(field('Green'), { key: 'Escape' });
    expect(field('Green').value).toBe('102');
    fireEvent.change(field('Green'), { target: { value: '' } });
    fireEvent.blur(field('Green'));
    expect(field('Green').value).toBe('102');
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.keyDown(field('Blue'), { key: 'ArrowUp', shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith('#ff66a3');
    fireEvent.keyDown(field('Blue'), { key: 'Enter' });
    expect(onDone).toHaveBeenCalledTimes(1);

    unmount();
    render(<ColorPickerPanel onChange={() => {}} value="#336699" />);
    expect(field('Red').value).toBe('51');
  });

  it('edits HSL channels and keeps the hue through grey', () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel onChange={onChange} value="#336699" />);
    fireEvent.click(screen.getByRole('radio', { name: 'HSL' }));
    expect([field('Hue degrees').value, field('Saturation percent').value, field('Lightness percent').value]).toEqual(['210', '50', '40']);
    const type = (name: string, value: string) => {
      fireEvent.change(field(name), { target: { value } });
      fireEvent.blur(field(name));
    };
    type('Saturation percent', '0%');
    expect(onChange).toHaveBeenLastCalledWith('#666666');
    type('Saturation percent', '50');
    expect(onChange).toHaveBeenLastCalledWith('#336699');
  });

  it('leaves a bare number pasted into a channel to that channel', () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel onChange={onChange} value="#336699" />);
    fireEvent.click(screen.getByRole('radio', { name: 'RGB' }));
    const paste = (text: string) => fireEvent.paste(field('Red'), { clipboardData: { getData: () => text } });
    paste('123');
    expect(onChange).not.toHaveBeenCalled();
    paste('#12ab34');
    expect(onChange).toHaveBeenLastCalledWith('#12ab34');
  });
});

describe('ColorPickerPanel paste, eyedropper and handle', () => {
  it('applies a pasted hex anywhere in the panel, keeping opacity when the paste has none', () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel alpha onChange={onChange} value="#33669980" />);
    const paste = (target: Element, text: string) => {
      const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
      event.clipboardData = { getData: () => text };
      target.dispatchEvent(event);
      return event;
    };
    expect(paste(screen.getByRole('slider', { name: 'Hue' }), '#ff8800').defaultPrevented).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith('#ff880080');
    paste(screen.getByRole('slider', { name: 'Saturation and brightness' }), '12ab34cc');
    expect(onChange).toHaveBeenLastCalledWith('#12ab34cc');
    onChange.mockClear();
    expect(paste(screen.getByRole('slider', { name: 'Hue' }), 'not a colour').defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('hides the eyedropper without window.EyeDropper and applies the picked colour with it', async () => {
    const { unmount } = render(<ColorPickerPanel onChange={() => {}} value="#000000" />);
    expect(screen.queryByRole('button', { name: 'Pick color from screen' })).toBeNull();
    unmount();
    const open = vi.fn().mockResolvedValue({ sRGBHex: '#12ab34' });
    (window as unknown as { EyeDropper: unknown }).EyeDropper = class { open = open; };
    try {
      const onChange = vi.fn();
      const onEyedroppingChange = vi.fn();
      render(<ColorPickerPanel onChange={onChange} onEyedroppingChange={onEyedroppingChange} value="#000000" />);
      const eyedropper = screen.getByRole('button', { name: 'Pick color from screen' });
      expect(eyedropper.getAttribute('data-state')).toBe('closed');
      fireEvent.focus(eyedropper);
      expect(document.querySelector('[data-gimpshop-tooltip="true"] [role="tooltip"]')?.textContent).toBe('Pick color from screen');
      fireEvent.click(eyedropper);
      await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('#12ab34'));
      expect(open).toHaveBeenCalledTimes(1);
      expect(onEyedroppingChange.mock.calls).toEqual([[true], [false]]);
    } finally {
      delete (window as unknown as { EyeDropper?: unknown }).EyeDropper;
    }
  });

  it('draws round handles with a contrasting dark ring around the white one', () => {
    render(<ColorPickerPanel onChange={() => {}} value="#ffffff" />);
    const thumb = document.querySelector('[data-color-picker-thumb]')!;
    expect(thumb.className).toContain('rounded-full');
    expect(thumb.className).toContain('border-white');
    expect(thumb.className).toContain('rgba(0,0,0,0.45)');
  });
});
