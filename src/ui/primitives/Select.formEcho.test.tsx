// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { Select } from './Select';

const formats = [
  { value: 'png', label: 'PNG' },
  { value: 'jpeg', label: 'JPEG' },
];

const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
});
afterAll(() => {
  if (originalScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollIntoView);
  else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});
afterEach(cleanup);

/** A Select inside a form, as Export Image's Format is, whose value code can set (a preset) as well as a person. */
function FormatInForm({ onChange }: { onChange: (value: string) => void }) {
  const [format, setFormat] = useState('png');
  return <form>
    <Select label="Export format" options={formats} value={format}
      onChange={(next) => { onChange(next); setFormat(next); }} />
    <button type="button" onClick={() => setFormat('jpeg')}>Apply preset</button>
    <output aria-label="Format state">{format}</output>
  </form>;
}

describe('Select inside a form', () => {
  // Real app, 2026-12-13: a fresh Export Image dialog on a PNG photo applied the Web preset (JPEG), and Radix's
  // hidden native <select> (rendered for form controls) echoed a change event for a value it had no option for,
  // because the list items mount on first open. The echo reverted Format to PNG and the picker read "Modified settings".
  it('keeps a value set by code before the list was ever opened', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup({ delay: null });
    render(<FormatInForm onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Apply preset' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Format state').textContent).toBe('jpeg');
  });

  it('still reports a choice made through the open list', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup({ delay: null });
    render(<FormatInForm onChange={onChange} />);
    screen.getByRole('combobox', { name: 'Export format' }).focus();
    await user.keyboard('{ArrowDown}');
    fireEvent.keyDown(await screen.findByRole('option', { name: 'JPEG' }), { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('jpeg');
    expect(screen.getByLabelText('Format state').textContent).toBe('jpeg');
    // Once the list has mounted, a value set by code still stands.
    await user.click(screen.getByRole('button', { name: 'Apply preset' }));
    expect(onChange.mock.calls.every(([value]) => value === 'jpeg')).toBe(true);
  });
});
