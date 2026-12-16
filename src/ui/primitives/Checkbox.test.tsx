// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Checkbox, ChoiceControl } from './Checkbox';
import { Switch } from './Switch';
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

  it('ties the description to the input and keeps checkbox/radio indent at pl-6', () => {
    render(
      <>
        <Checkbox description="Runs on this device." label="Cut out" onChange={() => {}} />
        <ChoiceControl description="Smaller files." label="JPEG" name="fmt" onChange={() => {}} type="radio" />
      </>,
    );
    const box = screen.getByRole('checkbox', { name: 'Cut out' });
    const boxDescription = document.getElementById(box.getAttribute('aria-describedby')!);
    expect(boxDescription?.textContent).toBe('Runs on this device.');
    expect(boxDescription?.className).toContain('pl-6');
    expect(boxDescription?.className).not.toContain('pl-[calc(30px+0.5rem)]');

    const radio = screen.getByRole('radio', { name: 'JPEG' });
    const radioDescription = document.getElementById(radio.getAttribute('aria-describedby')!);
    expect(radioDescription?.textContent).toBe('Smaller files.');
    expect(radioDescription?.className).toContain('pl-6');
    expect(radioDescription?.className).not.toContain('pl-[calc(30px+0.5rem)]');
  });

  it('indents switch descriptions by track width plus row gap instead of pl-6', () => {
    render(
      <>
        <ChoiceControl description="Visible at 800% zoom and higher." label="Show pixel grid" onChange={() => {}} role="switch" type="checkbox" />
        <Switch description="Treat files as standard sRGB." label="Standard colour (sRGB)" onChange={() => {}} />
      </>,
    );
    for (const [label, expectedText] of [
      ['Show pixel grid', 'Visible at 800% zoom and higher.'],
      ['Standard colour (sRGB)', 'Treat files as standard sRGB.'],
    ]) {
      const control = screen.getByRole('switch', { name: label });
      const description = document.getElementById(control.getAttribute('aria-describedby')!);
      expect(description?.textContent).toBe(expectedText);
      expect(description?.className).toContain('pl-[calc(30px+0.5rem)]');
      expect(description?.className).not.toContain('pl-6');
    }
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

  it('makes the whole row at least 32 px (44 px on a coarse pointer) and tints it on hover', () => {
    render(<Checkbox label="Include warnings" onChange={() => {}} />);
    const row = screen.getByRole('checkbox', { name: 'Include warnings' }).closest('label')!;
    const tokens = row.className.split(/\s+/u);
    expect(tokens).toContain('min-h-8');
    expect(tokens).toContain('[@media(pointer:coarse)]:min-h-11');
    expect(tokens).toContain('hover:bg-[var(--control-fill-hover)]');
    expect(tokens).not.toContain('min-h-7');
  });

  it('keeps a caller-supplied row size and leaves a disabled row untinted and inert', () => {
    render(<Checkbox disabled label="Lock" onChange={() => {}} rowClassName="min-h-11" />);
    const row = screen.getByRole('checkbox', { name: 'Lock' }).closest('label')!;
    expect(row.className).toContain('min-h-11');
    expect(row.className).not.toContain('min-h-8');
    expect(row.className).not.toContain('hover:bg-');
    expect(row.className).toContain('cursor-not-allowed');
  });

  it('draws the check in with a stroke wipe and springs the switch knob, in the control baseline', () => {
    const css = readFileSync('src/index.css', 'utf8');
    expect(css).toMatch(/@keyframes check-draw \{[^}]*clip-path: inset\(0 100% 0 0\)/);
    expect(css).toMatch(/:indeterminate\)::before \{\s*animation: check-draw var\(--motion-base\)/);
    expect(css).toMatch(/role='switch'\]\)::before \{[^}]*transition: transform var\(--motion-base\) cubic-bezier\(0\.34, 1\.45/);
  });
});
