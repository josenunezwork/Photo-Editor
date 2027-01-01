// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useWindowFileDrop } from './useWindowFileDrop';

afterEach(cleanup);

const PHOTO = { types: ['Files'], items: [{ kind: 'file', type: 'image/png' }] };
const WORDS = { types: ['text/plain'], items: [{ kind: 'string', type: 'text/plain' }] };

function drag(kind: string, dataTransfer: object, target: EventTarget = window): Event {
  const event = Object.assign(new Event(kind, { bubbles: true, cancelable: true }), { dataTransfer, altKey: false });
  act(() => { target.dispatchEvent(event); });
  return event;
}

function start() {
  const onDrop = vi.fn();
  return { onDrop, shown: renderHook(() => useWindowFileDrop(onDrop)).result };
}

it('keeps the hint while a file moves, and takes it away when the drag leaves', () => {
  const { shown, onDrop } = start();
  drag('dragenter', PHOTO);
  expect(shown.current).toEqual({ count: 1, type: 'image/png', altKey: false });
  const moved = drag('dragover', PHOTO);
  expect(moved.defaultPrevented).toBe(true);
  expect(shown.current).toEqual({ count: 1, type: 'image/png', altKey: false });
  const same = shown.current;
  drag('dragover', PHOTO);
  expect(shown.current).toBe(same);
  drag('dragleave', PHOTO);
  expect(shown.current).toBeNull();
  expect(onDrop).not.toHaveBeenCalled();
});

it('opens a dropped file once and takes the hint away', () => {
  const { shown, onDrop } = start();
  drag('dragenter', PHOTO);
  drag('dragover', PHOTO);
  expect(shown.current).not.toBeNull();
  const dropped = drag('drop', PHOTO);
  expect(dropped.defaultPrevented).toBe(true);
  expect(onDrop).toHaveBeenCalledOnce();
  expect(shown.current).toBeNull();
});

it('leaves a drag that is no file alone', () => {
  const { shown, onDrop } = start();
  for (const kind of ['dragenter', 'dragover', 'drop']) {
    expect(drag(kind, WORDS).defaultPrevented).toBe(false);
    expect(shown.current).toBeNull();
  }
  expect(onDrop).not.toHaveBeenCalled();
});

it('shows no hint over a panel that takes the file itself', () => {
  const { shown } = start();
  const panel = document.body.appendChild(document.createElement('div'));
  panel.addEventListener('dragover', (event) => event.preventDefault());
  drag('dragenter', PHOTO);
  drag('dragover', PHOTO, panel);
  expect(shown.current).toBeNull();
  panel.remove();
});
