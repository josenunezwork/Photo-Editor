// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';

import { focusUnlessTyping } from './automaticFocus';

afterEach(() => { document.body.replaceChildren(); });

const page = (inner: string) => {
  document.body.innerHTML = `<div data-ask-experience><button id="ask-button"></button><textarea id="box"></textarea></div>
    <div id="canvas-workspace" tabindex="-1">${inner}</div>`;
  return document.querySelector<HTMLElement>('#box')!;
};

it.each([
  ['a canvas text edit', '<div data-inline-text-editor><textarea id="held"></textarea></div>'],
  ['a layer being renamed', '<input id="held">'],
  ['a number box', '<input id="held" type="number">'],
  ['a button in an open dialog', '<div role="dialog" data-state="open"><button id="held"></button></div>'],
])('leaves the keyboard with %s', (_name, inner) => {
  const box = page(inner);
  const held = document.querySelector<HTMLElement>('#held')!;
  held.focus();
  expect(focusUnlessTyping(box)).toBe(false);
  expect(document.activeElement).toBe(held);
});

it('counts an open canvas text edit as typing while the photo has focus, but not for someone already in Ask', () => {
  const box = page('<div data-inline-text-editor><textarea></textarea></div>');
  document.querySelector<HTMLElement>('#canvas-workspace')!.focus();
  expect(focusUnlessTyping(box)).toBe(false);
  document.querySelector<HTMLElement>('#ask-button')!.focus();
  expect(focusUnlessTyping(box)).toBe(true);
  expect(document.activeElement).toBe(box);
});

it('gives focus when nobody is typing', () => {
  const box = page('<button id="tool"></button><input type="range" id="slider">');
  for (const id of ['canvas-workspace', 'tool', 'slider']) {
    document.getElementById(id)!.focus();
    expect(focusUnlessTyping(box)).toBe(true);
    expect(document.activeElement).toBe(box);
  }
});
