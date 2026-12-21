// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ON_PHOTO_CHIP } from '@/ui/projects/projectButtonStyles';
import { NotThisOne } from './NotThisOne';
import { SET_ASIDE_COPY } from './setAsideCopy';

afterEach(cleanup);

it('calls onPress once and lets neither the click nor the pointer down reach the tile', () => {
  const onPress = vi.fn();
  const tileClick = vi.fn();
  const tilePointerDown = vi.fn();
  render(<div onClick={tileClick} onPointerDown={tilePointerDown}><NotThisOne onPress={onPress} /></div>);
  const button = screen.getByRole('button', { name: SET_ASIDE_COPY.notThisOne });
  // The page's on-photo pill, and the app's tooltip in place of the browser's own.
  expect(button.className).toBe(ON_PHOTO_CHIP);
  expect(button.hasAttribute('title')).toBe(false);
  expect(button.hasAttribute('disabled')).toBe(false);
  expect(button.hasAttribute('data-not-this-one')).toBe(true);
  fireEvent.pointerDown(button);
  fireEvent.click(button);
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(tileClick).not.toHaveBeenCalled();
  expect(tilePointerDown).not.toHaveBeenCalled();
});

it('says what it does in the app tooltip when the button takes focus', async () => {
  render(<NotThisOne onPress={() => undefined} />);
  expect(screen.queryByText(SET_ASIDE_COPY.tooltip)).toBeNull();
  fireEvent.focus(screen.getByRole('button', { name: SET_ASIDE_COPY.notThisOne }));
  expect((await screen.findAllByText(SET_ASIDE_COPY.tooltip)).length).toBeGreaterThan(0);
  expect(SET_ASIDE_COPY.tooltip).toBe('Set aside. Keep will skip it.');
});
