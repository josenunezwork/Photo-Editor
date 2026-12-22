// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DESKTOP_QUIT_ANSWERED_EVENT,
  DESKTOP_QUIT_WITHDRAWN_EVENT,
  registerUnloadGuard,
} from './unloadGuard';

function fireBeforeUnload(): Event {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

const cleanups: Array<() => void> = [];

function register(isActive: () => boolean): () => void {
  const unregister = registerUnloadGuard(isActive);
  cleanups.push(unregister);
  return unregister;
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
  vi.restoreAllMocks();
});

describe('registerUnloadGuard', () => {
  it('cancels beforeunload only while a registered predicate returns true and clears on unregister', () => {
    let active = false;
    const unregister = register(() => active);

    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    active = true;
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    active = false;
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    active = true;
    unregister();
    expect(fireBeforeUnload().defaultPrevented).toBe(false);
  });

  it('keeps one beforeunload listener across multiple guards and detaches it once all unregister', () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const alwaysActive = () => true;

    const first = register(alwaysActive);
    const second = register(alwaysActive);

    expect(addSpy.mock.calls.filter(([type]) => type === 'beforeunload')).toHaveLength(1);
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    // Unregistering the first (even twice) must leave the second registration active.
    first();
    first();
    expect(fireBeforeUnload().defaultPrevented).toBe(true);
    expect(removeSpy.mock.calls.filter(([type]) => type === 'beforeunload')).toHaveLength(0);

    second();
    expect(removeSpy.mock.calls.filter(([type]) => type === 'beforeunload')).toHaveLength(1);
    expect(fireBeforeUnload().defaultPrevented).toBe(false);
  });

  it('suppresses beforeunload after desktop quit is answered and re-arms if withdrawn', () => {
    register(() => true);
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    window.dispatchEvent(new Event(DESKTOP_QUIT_ANSWERED_EVENT));
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    window.dispatchEvent(new Event(DESKTOP_QUIT_WITHDRAWN_EVENT));
    expect(fireBeforeUnload().defaultPrevented).toBe(true);
  });

  it('resets desktop quit state once all guards detach', () => {
    const first = register(() => true);
    window.dispatchEvent(new Event(DESKTOP_QUIT_ANSWERED_EVENT));
    expect(fireBeforeUnload().defaultPrevented).toBe(false);
    first();

    register(() => true);
    expect(fireBeforeUnload().defaultPrevented).toBe(true);
  });

  it('sets returnValue to empty string for Safari/legacy Chromium when preventing unload', () => {
    register(() => true);
    const event = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    Object.defineProperty(event, 'returnValue', { writable: true, value: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(event.returnValue).toBe('');
  });

  it('evaluates independent mixed predicates cleanly across arm and disarm transitions', () => {
    let firstActive = true;
    let secondActive = false;
    const unregisterFirst = register(() => firstActive);
    const unregisterSecond = register(() => secondActive);

    // First armed, second idle -> prevented.
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    // First disarms while second stays idle -> allowed.
    firstActive = false;
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    // Second arms while first stays idle -> later predicate still prevents unload.
    secondActive = true;
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    // Both armed -> unregistering first keeps unload prevented by second.
    firstActive = true;
    unregisterFirst();
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    // Second disarms -> allowed; unregistering second detaches listeners.
    secondActive = false;
    expect(fireBeforeUnload().defaultPrevented).toBe(false);
    unregisterSecond();

    // Re-registering after full detach re-attaches listeners and arms cleanly.
    register(() => true);
    expect(fireBeforeUnload().defaultPrevented).toBe(true);
  });

  it('keeps desktop quit answered state across a newly added guard until withdrawn or all guards detach', () => {
    const first = register(() => true);
    window.dispatchEvent(new Event(DESKTOP_QUIT_ANSWERED_EVENT));
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    // A second guard joining mid-quit must not silently reset the already-answered quit sheet.
    const second = register(() => true);
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    // Removing only the first guard still keeps quitAnswered because listeners never detached.
    first();
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    // Withdrawing the quit sheet re-arms the remaining guard.
    window.dispatchEvent(new Event(DESKTOP_QUIT_WITHDRAWN_EVENT));
    expect(fireBeforeUnload().defaultPrevented).toBe(true);
    second();
  });
});

it('leaves unsaved edits out: the desktop quit answer is about running work, so the canvas keeps its own prompt', () => {
  // main.ts asks about unsaved edits only when the page still refuses the unload after "Photos are still being
  // worked on" was answered. Registered here, the canvas would stop refusing and the edits would go without a word.
  const canvasView = readFileSync('src/ui/canvas/CanvasView.tsx', 'utf8');
  expect(canvasView).toContain("window.addEventListener('beforeunload', onBeforeUnload);");
  expect(canvasView).not.toContain('registerUnloadGuard(');
});
