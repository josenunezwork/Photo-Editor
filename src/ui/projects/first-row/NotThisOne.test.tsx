// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NotThisOne } from './NotThisOne';
import { SET_ASIDE_COPY } from './setAsideCopy';

afterEach(cleanup);

it('calls onPress once and lets neither the click nor the pointer down reach the tile', () => {
  const onPress = vi.fn();
  const tileClick = vi.fn();
  const tilePointerDown = vi.fn();
  render(<div onClick={tileClick} onPointerDown={tilePointerDown}><NotThisOne onPress={onPress} /></div>);
  const button = screen.getByRole('button', { name: SET_ASIDE_COPY.notThisOne });
  expect(button.getAttribute('title')).toBe(SET_ASIDE_COPY.tooltip);
  expect(button.hasAttribute('data-not-this-one')).toBe(true);
  fireEvent.pointerDown(button);
  fireEvent.click(button);
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(tileClick).not.toHaveBeenCalled();
  expect(tilePointerDown).not.toHaveBeenCalled();
});
