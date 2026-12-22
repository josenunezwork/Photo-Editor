// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { sessionCropRect, useCropSession } from '@/tools/cropSession';
import { cropActionStripCopy as COPY } from '@/ui/canvas/overlay/cropActionStripCopy';

import { CropSessionOptions, cropOrientationLabel } from './CropSessionOptions';
import { cropSessionOptionsCopy as WORDS } from './cropSessionOptionsCopy';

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

  it.each(['0', '10001', '-3'])('keeps %s with a visible reason and does not commit on blur or Enter', async (value) => {
    const user = userEvent.setup();
    const { field, restart, currentFrame } = renderOptions();

    await user.click(field);
    fireEvent.change(field, { target: { value } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(screen.getByRole('alert').textContent).toBe(WORDS.outOfRange);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    await user.tab();

    expect(field.value).toBe(value);
    expect(screen.getByRole('alert').textContent).toBe(WORDS.outOfRange);
    expect(restart).not.toHaveBeenCalled();
    expect(currentFrame()).toBe(refined);
    expect(useCropSession.getState()[key]).toBe(initial);

    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(field.valueAsNumber).toBe(initial);
  });

  it('commits once on Enter without the key reaching a parent listener', async () => {
    const user = userEvent.setup();
    const { field, restart, currentFrame } = renderOptions();
    const windowKeys = vi.fn();
    window.addEventListener('keydown', windowKeys);
    try {
      await user.click(field);
      await user.clear(field);
      await user.type(field, `${changed}{Enter}`);

      expect(useCropSession.getState()[key]).toBe(changed);
      expect(restart).toHaveBeenCalledTimes(1);
      const { w, h } = currentFrame();
      expect(w / h).toBeCloseTo(flipped ? changed / 3 : changed / 2);
      await user.tab();
      expect(restart).toHaveBeenCalledTimes(1);
      expect(windowKeys.mock.calls.filter(([event]) => (event as KeyboardEvent).key === 'Enter')).toHaveLength(0);
    } finally {
      window.removeEventListener('keydown', windowKeys);
    }
  });

  it('restores the field on Escape without committing or bubbling', async () => {
    const user = userEvent.setup();
    const { field, restart } = renderOptions();
    const windowKeys = vi.fn();
    window.addEventListener('keydown', windowKeys);
    try {
      await user.click(field);
      await user.clear(field);
      await user.type(field, `${changed}{Escape}`);
      expect(field.valueAsNumber).toBe(initial);
      await user.tab();
      expect(restart).not.toHaveBeenCalled();
      expect(useCropSession.getState()[key]).toBe(initial);
      expect(windowKeys.mock.calls.filter(([event]) => (event as KeyboardEvent).key === 'Escape')).toHaveLength(0);
    } finally {
      window.removeEventListener('keydown', windowKeys);
    }
  });
});

describe('cropOrientationLabel', () => {
  const custom = { custom: true, width: 4, height: 3, flipped: false };
  it.each([
    [custom, 'free', 'Now 4 : 3 landscape'],
    [{ ...custom, flipped: true }, 'free', 'Now 3 : 4 portrait'],
    [{ ...custom, width: 2, height: 2 }, 'free', 'Now 2 : 2 square'],
    [{ ...custom, width: 1.333333 }, 'free', 'Now 1.33 : 3 portrait'],
    [{ ...custom, custom: false }, '16:9', 'Now 16 : 9 landscape'],
    [{ ...custom, custom: false, flipped: true }, '16:9', 'Now 9 : 16 portrait'],
    [{ ...custom, custom: false }, 'free', WORDS.freeRatio],
    [{ ...custom, custom: false, flipped: true }, 'original', WORDS.originalRatioTurned],
  ] as const)('%o with %s reads %s', (session, preset, label) => {
    expect(cropOrientationLabel(session, preset)).toBe(label);
  });
});

describe('Custom ratio', () => {
  it('does not bring back a stale out-of-range alert when Ratio leaves Custom and returns', async () => {
    const user = userEvent.setup();
    useCropSession.setState({ custom: true });
    render(<CropSessionOptions restart={vi.fn()} />);
    const width = screen.getByRole('spinbutton', { name: COPY.customWidth });
    await user.click(width);
    fireEvent.change(width, { target: { value: '0' } });
    fireEvent.blur(width);
    expect(screen.getByRole('alert')).toBeTruthy();

    act(() => { useCropSession.setState({ custom: false }); });
    expect(screen.queryByRole('spinbutton')).toBeNull();
    act(() => { useCropSession.setState({ custom: true }); });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('spinbutton', { name: COPY.customWidth }).hasAttribute('aria-invalid')).toBe(false);
  });
});

describe('Flip', () => {
  const press = () => {
    const restart = vi.fn();
    render(<CropSessionOptions restart={restart} />);
    const flip = screen.getByRole('button', { name: COPY.flip });
    fireEvent.click(flip);
    return { flip, restart };
  };

  it('turns a ratio with two different sides', () => {
    useCropSession.setState({ custom: true, width: 3, height: 2, flipped: false });
    const { flip, restart } = press();
    expect(restart).toHaveBeenCalledOnce();
    // The two fields swap, so they always read as the box is.
    expect(useCropSession.getState()).toMatchObject({ width: 2, height: 3, flipped: false });
    expect(flip.hasAttribute('aria-pressed')).toBe(false);
  });

  it('turns a listed ratio, and shows that it is turned', () => {
    useEditorStore.getState().updateToolOptions({ cropAspectRatio: '4:5' });
    try {
      const { flip, restart } = press();
      expect(restart).toHaveBeenCalledOnce();
      expect(useCropSession.getState().flipped).toBe(true);
      expect(flip.getAttribute('aria-pressed')).toBe('true');
    } finally {
      useEditorStore.getState().updateToolOptions({ cropAspectRatio: 'free' });
    }
  });

  it('refuses a ratio that reads the same turned, without redrawing the box', () => {
    useCropSession.setState({ custom: true, width: 2, height: 2, flipped: false });
    const { flip, restart } = press();
    expect(flip.getAttribute('aria-disabled')).toBe('true');
    expect(restart).not.toHaveBeenCalled();
    expect(useCropSession.getState().flipped).toBe(false);
  });

  it('refuses Free, where there is no ratio to turn', () => {
    useCropSession.setState({ custom: false, flipped: false });
    const { flip, restart } = press();
    expect(flip.getAttribute('aria-disabled')).toBe('true');
    expect(restart).not.toHaveBeenCalled();
  });
});

it('an arrow steps a ratio side by 0.1, and by 1 with Shift, committing once on leaving the field', () => {
  useCropSession.setState({ custom: true, width: 3, height: 2 });
  const restart = vi.fn();
  render(<CropSessionOptions restart={restart} />);
  const field = screen.getByRole<HTMLInputElement>('spinbutton', { name: COPY.customWidth });
  fireEvent.keyDown(field, { key: 'ArrowUp' });
  fireEvent.keyDown(field, { key: 'ArrowUp', shiftKey: true });
  expect(field.value).toBe('4.1');
  expect(restart).not.toHaveBeenCalled();
  fireEvent.blur(field);
  expect(useCropSession.getState().width).toBe(4.1);
  expect(restart).toHaveBeenCalledTimes(1);
});
