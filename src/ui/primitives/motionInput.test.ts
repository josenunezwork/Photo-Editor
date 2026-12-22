// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { installMotionInput } from './motionInput';

let remove: () => void;
const root = document.documentElement;
const key = (name: string) => { document.dispatchEvent(new KeyboardEvent('keydown', { key: name })); };
const pointer = (type: string, clientX = 0, clientY = 0) => { document.dispatchEvent(new MouseEvent(type, { clientX, clientY })); };

function enter(name: string): HTMLElement {
  const surface = document.createElement('div');
  document.body.append(surface);
  // A 400x200 dialog centred at 640,360, caught at 96% of its size.
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(448, 264, 384, 192));
  vi.spyOn(surface, 'offsetWidth', 'get').mockReturnValue(400);
  vi.spyOn(surface, 'offsetHeight', 'get').mockReturnValue(200);
  surface.dispatchEvent(Object.assign(new Event('animationstart', { bubbles: true }), { animationName: name }));
  return surface;
}

beforeEach(() => { remove = installMotionInput(); });
afterEach(() => { remove(); document.body.replaceChildren(); vi.restoreAllMocks(); });

it('marks the keyboard in use until the pointer moves; a modifier alone is not typing', () => {
  key('Shift');
  expect(root.hasAttribute('data-mo-keys')).toBe(false);
  key('Enter');
  expect(root.hasAttribute('data-mo-keys')).toBe(true);
  pointer('pointermove');
  expect(root.hasAttribute('data-mo-keys')).toBe(false);
});

it('grows a dialog from the click that opened it', () => {
  pointer('pointerdown', 100, 20);
  expect(enter('dialog-in').style.transformOrigin).toBe('-340px -240px');
  expect(enter('fade-in').style.transformOrigin).toBe('');
});

it('grows it from its centre when a key opened it', () => {
  pointer('pointerdown', 100, 20);
  key('Enter');
  expect(enter('dialog-in').style.transformOrigin).toBe('');
});
