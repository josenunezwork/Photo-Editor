// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { sessionCropRect, useCropSession } from '@/tools/cropSession';
import { cropActionStripCopy as COPY } from '@/ui/canvas/overlay/cropActionStripCopy';

import { CropSessionOptions } from './CropSessionOptions';

const initialSession = useCropSession.getState();
const canvas = { width: 1000, height: 1000 };

afterEach(() => {
  cleanup();
  useCropSession.setState(initialSession);
});

describe.each([
  { key: 'width', label: COPY.customWidth, nextLabel: COPY.customHeight, flipped: false, initial: 3, changed: 4 },
  { key: 'height', label: COPY.customHeight, nextLabel: COPY.flip, flipped: true, initial: 2, changed: 5 },
] as const)('$label', ({ key, label, nextLabel, flipped, initial, changed }) => {
  const refined = { x: 125, y: 90, w: 150, h: flipped ? 225 : 100 };

  function renderOptions() {
    useCropSession.setState({ custom: true, flipped });
    let frame = refined;
    const restart = vi.fn(() => { frame = sessionCropRect('free', canvas); });
    render(<CropSessionOptions restart={restart} />);
    const field = screen.getByRole<HTMLInputElement>('spinbutton', { name: label });
    const nextControl = screen.getByRole(key === 'width' ? 'spinbutton' : 'button', { name: nextLabel });
    const blur = vi.fn();
    field.addEventListener('blur', blur);
    return { field, nextControl, blur, restart, currentFrame: () => frame };
  }

  it.each([
    { name: 'no edit', values: [] },
    { name: 'equivalent text', values: [`${initial}.0`] },
    { name: 'an edit reverted to the initial value', values: [`${changed}`, `${initial}`] },
    { name: 'a blank field after typing a different value', values: [`${changed}`, ''] },
    { name: 'a value below the minimum', values: ['0'] },
    { name: 'a value above the maximum', values: ['10001'] },
  ])('keeps the refined frame and tab order after $name', async ({ values }) => {
    const user = userEvent.setup();
    const { field, nextControl, blur, restart, currentFrame } = renderOptions();

    await user.click(field);
    for (const value of values) fireEvent.change(field, { target: { value } });
    await user.tab();

    expect(blur).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(nextControl);
    expect(currentFrame()).toBe(refined);
    expect(restart).not.toHaveBeenCalled();
    expect(useCropSession.getState()[key]).toBe(initial);
    expect(field.valueAsNumber).toBe(initial);
  });

  it('commits a valid change once and rebuilds with the new ratio', async () => {
    const user = userEvent.setup();
    const { field, blur, restart, currentFrame } = renderOptions();

    await user.click(field);
    await user.clear(field);
    await user.type(field, String(changed));
    expect(useCropSession.getState()[key]).toBe(initial);
    expect(restart).not.toHaveBeenCalled();
    await user.tab();

    expect(blur).toHaveBeenCalledTimes(1);
    expect(useCropSession.getState()[key]).toBe(changed);
    expect(restart).toHaveBeenCalledTimes(1);
    const { w, h } = currentFrame();
    expect(w / h).toBeCloseTo(flipped ? changed / 3 : changed / 2);
  });
});
