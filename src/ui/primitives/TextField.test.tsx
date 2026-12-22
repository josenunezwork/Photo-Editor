// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { TextField } from './TextField';
import { TEXT_FIELD_CLASS } from './textFieldClass';

afterEach(cleanup);

const described = (field: HTMLElement) => (field.getAttribute('aria-describedby') ?? '').split(' ')
  .map((id) => document.getElementById(id)?.textContent).join(' ');

describe('TextField', () => {
  it('is named by its label and described by its note', () => {
    render(<TextField defaultValue="Sky" label="Name" note="Currently Sky" />);
    const field = screen.getByRole('textbox', { name: 'Name' });
    expect(described(field)).toBe('Currently Sky');
    expect(field.hasAttribute('aria-invalid')).toBe(false);
  });

  it('shows an error in place of the note, marks the field and keeps the caller description', () => {
    render(<><p id="help">Up to 80 letters</p><TextField aria-describedby="help" error="Name is taken" label="Name" note="Quiet" /></>);
    const field = screen.getByRole('textbox', { name: 'Name' });
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(described(field)).toBe('Up to 80 letters Name is taken');
    expect(screen.queryByText('Quiet')).toBeNull();
  });

  it('is 32 px in a dialog and 28 px in a panel', () => {
    expect(TEXT_FIELD_CLASS.dialog.split(' ')).toContain('h-8');
    expect(TEXT_FIELD_CLASS.panel.split(' ')).toContain('h-7');
  });
});
