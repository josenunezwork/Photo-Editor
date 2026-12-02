import { expect, it } from 'vitest';
import { generalImageResultPlacement as place } from './generalImageResultPlacement';
const host = { width: 900, height: 700 }, bar = { width: 680, height: 42 };
it('uses the margin above the photo when the compact bar fits', () => {
  expect(place({ left: 20, top: 60, width: 860, height: 600 }, host, bar)).toEqual({ left: 110, top: 12, grow: 'down' });
});
it('uses a bottom margin when the top has no room', () => {
  expect(place({ left: 20, top: 0, width: 860, height: 550 }, host, bar)).toEqual({ left: 110, top: 556, grow: 'up' });
});
it('falls back to the bottom with space for the view bar when the photo fills the canvas', () => {
  expect(place({ left: -50, top: -50, width: 1000, height: 800 }, host, bar)).toEqual({ left: 110, top: 598, grow: 'up' });
});
