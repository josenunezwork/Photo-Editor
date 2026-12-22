// @vitest-environment jsdom
/**
 * A typed adjustment value outside the slider's range: Brightness-Contrast typing 600 (range -100%..100%) once turned
 * the photo black with no hint. Enter or blur clamps to the range, the field shows the clamped number, and one line
 * says why, for single sliders and for the per-range rows (Color Balance, Hue-Saturation).
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getOpDefinition, type SliderParamSpec } from '@/engine/ops/registry';
import { TooltipProvider } from '@/ui/primitives';

import { ScalarSliderControl } from './ParameterSliderControls';
import { ArraySliderEntryControl } from './ParamControl';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: () => {} },
    hasPointerCapture: { configurable: true, value: () => false },
    releasePointerCapture: { configurable: true, value: () => {} },
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function sliderSpec(op: Parameters<typeof getOpDefinition>[0], name: string): SliderParamSpec {
  const spec = getOpDefinition(op).params.find(param => param.name === name);
  if (spec?.kind !== 'slider') throw new Error(op + ' ' + name + ' is a slider');
  return spec;
}

async function type(user: ReturnType<typeof userEvent.setup>, field: HTMLInputElement, text: string, end: 'Enter' | 'blur') {
  await user.tripleClick(field);
  await user.keyboard(text);
  if (end === 'Enter') await user.keyboard('{Enter}');
  else act(() => field.blur());
}

describe('Brightness-Contrast typed out of range', () => {
  const brightness = sliderSpec('brightness-contrast', 'brightness');

  function Row({ commits }: { commits: number[] }) {
    const [value, setValue] = useState(0);
    return <TooltipProvider><ScalarSliderControl createGesture={() => null} spec={brightness} value={value}
      onSet={(next) => { commits.push(next); setValue(next); }} /></TooltipProvider>;
  }

  it('clamps 600 on Enter and -1000 on blur to the range, shows it in percent, and stores the share', async () => {
    const commits: number[] = [];
    render(<Row commits={commits} />);
    const user = userEvent.setup();
    const field = screen.getByRole('spinbutton', { name: 'Brightness value' }) as HTMLInputElement;

    await type(user, field, '600', 'Enter');
    expect(commits).toEqual([1]);
    expect(field.value).toBe('100');
    expect(screen.getByRole('status').textContent).toBe('Brightness set to the 100% maximum.');

    await type(user, field, '-1000', 'blur');
    expect(commits).toEqual([1, -1]);
    expect(field.value).toBe('-100');
    expect(screen.getByRole('status').textContent).toBe('Brightness set to the -100% minimum.');
  });
});

describe('Color Balance range row typed out of range', () => {
  const cyanRed = sliderSpec('color-balance', 'cyanRed');

  function Row({ commits }: { commits: number[][] }) {
    const [value, setValue] = useState([0, 0, 0]);
    return <TooltipProvider><ArraySliderEntryControl createGesture={() => null} index={1} label="Midtones" spec={cyanRed}
      value={value} onSet={(next) => { commits.push(next); setValue(next); }} /></TooltipProvider>;
  }

  it('clamps 600 to 100%, says why, and a valid entry clears the line', async () => {
    const commits: number[][] = [];
    render(<Row commits={commits} />);
    const user = userEvent.setup();
    const field = screen.getByRole('spinbutton', { name: 'Cyan / Red Midtones value' }) as HTMLInputElement;

    await type(user, field, '600', 'Enter');
    expect(commits).toEqual([[0, 1, 0]]);
    expect(field.value).toBe('100');
    expect(screen.getByRole('status').textContent).toBe('Cyan / Red Midtones set to the 100% maximum.');

    await type(user, field, '50%', 'Enter');
    expect(commits).toEqual([[0, 1, 0], [0, 0.5, 0]]);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
