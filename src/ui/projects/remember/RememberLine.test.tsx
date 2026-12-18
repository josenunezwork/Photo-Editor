// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RememberLine, type RememberLineProps } from './RememberLine';

afterEach(cleanup);

function line(change: Partial<RememberLineProps> = {}) {
  const props: RememberLineProps = { choice: 'keep-size', photos: 7, runs: 3, state: 'offered', onRemember: vi.fn(), onForget: vi.fn(), ...change };
  const view = render(<RememberLine {...props} />);
  return { props, view, show: (next: Partial<RememberLineProps>) => { view.rerender(<RememberLine {...props} {...next} />); } };
}
const sentence = () => screen.getByRole('status').textContent;
const box = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Remember this' });

it('offers an unticked box named "Remember this", described by the count of the person’s own choices', () => {
  const { view } = line();
  expect(sentence()).toBe('You chose Keep Own Size for 7 photos over 3 runs.');
  expect(box().checked).toBe(false);
  expect(box().disabled).toBe(false);
  expect(box().getAttribute('aria-disabled')).toBeNull();
  expect(box().getAttribute('aria-describedby')).toBe(screen.getByRole('status').id);
  expect(screen.queryByRole('button')).toBeNull();
  expect(view.container.querySelector('[data-remember-line]')?.getAttribute('data-remember-line')).toBe('offered');
});

it('names the other choice', () => {
  line({ choice: 'smaller-result' });
  expect(sentence()).toBe('You chose Smaller Result for 7 photos over 3 runs.');
});

it('calls onRemember once for one tick, and remembers nothing by itself', () => {
  const { props } = line();
  expect(props.onRemember).not.toHaveBeenCalled();
  fireEvent.click(box());
  expect(props.onRemember).toHaveBeenCalledTimes(1);
  expect(props.onForget).not.toHaveBeenCalled();
  // The page, not the box, decides what is on: until it answers the box stays clear.
  expect(box().checked).toBe(false);
});

it('shows the tick and refuses the box while it saves, without taking it out of the focus order', () => {
  const { props } = line({ state: 'saving' });
  expect(sentence()).toBe('You chose Keep Own Size for 7 photos over 3 runs.');
  expect(box().checked).toBe(true);
  expect(box().getAttribute('aria-disabled')).toBe('true');
  expect(box().disabled).toBe(false);
  fireEvent.click(box());
  expect(props.onRemember).not.toHaveBeenCalled();
  expect(box().checked).toBe(true);
});

it('says it is remembered and offers Forget in place of the box', () => {
  const { props, view } = line({ state: 'on' });
  expect(sentence()).toBe('Remembered. Used on photos that are too small, in runs you start here on this device.');
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Forget']);
  fireEvent.click(screen.getByRole('button', { name: 'Forget' }));
  expect(props.onForget).toHaveBeenCalledTimes(1);
  expect(props.onRemember).not.toHaveBeenCalled();
  expect(view.container.querySelector('[data-remember-line]')?.getAttribute('data-remember-line')).toBe('on');
});

it('says it could not be saved and leaves the box clear to try again', () => {
  const { props } = line({ state: 'failed' });
  expect(sentence()).toBe('Couldn’t remember this. Nothing changed.');
  expect(box().checked).toBe(false);
  expect(box().getAttribute('aria-disabled')).toBeNull();
  fireEvent.click(box());
  expect(props.onRemember).toHaveBeenCalledTimes(1);
});

it('keeps the keyboard’s place from the tick to Forget', () => {
  const { show } = line();
  box().focus();
  show({ state: 'saving' });
  expect(document.activeElement).toBe(box());
  show({ state: 'on' });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Forget' }));
});

it('keeps the keyboard on the box when it could not be saved', () => {
  const { show } = line();
  box().focus();
  show({ state: 'saving' });
  show({ state: 'failed' });
  expect(document.activeElement).toBe(box());
});

it('does not take focus for a line that arrives already remembered, or when focus was elsewhere', () => {
  line({ state: 'on' });
  expect(document.activeElement).toBe(document.body);
  cleanup();
  const { show } = line();
  box().focus();
  box().blur();
  show({ state: 'on' });
  expect(document.activeElement).toBe(document.body);
});

it('is one row that never wraps: the sentence gives way, the controls do not', () => {
  const { view, show } = line({ photos: 9999, runs: 9999 });
  const row = view.container.querySelector<HTMLElement>('[data-remember-line]')!;
  expect(row.className).toContain('min-h-7');
  expect(row.className).not.toContain('flex-wrap');
  expect(screen.getByRole('status').className).toContain('truncate');
  expect(screen.getByRole('status').className).toContain('min-w-0');
  expect(box().closest('label')!.className).toContain('shrink-0');
  show({ state: 'on' });
  expect(screen.getByRole('button', { name: 'Forget' }).className).toContain('shrink-0');
});
