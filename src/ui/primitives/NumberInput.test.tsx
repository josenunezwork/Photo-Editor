// @vitest-environment jsdom
/**
 * The Inspector's two busiest numeric cells sit in fixed 56px and 68px grid
 * tracks and pass `label=""` because the row above already prints the label.
 * These tests pin the two things that let those cells state their value: the
 * visible label span exists only when there is a label to show, and neither the
 * row nor the input refuses to shrink.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { NumberInput } from './NumberInput';
import { TooltipProvider } from './Tooltip';

afterEach(() => {
  cleanup();
});

function labelRowOf(control: HTMLElement): HTMLElement {
  const row = control.closest('label');
  if (!(row instanceof HTMLElement)) throw new Error('The NumberInput did not render a label row.');
  return row;
}

describe('NumberInput visible label', () => {
  it('renders no label span for an empty label while keeping the accessible name', () => {
    render(<NumberInput aria-label="Exposure value" label="" max={8} min={-8} readOnly value={2} />);
    const input = screen.getByRole('spinbutton', { name: 'Exposure value' });

    expect(labelRowOf(input).querySelectorAll('span')).toHaveLength(0);
    expect(labelRowOf(input).textContent).toBe('');
  });

  it('sizes the visible label to its text without letting it shrink', () => {
    render(<NumberInput label="W" readOnly value={1600} />);
    const input = screen.getByRole('spinbutton', { name: 'W' });
    const span = labelRowOf(input).querySelector('span');

    expect(span?.textContent).toBe('W');
    expect(span?.className).toContain('min-w-[24px]');
    expect(span?.className).toContain('shrink-0');
    expect(span?.className).toContain('whitespace-nowrap');
  });

  it('lets both the row and the input shrink inside a fixed grid track', () => {
    render(<NumberInput aria-label="Exposure value" label="" readOnly value={2} />);
    const input = screen.getByRole('spinbutton', { name: 'Exposure value' });

    expect(labelRowOf(input).className).toContain('min-w-0');
    expect(input.className).toContain('min-w-0');
  });
});

describe('NumberInput disabled readout', () => {
  it('drops the empty label span and keeps the same input as the readout', () => {
    render(
      <TooltipProvider>
        <NumberInput aria-label="Exposure value" disabled disabledTooltip="Select an effect first." label="" value={2} />
      </TooltipProvider>,
    );
    const readout = screen.getByRole('spinbutton', { name: 'Exposure value: 2' });

    expect(readout.tagName).toBe('INPUT');
    expect(readout.getAttribute('aria-valuetext')).toBe('2');
    expect(readout.getAttribute('aria-disabled')).toBe('true');
    expect(readout.className).toContain('min-w-0');
    expect(labelRowOf(readout).querySelectorAll('span')).toHaveLength(0);
    expect((readout as HTMLInputElement).value).toBe('2');
  });

  it('still shows a visible label beside the readout when one is supplied', () => {
    render(
      <TooltipProvider>
        <NumberInput disabled disabledTooltip="Select an effect first." label="W" value={1600} />
      </TooltipProvider>,
    );
    const readout = screen.getByRole('spinbutton', { name: 'W: 1600' });

    expect(labelRowOf(readout).querySelectorAll('span')).toHaveLength(1);
    expect(labelRowOf(readout).textContent).toBe('W');
    expect((readout as HTMLInputElement).value).toBe('1600');
  });

  it('keeps the live field box: the readout is the same input with the same class', () => {
    render(
      <TooltipProvider>
        <NumberInput aria-label="Exposure value" disabled disabledTooltip="Select an effect first." label="" value={2} />
      </TooltipProvider>,
    );
    const readout = screen.getByRole('spinbutton', { name: 'Exposure value: 2' });

    // The disabled state is the live <input>, so it keeps the 28px field box and the
    // disabled styling instead of a stand-in that has to re-declare its own box.
    expect(readout.className).toContain('h-7');
    expect(readout.className).toContain('w-full');
    expect(readout.className).toContain('cursor-default');
    expect(readout.className).toContain('bg-[var(--button-disabled-fill)]');
    expect(readout.className).toContain('text-[var(--button-disabled-text)]');
    expect(readout.className).toContain('opacity-100');
    expect(readout.className).not.toMatch(/cursor-not-allowed|opacity-40/);
    expect(readout.hasAttribute('disabled')).toBe(false);
  });

  it('keeps those display utilities off the live input, which shares the same class string', () => {
    render(<NumberInput label="W" readOnly value={1600} />);
    const input = screen.getByRole('spinbutton', { name: 'W' });

    // `display: flex` on an <input> is not a no-op in Chromium, so the shared class never carries it.
    expect(input.className).not.toContain('flex');
    expect(input.className).not.toContain('justify-end');
  });
});

describe('NumberInput inline variant sizing', () => {
  it('gives one- and two-digit values breathing room while keeping the max width and right alignment', () => {
    render(<NumberInput aria-label="Threshold" label="" max={255} min={0} readOnly value={8} variant="inline" />);
    const input = screen.getByRole('spinbutton', { name: 'Threshold' });
    const tokens = input.className.split(/\s+/);

    expect(tokens).toContain('min-w-[4.5ch]');
    expect(tokens).toContain('px-1.5');
    expect(tokens).toContain('max-w-[9ch]');
    expect(tokens).toContain('text-right');
    expect(tokens).toContain('[field-sizing:content]');
    expect(tokens).toContain('supports-[field-sizing:content]:w-auto');
    expect(tokens).not.toContain('min-w-[3ch]');
    expect(tokens).not.toContain('min-w-0');
    expect(tokens).not.toContain('px-1');
  });

  it('leaves the default field variant untouched', () => {
    render(<NumberInput aria-label="Width" label="W" readOnly value={1600} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' });
    const tokens = input.className.split(/\s+/);

    expect(tokens).toContain('h-7');
    expect(tokens).toContain('w-full');
    expect(tokens).toContain('min-w-0');
    expect(tokens).toContain('px-2');
    expect(tokens).toContain('text-right');
    expect(tokens).not.toContain('min-w-[4.5ch]');
    expect(tokens).not.toContain('px-1.5');
    expect(tokens).not.toContain('[field-sizing:content]');
  });

  it('ends a flush inline value on the line the slider track ends on', () => {
    render(<>
      <NumberInput aria-label="Flush" flush label="" readOnly value={12} variant="inline" />
      <NumberInput aria-label="Plain" label="" readOnly value={12} variant="inline" />
    </>);
    const tokens = (name: string) => screen.getByRole('spinbutton', { name }).className.split(/\s+/);

    expect(tokens('Flush')).toContain('-mr-1.5');
    expect(tokens('Plain')).not.toContain('-mr-1.5');
  });
});
