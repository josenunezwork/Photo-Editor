// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ColorPickerPanel, resetRecentPickerColors } from './ColorPickerPopover';
import { ColorSwatch } from './ColorSwatch';

afterEach(cleanup);
beforeEach(resetRecentPickerColors);

const hexField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });

describe('hex field draft', () => {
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
});
