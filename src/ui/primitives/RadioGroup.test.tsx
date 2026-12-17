// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RadioGroup } from './RadioGroup';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

const OPTIONS = [
  { value: 'png', label: 'PNG' },
  { value: 'jpeg', label: 'JPEG', description: 'Smaller files, no transparency.' },
  { value: 'webp', label: 'WebP', disabled: true, disabledReason: 'This browser cannot write WebP.' },
];

describe('RadioGroup', () => {
  it('names the group and reports the chosen value', () => {
    const onValueChange = vi.fn();
    render(<TooltipProvider><RadioGroup label="Format" onValueChange={onValueChange} options={OPTIONS} value="png" /></TooltipProvider>);
    const group = screen.getByRole('radiogroup', { name: 'Format' });
    expect(group).toBeTruthy();
    const radios = screen.getAllByRole<HTMLInputElement>('radio');
    expect(radios.map((radio) => radio.checked)).toEqual([true, false, false]);
    // One shared name, so the browser roves focus with the arrow keys and keeps one tab stop.
    expect(new Set(radios.map((radio) => radio.name)).size).toBe(1);
    fireEvent.click(screen.getByRole('radio', { name: 'JPEG' }));
    expect(onValueChange).toHaveBeenCalledWith('jpeg');
  });

  it('refuses a disabled option with its reason and keeps it reachable', () => {
    const onValueChange = vi.fn();
    render(<TooltipProvider><RadioGroup label="Format" onValueChange={onValueChange} options={OPTIONS} value="png" /></TooltipProvider>);
    const webp = screen.getByRole<HTMLInputElement>('radio', { name: 'WebP' });
    expect(webp.disabled).toBe(false);
    expect(webp.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(webp);
    expect(onValueChange).not.toHaveBeenCalled();
    expect(webp.checked).toBe(false);
    expect(document.getElementById(webp.getAttribute('aria-describedby')!)?.textContent).toBe('This browser cannot write WebP.');
  });
});
