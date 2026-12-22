// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { askSetKeepFocusOwed, oweAskSetKeepFocus, payAskSetKeepFocus } from './askSetKeepFocus';

let bar: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '<section id="canvas-workspace" tabindex="-1"></section><section id="bar" tabindex="-1"></section><button>Other</button>';
  bar = document.getElementById('bar')!;
});
afterEach(() => { document.dispatchEvent(new Event('pointerdown')); document.body.replaceChildren(); });

it('gives the drafts bar the focus its Keep button took away', () => {
  oweAskSetKeepFocus('p');
  expect(askSetKeepFocusOwed()).toBe(true);
  expect(payAskSetKeepFocus('p', bar)).toBe(true);
  expect(document.activeElement).toBe(bar);
  expect(askSetKeepFocusOwed()).toBe(false);
});

it('takes it from the canvas behind the hub, which nobody chose', () => {
  document.getElementById('canvas-workspace')!.focus();
  oweAskSetKeepFocus('p');
  payAskSetKeepFocus('p', bar);
  expect(document.activeElement).toBe(bar);
});

it('still owes it while the bar cannot take focus', () => {
  bar.removeAttribute('tabindex');
  oweAskSetKeepFocus('p');
  expect(payAskSetKeepFocus('p', bar)).toBe(false);
  expect(askSetKeepFocusOwed()).toBe(true);
});

it('leaves focus with a person who moved on, by key or by control', () => {
  oweAskSetKeepFocus('p');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true }));
  expect(askSetKeepFocusOwed()).toBe(true);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
  expect(askSetKeepFocusOwed()).toBe(false);
  payAskSetKeepFocus('p', bar);
  expect(document.activeElement).toBe(document.body);
  oweAskSetKeepFocus('p');
  document.querySelector('button')!.focus();
  expect(payAskSetKeepFocus('p', bar)).toBe(true);
  expect(document.activeElement?.textContent).toBe('Other');
});

it('moves nothing when nothing is owed', () => {
  expect(payAskSetKeepFocus('p', bar)).toBe(true);
  expect(document.activeElement).toBe(document.body);
});
