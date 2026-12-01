// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PASTED_IMAGE_NAME } from '@/lib/layer/layerNames';
import { useCanvasKeyboardInteraction, type CanvasKeyboardInteractionPorts } from './useCanvasKeyboardInteraction';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

function mountKeyboard(overrides: Partial<CanvasKeyboardInteractionPorts> = {}): CanvasKeyboardInteractionPorts {
  const ports: CanvasKeyboardInteractionPorts = {
    isAutomationWorkspaceTarget: () => false,
    isEditableTarget: () => false,
    getViewState: () => ({
      compareEffectsEnabled: false, compareEffectsPeek: false,
      hubOpen: false, effectSoloTarget: null, document: {},
    }),
    spacePressedRef: { current: false },
    setSpacePanning: vi.fn(),
    openImage: vi.fn(async () => {}),
    showError: vi.fn(),
    ...overrides,
  };
  renderHook(() => useCanvasKeyboardInteraction(ports));
  return ports;
}

function pasteImage(target: Element, alreadyHandled = false): ClipboardEvent {
  const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
  const file = new File(['pixels'], 'fixture.png', { type: 'image/png' });
  Object.defineProperty(event, 'clipboardData', { value: { files: [file], items: [] } });
  if (alreadyHandled) event.preventDefault();
  target.dispatchEvent(event);
  return event;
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

  it('leaves Space to the Project Hub while it covers the editor', () => {
    const ports = mountKeyboard({ getViewState: () => ({
      compareEffectsEnabled: false, compareEffectsPeek: false, effectSoloTarget: null, document: {}, hubOpen: true,
    }) });
    const hubPane = document.createElement('div');
    hubPane.tabIndex = -1;
    document.body.append(hubPane);

    expect(pressSpace(hubPane).defaultPrevented).toBe(false);
    expect(ports.setSpacePanning).not.toHaveBeenCalled();
    expect(ports.spacePressedRef.current).toBe(false);
  });

  it('lets an active marquee drag claim Space even when a toolbar button still holds focus', () => {
    const ports = mountKeyboard({ ownsActiveCanvasDrag: () => true });
    const toolbarButton = document.createElement('button');
    document.body.append(toolbarButton);

    expect(pressSpace(toolbarButton).defaultPrevented).toBe(true);
    expect(ports.spacePressedRef.current).toBe(true);
    expect(ports.setSpacePanning).toHaveBeenLastCalledWith(true);
  });
});

describe('canvas image paste ownership', () => {
  it('opens a Hub paste without changing its hidden document', () => {
    const ports = mountKeyboard({ getViewState: () => ({
      compareEffectsEnabled: false, compareEffectsPeek: false, effectSoloTarget: null, document: {}, hubOpen: true,
    }) });
    expect(pasteImage(document.body).defaultPrevented).toBe(true);
    expect(ports.openImage).toHaveBeenCalledWith(expect.any(File), 'open');
    expect(ports.openImage).not.toHaveBeenCalledWith(expect.any(File), 'place');
  });

  it('does not steal an already-handled, editable, or automation-workspace paste', () => {
    const editable = document.createElement('textarea');
    const automation = document.createElement('div');
    const handled = document.createElement('div');
    document.body.append(editable, automation, handled);
    const ports = mountKeyboard({
      isAutomationWorkspaceTarget: (target) => target === automation,
      isEditableTarget: (target) => target === editable,
    });

    expect(pasteImage(editable).defaultPrevented).toBe(false);
    expect(pasteImage(automation).defaultPrevented).toBe(false);
    expect(pasteImage(handled, true).defaultPrevented).toBe(true);
    expect(ports.openImage).not.toHaveBeenCalled();
  });

  it('still places an image pasted on canvas and opens one when no document exists', () => {
    let hasDocument = true;
    const ports = mountKeyboard({
      getViewState: () => ({
        compareEffectsEnabled: false, compareEffectsPeek: false,
        hubOpen: false, effectSoloTarget: null, document: hasDocument ? {} : null,
      }),
    });
    const canvas = document.createElement('canvas');
    document.body.append(canvas);

    expect(pasteImage(canvas).defaultPrevented).toBe(true);
    expect(ports.openImage).toHaveBeenLastCalledWith(expect.objectContaining({ name: PASTED_IMAGE_NAME + '.png', type: 'image/png' }), 'place');
    hasDocument = false;
    expect(pasteImage(canvas).defaultPrevented).toBe(true);
    expect(ports.openImage).toHaveBeenLastCalledWith(expect.objectContaining({ name: PASTED_IMAGE_NAME + '.png', type: 'image/png' }), 'open');
  });
});
