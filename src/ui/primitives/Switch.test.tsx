// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Switch } from './Switch';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

describe('Switch', () => {
  it('is a native checkbox with the switch role, reporting event.target.checked', () => {
    const onChange = vi.fn((event: { target: { checked: boolean } }) => event.target.checked);
    render(<Switch checked={false} label="Show rulers" onChange={onChange} />);
    const control = screen.getByRole<HTMLInputElement>('switch', { name: 'Show rulers' });
    expect(control.type).toBe('checkbox');
    fireEvent.click(control);
    expect(onChange).toHaveReturnedWith(true);
  });

  it('refuses a change while disabled with a reason, and stays focusable', () => {
    const onChange = vi.fn();
    render(<TooltipProvider><Switch checked disabled disabledReason="Managed by your organisation." label="Sync" onChange={onChange} /></TooltipProvider>);
    const control = screen.getByRole<HTMLInputElement>('switch', { name: 'Sync' });
    control.focus();
    expect(document.activeElement).toBe(control);
    fireEvent.click(control);
    expect(onChange).not.toHaveBeenCalled();
    expect(control.checked).toBe(true);
    expect(document.getElementById(control.getAttribute('aria-describedby')!)?.textContent).toBe('Managed by your organisation.');
  });
});
