// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChannelMixerRecipe, ChannelMixerReviewOwner } from '@/ui/panels/properties/channelMixerReviewOwner';
import { ChannelMixerReview } from './ChannelMixerReview';

afterEach(cleanup);

const original: ChannelMixerRecipe = { rr: 1, rg: 0, rb: 0, gr: 0, gg: 1, gb: 0, br: 0, bg: 0, bb: 1, monochrome: false };

function open(available = true) {
  const dispatch = vi.fn(() => 'applied' as const);
  render(<ChannelMixerReview available={available} dispatch={dispatch} message="" onClose={() => {}} onPresent={() => true}
    opener={new WeakRef(document.body)} original={original} owner={{ token: 'owner' } as unknown as ChannelMixerReviewOwner} />);
  return dispatch;
}

it('shows the nine weights as the shared mixer matrix and keeps each exact typed field', () => {
  open();
  const matrix = screen.getByRole('group', { name: 'Channel mixer weights' });
  expect(matrix.querySelectorAll('[role="slider"]')).toHaveLength(9);
  expect(screen.getAllByRole('textbox', { name: /output from .* input$/ })).toHaveLength(9);
});

it('moves the typed field and the row total when a matrix tile is stepped', () => {
  open();
  const tile = screen.getByRole('slider', { name: 'Red output from Green' });
  fireEvent.keyDown(tile, { key: 'ArrowRight' });
  fireEvent.keyUp(tile, { key: 'ArrowRight' });
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Red output from green input' }).value).toBe('0.01');
  expect(tile.getAttribute('aria-valuenow')).toBe('0.01');
});

it('follows a typed field back into the matrix tile', () => {
  open();
  fireEvent.input(screen.getByRole('textbox', { name: 'Blue output from red input' }), { target: { value: '-0.5' } });
  expect(screen.getByRole('slider', { name: 'Blue output from Red' }).getAttribute('aria-valuenow')).toBe('-0.5');
});

it('locks the matrix once the review can no longer change anything', () => {
  open(false);
  expect(document.querySelector('[data-channel-mixer-matrix]')?.hasAttribute('inert')).toBe(true);
});

it('writes row totals as a rounded percent and folds the typed fields into a closed disclosure', () => {
  open();
  const tile = screen.getByRole('slider', { name: 'Red output from Green' });
  for (const _ of [1, 2, 3]) { fireEvent.keyDown(tile, { key: 'ArrowRight' }); fireEvent.keyUp(tile, { key: 'ArrowRight' }); }
  expect(document.body.textContent).toContain('Row total: 103%');
  expect(document.body.textContent).not.toMatch(/Row total: \d+\.\d{3,}/);
  const field = screen.getByRole('textbox', { name: 'Red output from green input' });
  expect(field.closest('details')?.hasAttribute('open')).toBe(false);
});
