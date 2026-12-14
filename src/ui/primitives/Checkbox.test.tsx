// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Checkbox } from './Checkbox';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

describe('Checkbox', () => {
  it('stays a native checkbox, so forms that read event.target.checked keep working', () => {
    const seen: boolean[] = [];
    function Host() {
      const [on, setOn] = useState(false);
      return <Checkbox checked={on} label="Include warnings" onChange={(event) => { seen.push(event.target.checked); setOn(event.target.checked); }} />;
    }
    render(<Host />);
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Include warnings' });
    expect(box.type).toBe('checkbox');
    fireEvent.click(box);
    expect(seen).toEqual([true]);
    expect(box.checked).toBe(true);
    // The label row is the hit target too.
    fireEvent.click(screen.getByText('Include warnings'));
    expect(seen).toEqual([true, false]);
  });

  it('sets the indeterminate DOM property, which React does not pass as an attribute', () => {
    const { rerender } = render(<Checkbox checked={false} indeterminate label="All layers" onChange={() => {}} />);
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: 'All layers' });
    expect(box.indeterminate).toBe(true);
    expect(box.hasAttribute('indeterminate')).toBe(false);
    rerender(<Checkbox checked indeterminate={false} label="All layers" onChange={() => {}} />);
    expect(box.indeterminate).toBe(false);
  });

  it('ties the description to the input', () => {
    render(<Checkbox description="Runs on this device." label="Cut out" onChange={() => {}} />);
    const box = screen.getByRole('checkbox', { name: 'Cut out' });
    expect(document.getElementById(box.getAttribute('aria-describedby')!)?.textContent).toBe('Runs on this device.');
  });

  it('keeps a refused checkbox focusable, unchanged, and described by its reason', () => {
    const onChange = vi.fn();
    render(<TooltipProvider><Checkbox checked={false} disabled disabledReason="Select a layer first." label="Lock" onChange={onChange} /></TooltipProvider>);
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Lock' });
    expect(box.disabled).toBe(false);
    expect(box.getAttribute('aria-disabled')).toBe('true');
    box.focus();
    expect(document.activeElement).toBe(box);
    fireEvent.click(box);
    expect(onChange).not.toHaveBeenCalled();
    expect(box.checked).toBe(false);
    expect(document.getElementById(box.getAttribute('aria-describedby')!)?.textContent).toBe('Select a layer first.');
  });

  it('is natively disabled without a reason', () => {
    render(<Checkbox disabled label="Lock" onChange={() => {}} />);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Lock' }).disabled).toBe(true);
  });
});
