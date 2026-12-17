// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Select } from './Select';

afterEach(cleanup);

const options = [{ value: 'a', label: 'Short' }];

describe('Select triggerTitle', () => {
  it('renders triggerTitle as the trigger title and follows updates', () => {
    const { rerender } = render(<Select label="Pick" options={options} triggerTitle="Full label one" value="a" />);
    expect(screen.getByRole('combobox', { name: 'Pick' }).getAttribute('title')).toBe('Full label one');
    rerender(<Select label="Pick" options={options} triggerTitle="Full label two" value="a" />);
    expect(screen.getByRole('combobox', { name: 'Pick' }).getAttribute('title')).toBe('Full label two');
  });

  it('sets no title when triggerTitle is omitted', () => {
    render(<Select label="Pick" options={options} value="a" />);
    expect(screen.getByRole('combobox', { name: 'Pick' }).hasAttribute('title')).toBe(false);
  });
});
