// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { KeptEarlierCaption, NewAndReadyCaption } from './AwayGridCaptions';

afterEach(cleanup);

const headings = () => screen.queryAllByRole('heading', { level: 3 }).map(heading => heading.textContent);
const buttons = () => screen.queryAllByRole('button').map(button => button.textContent);

it('captions the new photos that are ready, for 1 and for 13', () => {
  render(<NewAndReadyCaption count={13} onLookThrough={vi.fn()} />);
  expect(headings()).toEqual(['13 new and ready']);
  expect(buttons()).toEqual(['Look Through the 13']);
  cleanup();
  render(<NewAndReadyCaption count={1} onLookThrough={vi.fn()} />);
  expect(headings()).toEqual(['1 new and ready']);
  expect(buttons()).toEqual(['Look at It']);
});

it('captions the photos kept earlier, for 1 and for 1,472, and names the last export only when one is on record', () => {
  render(<KeptEarlierCaption count={1472} exported="3 Dec" onToggle={vi.fn()} open={false} />);
  expect(headings()).toEqual(['1,472 kept earlier · last export 3 Dec']);
  expect(buttons()).toEqual(['Show']);
  cleanup();
  const { container } = render(<KeptEarlierCaption count={1} onToggle={vi.fn()} open={false} />);
  expect(headings()).toEqual(['1 kept earlier']);
  expect(container.textContent).not.toMatch(/export/i);
});

it('draws no heading with nothing under it', () => {
  const none = render(<><NewAndReadyCaption count={0} onLookThrough={vi.fn()} /><KeptEarlierCaption count={0} onToggle={vi.fn()} open={false} /></>);
  expect(none.container.innerHTML).toBe('');
});

it('has no look-through button when the page gives it nothing to open', () => {
  render(<NewAndReadyCaption count={30} />);
  expect(headings()).toEqual(['30 new and ready']);
  expect(buttons()).toEqual([]);
});

it('says whether the kept photos are folded, and which part of the page the button opens', () => {
  const view = render(<KeptEarlierCaption controls="kept-earlier-grid" count={12} onToggle={vi.fn()} open={false} />);
  const closed = screen.getByRole('button', { name: 'Show' });
  expect(closed.getAttribute('aria-expanded')).toBe('false');
  expect(closed.getAttribute('aria-controls')).toBe('kept-earlier-grid');
  // The button is read with its caption, so "Show" is never heard alone.
  expect(document.getElementById(closed.getAttribute('aria-describedby') ?? '')?.textContent).toBe('12 kept earlier');
  view.rerender(<KeptEarlierCaption controls="kept-earlier-grid" count={12} onToggle={vi.fn()} open />);
  expect(screen.getByRole('button', { name: 'Hide' }).getAttribute('aria-expanded')).toBe('true');
});

it('reserves the other word, so Show and Hide take the same width', () => {
  const view = render(<KeptEarlierCaption count={12} onToggle={vi.fn()} open={false} />);
  expect(screen.getByRole('button', { name: 'Show' }).querySelector('[data-reserve]')?.getAttribute('data-reserve')).toBe('Hide');
  view.rerender(<KeptEarlierCaption count={12} onToggle={vi.fn()} open />);
  expect(screen.getByRole('button', { name: 'Hide' }).querySelector('[data-reserve]')?.getAttribute('data-reserve')).toBe('Show');
});

it('reaches both actions from the keyboard, as real buttons', async () => {
  const onLookThrough = vi.fn();
  const onToggle = vi.fn();
  render(<><NewAndReadyCaption count={13} onLookThrough={onLookThrough} /><KeptEarlierCaption count={1472} onToggle={onToggle} open={false} /></>);
  const user = userEvent.setup();
  await user.tab();
  const lookThrough = screen.getByRole('button', { name: 'Look Through the 13' });
  expect(document.activeElement).toBe(lookThrough);
  expect(lookThrough.tagName).toBe('BUTTON');
  expect(lookThrough.getAttribute('type')).toBe('button');
  await user.keyboard('{Enter}');
  expect(onLookThrough).toHaveBeenCalledTimes(1);
  expect(onToggle).not.toHaveBeenCalled();
  await user.tab();
  const show = screen.getByRole('button', { name: 'Show' });
  expect(document.activeElement).toBe(show);
  await user.keyboard(' ');
  expect(onToggle).toHaveBeenCalledTimes(1);
  expect(onLookThrough).toHaveBeenCalledTimes(1);
});
