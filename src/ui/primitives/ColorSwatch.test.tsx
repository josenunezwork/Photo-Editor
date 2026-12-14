// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ColorSwatch } from './ColorSwatch';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

describe('ColorSwatch', () => {
  it('is the native colour input under the swatch, named by its label', () => {
    const onChange = vi.fn();
    render(<ColorSwatch label="Shadow colour" onChange={onChange} value="#336699" />);
    const input = screen.getByLabelText<HTMLInputElement>('Shadow colour');
    expect(input.type).toBe('color');
    expect(input.value).toBe('#336699');
    fireEvent.change(input, { target: { value: '#ff0000' } });
    expect(onChange).toHaveBeenCalledWith('#ff0000');
  });

  it('takes its name from aria-label when the label is hidden', () => {
    render(<ColorSwatch hideLabel label="Fill colour" onChange={() => {}} value="#000000" />);
    expect(screen.getByLabelText('Fill colour').getAttribute('type')).toBe('color');
    expect(screen.queryByText('Fill colour')).toBeNull();
  });

  it('refuses to open or change while disabled with a reason', () => {
    const onChange = vi.fn();
    render(<TooltipProvider><ColorSwatch disabled disabledReason="Turn the stroke on first." label="Stroke colour" onChange={onChange} value="#000000" /></TooltipProvider>);
    const input = screen.getByLabelText<HTMLInputElement>('Stroke colour');
    expect(input.disabled).toBe(false);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    input.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    fireEvent.change(input, { target: { value: '#ff0000' } });
    expect(onChange).not.toHaveBeenCalled();
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe('Turn the stroke on first.');
  });
});
