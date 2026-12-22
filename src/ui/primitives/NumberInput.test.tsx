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

afterEach(() => {
  cleanup();
});


describe('NumberInput disabled readout', () => {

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
