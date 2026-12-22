// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PASTED_IMAGE_NAME } from '@/lib/layer/layerNames';
import { isEditableTarget } from '@/lib/shell/shortcutBoundaries';
import { CLIPBOARD_COPY, CLIPBOARD_PASTE_COPY } from '@/lib/clipboard/clipboardCopy';
import { shortcutDisplayLabel } from '@/lib/shell/shortcutLabels';
import { FileOpenRefusal } from '@/ui/canvas/hooks/fileOpenRefusal';
import { EDITOR_ACTION_ERROR_COPY } from '@/ui/canvas/editorActionErrorCopy';
import {
  clipboardPasteErrorMessage,
  preferredClipboardImageType,
  useCanvasKeyboardInteraction,
  type CanvasKeyboardInteractionPorts,
} from './useCanvasKeyboardInteraction';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

function mountKeyboard(overrides: Partial<CanvasKeyboardInteractionPorts> = {}): CanvasKeyboardInteractionPorts {
  const ports: CanvasKeyboardInteractionPorts = {
    isAutomationWorkspaceTarget: () => false,
    isEditableTarget: () => false,
    isCanvasPointerTarget: (target) => target instanceof HTMLCanvasElement,
    getViewState: () => ({
      compareEffectsEnabled: false, compareEffectsPeek: false,
      hubOpen: false, effectSoloTarget: null, document: {}, automationDocumentIsolationActive: false,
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

function releaseSpace(target: Element): KeyboardEvent {
  const event = new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

function clickToFocus(control: HTMLElement): void {
  control.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
  control.focus();
  control.click();
}

function appendToolRailControls(...controls: HTMLElement[]): void {
  const rail = document.createElement('aside');
  rail.id = 'editor-tool-rail';
  rail.append(...controls);
  document.body.append(rail);
}

function hoverCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  canvas.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
  return canvas;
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

  it.each(['checkbox', 'radio'])('leaves Space to a focused native %s under the real isEditableTarget', (type) => {
    const ports = mountKeyboard({ isEditableTarget });
    const dock = document.createElement('div');
    dock.id = 'editor-panel-dock';
    const input = document.createElement('input');
    input.type = type;
    dock.append(input);
    document.body.append(dock);
    hoverCanvas();
    clickToFocus(input);

    expect(pressSpace(input).defaultPrevented).toBe(false);
    expect(ports.setSpacePanning).not.toHaveBeenCalled();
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

    releaseSpace(canvas);
    expect(ports.setSpacePanning).toHaveBeenLastCalledWith(false);
    expect(ports.spacePressedRef.current).toBe(false);
  });

  it('leaves Space to the Project Hub while it covers the editor', () => {
    const ports = mountKeyboard({ getViewState: () => ({
      compareEffectsEnabled: false, compareEffectsPeek: false, effectSoloTarget: null, document: {}, hubOpen: true,
      automationDocumentIsolationActive: false,
    }) });
    const hubPane = document.createElement('div');
    hubPane.tabIndex = -1;
    document.body.append(hubPane);

    expect(pressSpace(hubPane).defaultPrevented).toBe(false);
    expect(ports.setSpacePanning).not.toHaveBeenCalled();
    expect(ports.spacePressedRef.current).toBe(false);
  });

  it('releases canvas Space without claiming it on the shared menu bar in the Hub', () => {
    let hubOpen = false;
    const ports = mountKeyboard({ getViewState: () => ({
      compareEffectsEnabled: false, compareEffectsPeek: false, effectSoloTarget: null, document: {}, hubOpen,
      automationDocumentIsolationActive: false,
    }) });
    const menuBar = document.createElement('header');
    menuBar.setAttribute('data-editor-menu-bar', 'true');
    const trigger = document.createElement('button');
    menuBar.append(trigger);
    document.body.append(menuBar);

    clickToFocus(trigger);
    hoverCanvas();
    expect(pressSpace(trigger).defaultPrevented).toBe(true);
    expect(ports.spacePressedRef.current).toBe(true);

    hubOpen = true;
    expect(pressSpace(trigger).defaultPrevented).toBe(false);
    expect(releaseSpace(trigger).defaultPrevented).toBe(false);
    expect(ports.spacePressedRef.current).toBe(false);
    expect(ports.setSpacePanning).toHaveBeenLastCalledWith(false);
  });

  it('lets an active marquee drag claim Space even when a toolbar button still holds focus', () => {
    const ports = mountKeyboard({ ownsActiveCanvasDrag: () => true });
    const toolbarButton = document.createElement('button');
    document.body.append(toolbarButton);

    expect(pressSpace(toolbarButton).defaultPrevented).toBe(true);
    expect(ports.spacePressedRef.current).toBe(true);
    expect(ports.setSpacePanning).toHaveBeenLastCalledWith(true);
  });

  it.each(['button', 'summary', 'role=button', 'role=switch', 'role=tab'])(
    'claims Space over the canvas after pointer focus on %s, even if the control stops bubbling',
    (kind) => {
      const ports = mountKeyboard();
      const control = document.createElement(kind.startsWith('role=') ? 'div' : kind);
      if (kind.startsWith('role=')) control.setAttribute('role', kind.slice(5));
      control.tabIndex = 0;
      control.addEventListener('keydown', (event) => event.stopPropagation());
      control.addEventListener('keyup', (event) => event.stopPropagation());
      appendToolRailControls(control);
      clickToFocus(control);
      hoverCanvas();
      expect(document.activeElement).toBe(control);

      expect(pressSpace(control).defaultPrevented).toBe(true);
      expect(ports.spacePressedRef.current).toBe(true);
      expect(ports.setSpacePanning).toHaveBeenLastCalledWith(true);
      expect(releaseSpace(control).defaultPrevented).toBe(true);
      expect(ports.spacePressedRef.current).toBe(false);
      expect(ports.setSpacePanning).toHaveBeenLastCalledWith(false);
    },
  );

  it('claims Space after a mouse-driven menu hands focus back to its trigger', () => {
    const ports = mountKeyboard();
    const trigger = document.createElement('button');
    const menuBar = document.createElement('header');
    menuBar.setAttribute('data-editor-menu-bar', 'true');
    menuBar.append(trigger);
    const item = document.createElement('div');
    item.setAttribute('role', 'menuitem');
    item.tabIndex = -1;
    document.body.append(menuBar, item);
    clickToFocus(item);
    trigger.focus();
    hoverCanvas();

    expect(pressSpace(trigger).defaultPrevented).toBe(true);
    expect(ports.spacePressedRef.current).toBe(true);
  });

  it('lets a click give the canvas priority even when the control already had keyboard focus', () => {
    const ports = mountKeyboard();
    const control = document.createElement('button');
    appendToolRailControls(control);
    control.focus();
    clickToFocus(control);
    hoverCanvas();
    control.dispatchEvent(new KeyboardEvent('keydown', { key: ']', code: 'BracketRight', bubbles: true }));

    expect(pressSpace(control).defaultPrevented).toBe(true);
    expect(ports.spacePressedRef.current).toBe(true);
  });

  it('preserves Space activation after keyboard navigation, even while the pointer is over the canvas', () => {
    const ports = mountKeyboard();
    const clicked = document.createElement('button');
    const next = document.createElement('button');
    appendToolRailControls(clicked, next);
    clickToFocus(clicked);
    hoverCanvas();
    clicked.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true }));
    next.focus();

    expect(pressSpace(next).defaultPrevented).toBe(false);
    expect(releaseSpace(next).defaultPrevented).toBe(false);
    expect(ports.setSpacePanning).not.toHaveBeenCalled();
  });

  it('preserves Space activation when the pointer has left the canvas', () => {
    const ports = mountKeyboard();
    const control = document.createElement('button');
    const viewBar = document.createElement('div');
    viewBar.setAttribute('data-canvas-bottom-controls', 'true');
    viewBar.append(control);
    document.body.append(viewBar);
    clickToFocus(control);
    const canvas = hoverCanvas();
    canvas.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: control }));

    expect(pressSpace(control).defaultPrevented).toBe(false);
    expect(releaseSpace(control).defaultPrevented).toBe(false);
    expect(ports.setSpacePanning).not.toHaveBeenCalled();
  });

  it.each([
    { label: 'tool options bar', tag: 'section', attr: ['data-tool-options-bar', 'true'] as const, controlTag: 'button' as const, role: null },
    { label: 'document tab strip', tag: 'nav', attr: ['data-document-tab-strip', 'true'] as const, controlTag: 'button' as const, role: 'tab' },
    { label: 'panel dock', tag: 'aside', attr: ['id', 'editor-panel-dock'] as const, controlTag: 'button' as const, role: null },
  ])('hands Space to canvas pan after pointer focus inside $label while hovering canvas, and preserves keyboard/off-canvas activation', ({ tag, attr, controlTag, role }) => {
    const ports = mountKeyboard();
    const container = document.createElement(tag);
    container.setAttribute(attr[0], attr[1]);
    const clicked = document.createElement(controlTag);
    if (role) clicked.setAttribute('role', role);
    const next = document.createElement(controlTag);
    if (role) next.setAttribute('role', role);
    container.append(clicked, next);
    document.body.append(container);

    clickToFocus(clicked);
    const canvas = hoverCanvas();

    expect(pressSpace(clicked).defaultPrevented).toBe(true);
    expect(ports.spacePressedRef.current).toBe(true);
    expect(ports.setSpacePanning).toHaveBeenLastCalledWith(true);
    expect(releaseSpace(clicked).defaultPrevented).toBe(true);
    expect(ports.spacePressedRef.current).toBe(false);
    expect(ports.setSpacePanning).toHaveBeenLastCalledWith(false);

    // Leaving the canvas restores native Space activation on the control.
    canvas.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: clicked }));
    expect(pressSpace(clicked).defaultPrevented).toBe(false);
    expect(ports.spacePressedRef.current).toBe(false);

    // Keyboard Tab navigation also restores native Space activation even while hovering the canvas.
    canvas.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    clicked.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true }));
    next.focus();
    expect(pressSpace(next).defaultPrevented).toBe(false);
    expect(ports.spacePressedRef.current).toBe(false);
  });

  it('hands plain Space to pan from Layers eye button, layer row, and History row under real isEditableTarget, while protecting typing, Cmd+Space, and dialogs', () => {
    const ports = mountKeyboard({ isEditableTarget });
    const dock = document.createElement('aside');
    dock.id = 'editor-panel-dock';

    const treegrid = document.createElement('div');
    treegrid.setAttribute('role', 'treegrid');
    const row = document.createElement('div');
    row.setAttribute('role', 'row');
    row.tabIndex = 0;
    const cell = document.createElement('span');
    cell.setAttribute('role', 'gridcell');
    const eyeButton = document.createElement('button');
    eyeButton.type = 'button';
    const renameInput = document.createElement('input');
    cell.append(eyeButton);
    row.append(cell, renameInput);
    treegrid.append(row);

    const historyList = document.createElement('div');
    historyList.setAttribute('role', 'listbox');
    const historyRow = document.createElement('button');
    historyRow.type = 'button';
    historyRow.setAttribute('role', 'option');
    historyRow.setAttribute('data-history-index', '0');
    historyList.append(historyRow);

    dock.append(treegrid, historyList);

    const optionsBar = document.createElement('section');
    optionsBar.setAttribute('data-tool-options-bar', 'true');
    const optionInput = document.createElement('input');
    optionsBar.append(optionInput);

    const textLayerInput = document.createElement('textarea');
    textLayerInput.setAttribute('data-inline-text-input', 'true');

    document.body.append(dock, optionsBar, textLayerInput);
    const canvas = hoverCanvas();

    // Real isEditableTarget flags Layers rows/buttons and History rows; pointer pan handoff must still work over the canvas.
    expect(isEditableTarget(eyeButton)).toBe(true);
    clickToFocus(eyeButton);
    canvas.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    expect(pressSpace(eyeButton).defaultPrevented).toBe(true);
    expect(ports.spacePressedRef.current).toBe(true);
    expect(releaseSpace(eyeButton).defaultPrevented).toBe(true);
    expect(ports.spacePressedRef.current).toBe(false);

    // Off-canvas or after ArrowDown navigation, Space stays with the eye button.
    canvas.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: eyeButton }));
    expect(pressSpace(eyeButton).defaultPrevented).toBe(false);
    canvas.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    eyeButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true }));
    expect(pressSpace(eyeButton).defaultPrevented).toBe(false);

    // Layer row hands plain Space to pan, but keeps Cmd+Space for layer multi-select.
    clickToFocus(row);
    canvas.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    const cmdSpace = new KeyboardEvent('keydown', { key: ' ', code: 'Space', metaKey: true, bubbles: true, cancelable: true });
    row.dispatchEvent(cmdSpace);
    expect(cmdSpace.defaultPrevented).toBe(false);
    expect(ports.spacePressedRef.current).toBe(false);
    expect(pressSpace(row).defaultPrevented).toBe(true);
    expect(ports.spacePressedRef.current).toBe(true);
    expect(releaseSpace(row).defaultPrevented).toBe(true);
    expect(ports.spacePressedRef.current).toBe(false);

    // History row hands plain Space to pan when hovering canvas.
    clickToFocus(historyRow);
    canvas.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    expect(pressSpace(historyRow).defaultPrevented).toBe(true);
    expect(ports.spacePressedRef.current).toBe(true);
    expect(releaseSpace(historyRow).defaultPrevented).toBe(true);
    expect(ports.spacePressedRef.current).toBe(false);

    // Typing in layer rename input, tool options input, or inline text layer textarea never triggers pan.
    for (const field of [renameInput, optionInput, textLayerInput]) {
      clickToFocus(field);
      canvas.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
      expect(pressSpace(field).defaultPrevented).toBe(false);
      expect(ports.spacePressedRef.current).toBe(false);
    }

    // An open modal dialog still blocks dock pan handoff.
    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(modal);
    clickToFocus(eyeButton);
    canvas.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    expect(pressSpace(eyeButton).defaultPrevented).toBe(false);
    expect(ports.spacePressedRef.current).toBe(false);
  });

  it.each(['editable', 'automation'])('leaves Space to a pointer-focused control inside the %s boundary', (boundary) => {
    const control = document.createElement('button');
    const ports = mountKeyboard({
      isEditableTarget: (target) => boundary === 'editable' && target === control,
      isAutomationWorkspaceTarget: (target) => boundary === 'automation' && target === control,
    });
    appendToolRailControls(control);
    clickToFocus(control);
    hoverCanvas();

    expect(pressSpace(control).defaultPrevented).toBe(false);
    expect(ports.spacePressedRef.current).toBe(false);
  });

  it('preserves the automation isolation keyboard boundary before other capture listeners run', () => {
    const ports = mountKeyboard({ getViewState: () => ({
      compareEffectsEnabled: false, compareEffectsPeek: false,
      hubOpen: false, effectSoloTarget: null, document: {}, automationDocumentIsolationActive: true,
    }) });
    const control = document.createElement('button');
    appendToolRailControls(control);
    clickToFocus(control);
    hoverCanvas();

    expect(pressSpace(control).defaultPrevented).toBe(false);
    expect(ports.spacePressedRef.current).toBe(false);
  });

  it('lets a focused canvas overlay handle Space even when the pointer is on the photo', () => {
    const ports = mountKeyboard();
    const annotation = document.createElement('button');
    const openAnnotation = vi.fn((event: KeyboardEvent) => event.preventDefault());
    annotation.addEventListener('keydown', openAnnotation);
    document.body.append(annotation);
    clickToFocus(annotation);
    hoverCanvas();

    pressSpace(annotation);
    expect(openAnnotation).toHaveBeenCalledOnce();
    expect(ports.setSpacePanning).not.toHaveBeenCalled();
  });

  it.each(['blur', 'visibilitychange'])('clears the Space latch on %s without a keyup', (eventType) => {
    const ports = mountKeyboard();
    const canvas = hoverCanvas();
    pressSpace(canvas);
    expect(ports.spacePressedRef.current).toBe(true);

    if (eventType === 'blur') {
      window.dispatchEvent(new Event('blur'));
    } else {
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      try {
        document.dispatchEvent(new Event('visibilitychange'));
      } finally {
        visibility.mockRestore();
      }
    }

    expect(ports.spacePressedRef.current).toBe(false);
    expect(ports.setSpacePanning).toHaveBeenLastCalledWith(false);
    expect(releaseSpace(canvas).defaultPrevented).toBe(false);
    expect(ports.setSpacePanning).toHaveBeenCalledTimes(2);
  });
});

describe('canvas image paste ownership', () => {
  it('opens a Hub paste without changing its hidden document', () => {
    const ports = mountKeyboard({ getViewState: () => ({
      compareEffectsEnabled: false, compareEffectsPeek: false, effectSoloTarget: null, document: {}, hubOpen: true,
      automationDocumentIsolationActive: false,
    }) });
    expect(pasteImage(document.body).defaultPrevented).toBe(true);
    expect(ports.openImage).toHaveBeenCalledWith(expect.any(File), 'open', { recordRecent: false });
    expect(ports.openImage).not.toHaveBeenCalledWith(expect.any(File), 'place', expect.anything());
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
        automationDocumentIsolationActive: false,
      }),
    });
    const canvas = document.createElement('canvas');
    document.body.append(canvas);

    expect(pasteImage(canvas).defaultPrevented).toBe(true);
    expect(ports.openImage).toHaveBeenLastCalledWith(expect.objectContaining({ name: PASTED_IMAGE_NAME + '.png', type: 'image/png' }), 'place', { recordRecent: false });
    hasDocument = false;
    expect(pasteImage(canvas).defaultPrevented).toBe(true);
    expect(ports.openImage).toHaveBeenLastCalledWith(expect.objectContaining({ name: PASTED_IMAGE_NAME + '.png', type: 'image/png' }), 'open', { recordRecent: false });
  });

  it('asks for the lossless PNG when the clipboard offers several image types', () => {
    const ports = mountKeyboard();
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const tiff = new File(['tiff'], 'image.tiff', { type: 'image/tiff' });
    const png = new File(['png'], 'image.png', { type: 'image/png' });
    const fromFiles = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(fromFiles, 'clipboardData', { value: { files: [tiff, png], items: [] } });
    canvas.dispatchEvent(fromFiles);
    expect(ports.openImage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'image/png' }), 'place', { recordRecent: false });

    const fromItems = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    const item = (file: File) => ({ kind: 'file', type: file.type, getAsFile: () => file });
    Object.defineProperty(fromItems, 'clipboardData', { value: { files: [], items: [item(tiff), item(png)] } });
    canvas.dispatchEvent(fromItems);
    expect(ports.openImage).toHaveBeenCalledTimes(2);
    expect(ports.openImage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'image/png' }), 'place', { recordRecent: false });
  });
});

describe('clipboard image choice and paste notices', () => {
  it('prefers PNG, then WebP and JPEG, and otherwise takes the first image type', () => {
    expect(preferredClipboardImageType(['image/tiff', 'image/jpeg', 'image/png'])).toBe('image/png');
    expect(preferredClipboardImageType(['image/svg+xml', 'image/jpeg', 'image/webp'])).toBe('image/webp');
    expect(preferredClipboardImageType(['text/plain', 'image/tiff'])).toBe('image/tiff');
    expect(preferredClipboardImageType(['text/plain', 'text/html'])).toBeUndefined();
  });

  it('says why Paste Photo could not read the clipboard', () => {
    const shortcut = shortcutDisplayLabel('Cmd+V');
    expect(clipboardPasteErrorMessage(new Error('no read'), false)).toBe(CLIPBOARD_PASTE_COPY.unavailable(shortcut));
    expect(clipboardPasteErrorMessage(new DOMException('denied', 'NotAllowedError'), true)).toBe(CLIPBOARD_PASTE_COPY.blocked(shortcut));
    expect(clipboardPasteErrorMessage(new DOMException('Document is not focused.', 'NotAllowedError'), true)).toBe(CLIPBOARD_COPY.focus);
    expect(clipboardPasteErrorMessage(new FileOpenRefusal('Too large for this device.'), true)).toBe('Too large for this device.');
    expect(clipboardPasteErrorMessage(new Error('decode failed'), true)).toBe(EDITOR_ACTION_ERROR_COPY.paste);
  });
});

describe('canvas paste from a focused non-text control', () => {
  it.each(['checkbox', 'range'])('opens a pasted image when a %s holds focus, under the real isEditableTarget', (type) => {
    const ports = mountKeyboard({ isEditableTarget });
    const control = document.createElement('input');
    control.type = type;
    document.body.append(control);
    const event = pasteImage(control);
    expect(event.defaultPrevented).toBe(true);
    expect(ports.openImage).toHaveBeenCalledTimes(1);
  });

  it.each([['treegrid', 'row'], ['listbox', 'option']])('takes an image pasted while a %s %s has focus', (container, role) => {
    const ports = mountKeyboard({ isEditableTarget });
    const panel = document.createElement('div');
    panel.setAttribute('role', container);
    const row = document.createElement('div');
    row.setAttribute('role', role);
    row.dataset.historyIndex = '0';
    const rename = document.createElement('input');
    row.append(rename);
    panel.append(row);
    document.body.append(panel);
    expect(pasteImage(row).defaultPrevented).toBe(true);
    expect(ports.openImage).toHaveBeenCalledTimes(1);
    pasteImage(rename);
    expect(ports.openImage).toHaveBeenCalledTimes(1);
  });

  it('leaves a paste alone on a row inside a dialog', () => {
    const ports = mountKeyboard({ isEditableTarget });
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.innerHTML = '<div role="row"></div>';
    document.body.append(dialog);
    pasteImage(dialog.firstElementChild as HTMLElement);
    expect(ports.openImage).not.toHaveBeenCalled();
  });

  it('still leaves a paste in a text field alone', () => {
    const ports = mountKeyboard({ isEditableTarget });
    const field = document.createElement('input');
    document.body.append(field);
    pasteImage(field);
    expect(ports.openImage).not.toHaveBeenCalled();
  });
});
