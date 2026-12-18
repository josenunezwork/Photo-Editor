// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BAND_LINE } from '@/ui/projects/projectButtonStyles';
import { RememberedBandLine, type RememberedBandLineProps } from './RememberedBandLine';

afterEach(cleanup);

function line(change: Partial<RememberedBandLineProps> = {}) {
  const props: RememberedBandLineProps = { choice: 'keep-size', photos: 2, making: null, changedSince: 0, showing: false,
    onShow: vi.fn(), onShowAll: vi.fn(), onForget: vi.fn(), ...change };
  const view = render(<RememberedBandLine {...props} />);
  return { props, view, show: (next: Partial<RememberedBandLineProps>) => { view.rerender(<RememberedBandLine {...props} {...next} />); } };
}
const sentence = () => screen.getByRole('status').textContent;
const labels = () => screen.queryAllByRole('button').map(button => button.textContent);

it('renders nothing when the choice made none of the shown results and is making none', () => {
  expect(line({ photos: 0 }).view.container.innerHTML).toBe('');
  cleanup();
  // Changed photos alone do not bring the line back, and neither does a finished count of drafts to make.
  expect(line({ photos: 0, changedSince: 5 }).view.container.innerHTML).toBe('');
  cleanup();
  expect(line({ photos: 0, making: 0 }).view.container.innerHTML).toBe('');
});

it('counts the small photos that kept their own size, several and one', () => {
  line();
  expect(sentence()).toBe('Remembered: 2 small photos kept their own size.');
  expect(labels()).toEqual(['Show the 2', 'Forget']);
  cleanup();
  line({ photos: 1 });
  expect(sentence()).toBe('Remembered: 1 small photo kept its own size.');
  expect(labels()).toEqual(['Show It', 'Forget']);
});

it('counts the small photos that got a smaller result, several and one', () => {
  line({ choice: 'smaller-result' });
  expect(sentence()).toBe('Remembered: 2 small photos got a smaller result.');
  cleanup();
  line({ choice: 'smaller-result', photos: 1 });
  expect(sentence()).toBe('Remembered: 1 small photo got a smaller result.');
});

it('shows the photos and forgets the choice only on a press', () => {
  const { props } = line();
  fireEvent.click(screen.getByRole('button', { name: 'Show the 2' }));
  expect(props.onShow).toHaveBeenCalledTimes(1);
  expect(props.onForget).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Forget' }));
  expect(props.onForget).toHaveBeenCalledTimes(1);
  expect(props.onShowAll).not.toHaveBeenCalled();
});

it('says which choice each button belongs to through the sentence beside it', () => {
  line();
  for (const button of screen.getAllByRole('button')) expect(button.getAttribute('aria-describedby')).toBe(screen.getByRole('status').id);
});

it('says drafts are being made, with no count of how far and no buttons', () => {
  line({ making: 3, photos: 0 });
  expect(sentence()).toBe('Your usual choice: making 3 drafts…');
  expect(labels()).toEqual([]);
  cleanup();
  // Results that already arrived do not change the sentence while the rest are being made.
  line({ making: 1, photos: 2, changedSince: 4 });
  expect(sentence()).toBe('Your usual choice: making 1 draft…');
  expect(labels()).toEqual([]);
});

it('goes back to the count once nothing is left to make', () => {
  line({ making: 0, photos: 3 });
  expect(sentence()).toBe('Remembered: 3 small photos kept their own size.');
  expect(labels()).toEqual(['Show the 3', 'Forget']);
});

it('asks whether to forget once two photos were changed, and not at one', () => {
  line({ changedSince: 1 });
  expect(sentence()).toBe('Remembered: 2 small photos kept their own size.');
  expect(labels()).toEqual(['Show the 2', 'Forget']);
  cleanup();
  const { props } = line({ changedSince: 2 });
  expect(sentence()).toBe('You changed 2 photos this was used on. Forget it?');
  expect(labels()).toEqual(['Forget', 'Not Now']);
  fireEvent.click(screen.getByRole('button', { name: 'Forget' }));
  expect(props.onForget).toHaveBeenCalledTimes(1);
  expect(props.onShow).not.toHaveBeenCalled();
});

it('hides the question after Not Now until the line is mounted again', () => {
  const { props, show } = line({ changedSince: 2 });
  fireEvent.click(screen.getByRole('button', { name: 'Not Now' }));
  expect(props.onForget).not.toHaveBeenCalled();
  expect(sentence()).toBe('Remembered: 2 small photos kept their own size.');
  expect(labels()).toEqual(['Show the 2', 'Forget']);
  // More changed photos in the same visit do not ask again.
  show({ changedSince: 5 });
  expect(sentence()).toBe('Remembered: 2 small photos kept their own size.');
  cleanup();
  line({ changedSince: 2 });
  expect(sentence()).toBe('You changed 2 photos this was used on. Forget it?');
});

it('offers Show All while the grid is narrowed to these photos', () => {
  const { props } = line({ showing: true });
  expect(labels()).toEqual(['Show All', 'Forget']);
  fireEvent.click(screen.getByRole('button', { name: 'Show All' }));
  expect(props.onShowAll).toHaveBeenCalledTimes(1);
  expect(props.onShow).not.toHaveBeenCalled();
  cleanup();
  line({ showing: true, photos: 1 });
  expect(labels()).toEqual(['Show All', 'Forget']);
});

it('keeps Show All beside the question, so a narrowed grid always has a way back', () => {
  const { props } = line({ showing: true, changedSince: 2 });
  expect(labels()).toEqual(['Forget', 'Not Now', 'Show All']);
  fireEvent.click(screen.getByRole('button', { name: 'Show All' }));
  expect(props.onShowAll).toHaveBeenCalledTimes(1);
});

it('wears the band line recipe with no inset of its own: the seat it sits in has the side padding', () => {
  const { view } = line();
  const row = view.container.querySelector<HTMLElement>('[data-remembered-band-line]')!;
  expect(row.className).toBe(BAND_LINE);
  expect(row.querySelector('[class*="-mr-3"]')).toBeNull();
});

it('turns the waiting ring beside the sentence only while drafts are being made', () => {
  const { view, show } = line({ making: 3, photos: 0 });
  const ring = view.container.querySelector('[data-busy-mark="unknown"]')!;
  expect(ring.nextElementSibling).toBe(screen.getByRole('status'));
  expect(sentence()).toBe('Your usual choice: making 3 drafts…');
  show({ making: 0, photos: 3 });
  expect(view.container.querySelector('[data-busy-mark]')).toBeNull();
});

it('reveals the question’s controls when they take the quiet pair’s place, and not the quiet pair', () => {
  const { show } = line({ changedSince: 1 });
  const group = () => screen.getAllByRole('button')[0]!.parentElement!;
  expect(group().className).not.toContain('mo-reveal');
  const quiet = group();
  show({ changedSince: 2 });
  // The same element, so the class arriving starts the animation.
  expect(group()).toBe(quiet);
  expect(group().className).toContain('mo-reveal');
  fireEvent.click(screen.getByRole('button', { name: 'Not Now' }));
  expect(group().className).not.toContain('mo-reveal');
});

it('is one row that never wraps: the sentence gives way, the buttons do not', () => {
  const { view } = line({ photos: 9999, changedSince: 9999, showing: true });
  const row = view.container.querySelector<HTMLElement>('[data-remembered-band-line]')!;
  expect(row.className).toContain('min-h-7');
  expect(row.className).not.toContain('flex-wrap');
  expect(screen.getByRole('status').className).toContain('truncate');
  expect(screen.getByRole('status').className).toContain('min-w-0');
  expect(screen.getAllByRole('button')[0]!.parentElement!.className).toContain('shrink-0');
});
