// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ColorPickerPanel, resetRecentPickerColors } from './ColorPickerPopover';
import { ColorSwatch } from './ColorSwatch';

afterEach(cleanup);
beforeEach(resetRecentPickerColors);

const hexField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });

describe('hex field draft', () => {
  it('shows the shared field ring, not its own accent inset line', () => {
    render(<ColorPickerPanel onChange={() => {}} value="#000000" />);
    expect(hexField().className).toContain('focus-ring-within');
    expect(hexField().className).not.toContain('focus-visible:shadow');
  });

  it('says nothing while a hex is still being typed; Enter on a short one does', () => {
    render(<ColorPickerPanel onChange={() => {}} value="#000000" />);
    const hex = hexField();
    fireEvent.change(hex, { target: { value: '#33' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(hex.getAttribute('aria-invalid')).toBeNull();
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(screen.getByRole('alert').textContent).toBe('Type a hex colour such as #3366cc.');
    expect(hex.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(hex, { target: { value: '#336' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(hex.getAttribute('aria-invalid')).toBeNull();
  });

  it('reverts a half-typed hex on blur, without an error', () => {
    render(<ColorPickerPanel onChange={() => {}} value="#3366cc" />);
    const hex = hexField();
    fireEvent.change(hex, { target: { value: '#33' } });
    fireEvent.blur(hex);
    expect(hex.value).toBe('#3366cc');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(hex.getAttribute('data-draft-active')).toBeNull();
  });

  it('first Escape reverts the hex draft, the second closes the picker', async () => {
    function Controlled() {
      const [value, setValue] = useState('#336699');
      return <ColorSwatch label="Shadow colour" onChange={setValue} value={value} />;
    }
    render(<Controlled />);
    fireEvent.click(screen.getByRole('button', { name: 'Shadow colour' }));
    const hex = hexField();
    hex.focus();
    fireEvent.change(hex, { target: { value: '#12' } });
    expect(hex.getAttribute('data-draft-active')).toBe('true');
    fireEvent.keyDown(hex, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Shadow colour picker' })).toBeTruthy();
    expect(hex.value).toBe('#336699');
    expect(hex.getAttribute('data-draft-active')).toBeNull();
    fireEvent.keyDown(hex, { key: 'Escape' });
    await act(() => new Promise((resolve) => { setTimeout(resolve, 0); }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('accepts rgb(), bare hex, and CSS variable tokens without truncating at 7 chars and selects text on keyboard focus', () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel onChange={onChange} value="#336699" />);
    const hex = hexField();
    expect(hex.maxLength).toBe(64);

    // Keyboard focus selects the whole #rrggbb value for one-keystroke overwrite.
    fireEvent.focus(hex);
    expect(hex.selectionStart).toBe(0);
    expect(hex.selectionEnd).toBe(hex.value.length);

    fireEvent.change(hex, { target: { value: 'rgb(244, 241, 234)' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('#f4f1ea');

    fireEvent.change(hex, { target: { value: '--brand-bg: F4F3EF;' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('#f4f3ef');

    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    pasteEvent.clipboardData = { getData: () => 'rgb(18 171 52)' };
    fireEvent(hex, pasteEvent);
    expect(pasteEvent.defaultPrevented).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith('#12ab34');

    // Clicking inside an already-focused Hex input must not leave a stale pointer flag that breaks later keyboard focus selection.
    hex.focus();
    fireEvent.pointerDown(hex);
    hex.blur();
    hex.setSelectionRange(0, 0);
    fireEvent.focus(hex);
    expect(hex.selectionStart).toBe(0);
    expect(hex.selectionEnd).toBe(hex.value.length);
  });
});
