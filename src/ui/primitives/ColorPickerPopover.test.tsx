// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ColorPickerPanel, hexToHsva, hsvaToHex, normalizeHex, recentPickerColors, registerPickerRecentColorBridge, rememberPickerColor, resetRecentPickerColors } from './ColorPickerPopover';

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
  it('keeps the newest eight, without duplicates, in memory', () => {
    resetRecentPickerColors();
    for (let i = 0; i < 10; i += 1) rememberPickerColor(`#00000${i}`);
    rememberPickerColor('#000005');
    rememberPickerColor('#00000AFF');
    expect(recentPickerColors()).toEqual(['#00000a', '#000005', '#000009', '#000008', '#000007', '#000006', '#000004', '#000003']);
    rememberPickerColor('nope');
    expect(recentPickerColors()).toHaveLength(8);
    resetRecentPickerColors();
  });

  it('delegates opaque picks to a registered bridge while keeping alpha picks alongside them', () => {
    resetRecentPickerColors();
    let storeRecent = ['#f4f1ea', '#223344'];
    const publish = vi.fn((hex: string) => {
      storeRecent = [hex, ...storeRecent.filter((c) => c !== hex)];
    });
    registerPickerRecentColorBridge({ read: () => storeRecent, publish });
    try {
      expect(recentPickerColors()).toEqual(['#f4f1ea', '#223344']);
      rememberPickerColor('#12ab34');
      expect(publish).toHaveBeenCalledWith('#12ab34');
      expect(recentPickerColors()).toEqual(['#12ab34', '#f4f1ea', '#223344']);

      rememberPickerColor('#ff000080');
      expect(publish).toHaveBeenCalledTimes(1);
      expect(recentPickerColors()).toEqual(['#12ab34', '#f4f1ea', '#223344', '#ff000080']);

      render(<ColorPickerPanel onChange={() => {}} value="#000000" />);
      expect(screen.getByRole('button', { name: 'Use #12ab34' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Use #f4f1ea' })).toBeTruthy();
    } finally {
      registerPickerRecentColorBridge(null);
      resetRecentPickerColors();
    }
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
    expect(screen.getByRole('alert').textContent).toBe('Type a hex color such as #3366cc.');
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
