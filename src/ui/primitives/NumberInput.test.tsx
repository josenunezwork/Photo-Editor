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
  it('drops the empty label span but keeps the spinbutton readout intact', () => {
    render(
      <TooltipProvider>
        <NumberInput aria-label="Exposure value" disabled disabledTooltip="Select an effect first." label="" value={2} />
      </TooltipProvider>,
    );
    const readout = screen.getByRole('spinbutton', { name: 'Exposure value: 2' });

    expect(readout.getAttribute('aria-valuetext')).toBe('2');
    expect(readout.className).toContain('min-w-0');
    expect(readout.querySelectorAll('span')).toHaveLength(1);
    expect(readout.textContent).toBe('2');
  });

  it('still shows a visible label beside the readout when one is supplied', () => {
    render(
      <TooltipProvider>
        <NumberInput disabled disabledTooltip="Select an effect first." label="W" value={1600} />
      </TooltipProvider>,
    );
    const readout = screen.getByRole('spinbutton', { name: 'W: 1600' });

    expect(readout.querySelectorAll('span')).toHaveLength(2);
    expect(readout.textContent).toBe('W1600');
  });
});
