// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useCanvasKeyboardInteraction, type CanvasKeyboardInteractionPorts } from './useCanvasKeyboardInteraction';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

function mountKeyboard(): CanvasKeyboardInteractionPorts {
  const ports: CanvasKeyboardInteractionPorts = {
    isAutomationWorkspaceTarget: () => false,
    isEditableTarget: () => false,
    getViewState: () => ({
      compareEffectsEnabled: false, compareEffectsPeek: false,
      effectSoloTarget: null, document: {},
    }),
    spacePressedRef: { current: false },
    setSpacePanning: vi.fn(),
    openImage: vi.fn(async () => {}),
    showError: vi.fn(),
  };
  renderHook(() => useCanvasKeyboardInteraction(ports));
  return ports;
}

function pressSpace(target: Element): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

describe('canvas Space ownership', () => {
  it.each(['button', 'summary'])('preserves native Space activation for a %s', (tag) => {
    const ports = mountKeyboard();
    const control = document.createElement(tag);
    const content = document.createElement('span');
    control.append(content);
    document.body.append(control);

    expect(pressSpace(content).defaultPrevented).toBe(false);
    expect(ports.setSpacePanning).not.toHaveBeenCalled();
    expect(ports.spacePressedRef.current).toBe(false);
  });

  it('preserves Space activation for an ARIA button', () => {
    const ports = mountKeyboard();
    const control = document.createElement('div');
    control.setAttribute('role', 'button');
    document.body.append(control);

    expect(pressSpace(control).defaultPrevented).toBe(false);
    expect(ports.setSpacePanning).not.toHaveBeenCalled();
  });

  it('still latches and releases panning from the canvas area', () => {
    const ports = mountKeyboard();
    const canvas = document.createElement('canvas');
    document.body.append(canvas);

    expect(pressSpace(canvas).defaultPrevented).toBe(true);
    expect(ports.setSpacePanning).toHaveBeenLastCalledWith(true);
    expect(ports.spacePressedRef.current).toBe(true);

    canvas.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true }));
    expect(ports.setSpacePanning).toHaveBeenLastCalledWith(false);
    expect(ports.spacePressedRef.current).toBe(false);
  });
});
