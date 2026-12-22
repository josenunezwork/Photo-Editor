// @vitest-environment jsdom
import { useRef, type ReactNode } from 'react';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isEditableTarget, isLocalShortcutBoundary } from '@/lib/shell/keymap';
import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { createRasterLayer, createTextContent, type Layer } from '@/model/Layer';

import { announceAreaWhenAskIsReady, announceAskArea } from './canvasContextMenu';
import { LayerPickerMenu } from './CanvasView';
import type { LayerPickerState } from './hooks/interactionTypes';

/**
 * GR2 — the photo's right-click menu declares menu semantics, so it has to
 * implement them. These are behavioural tests at the component boundary with
 * real key events and `document.activeElement` assertions, because the defect
 * this file guards was precisely a surface whose markup claimed a keyboard
 * model it never ran: a handler-call assertion would have passed throughout.
 */

const originalHasPointerCapture = Object.getOwnPropertyDescriptor(Element.prototype, 'hasPointerCapture');
const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');

function makeLayers(): Layer[] {
  const caption = createRasterLayer({ height: 8, name: 'Caption', width: 8 });

  return [
    createRasterLayer({ height: 8, name: 'Background', width: 8 }),
    createRasterLayer({ height: 8, name: 'Middle', width: 8 }),
    { ...caption, text: createTextContent(8, 8) },
  ];
}

interface HarnessProps {
  layers: readonly Layer[];
  onCanvasPointerDown: () => void;
  onClose: () => void;
  onSelectLayer: (layerId: string) => void;
  picker: LayerPickerState | null;
  commands?: readonly EditorCommandSource[];
  onRunCommand?: (command: EditorCommandSource, picker: LayerPickerState) => void;
}

/**
 * Stands in for the canvas workspace: a focusable `tabindex="-1"` host that
 * owns the context-menu gesture, exactly as `#canvas-workspace` does.
 */
function Harness({ commands, layers, onRunCommand, onCanvasPointerDown, onClose, onSelectLayer, picker }: HarnessProps): ReactNode {
  const openerRef = useRef<HTMLElement | null>(null);

  return (
    <section
      aria-label="Canvas workspace"
      data-testid="opener"
      onPointerDown={onCanvasPointerDown}
      ref={openerRef}
      tabIndex={-1}
    >
      <LayerPickerMenu
        getCommands={commands ? () => commands : undefined}
        layers={layers}
        onRunCommand={onRunCommand}
        onClose={onClose}
        onSelectLayer={onSelectLayer}
        openerRef={openerRef}
        picker={picker}
      />
    </section>
  );
}

function renderPicker(layers: readonly Layer[], picker: LayerPickerState | null) {
  const onCanvasPointerDown = vi.fn();
  const onClose = vi.fn();
  const onSelectLayer = vi.fn();
  const harness = (nextPicker: LayerPickerState | null) => (
    <Harness
      layers={layers}
      onCanvasPointerDown={onCanvasPointerDown}
      onClose={onClose}
      onSelectLayer={onSelectLayer}
      picker={nextPicker}
    />
  );
  const view = render(harness(picker));
  const rerenderWith = (nextPicker: LayerPickerState | null) => {
    view.rerender(harness(nextPicker));
  };

  return { onCanvasPointerDown, onClose, onSelectLayer, rerenderWith };
}

function pickerFor(layers: readonly Layer[]): LayerPickerState {
  return { layerIds: layers.map((layer) => layer.id), x: 40, y: 60 };
}

async function menuItems(): Promise<HTMLElement[]> {
  return waitFor(() => {
    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(3);
    return items;
  });
}

beforeEach(() => {
  Object.defineProperty(Element.prototype, 'hasPointerCapture', { configurable: true, value: () => false });
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalHasPointerCapture) {
    Object.defineProperty(Element.prototype, 'hasPointerCapture', originalHasPointerCapture);
  }
  if (originalScrollIntoView) {
    Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollIntoView);
  }
});

describe('LayerPickerMenu', () => {
  it('renders nothing while the picker is closed', () => {
    renderPicker(makeLayers(), null);

    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByRole('menuitem')).toBeNull();
  });

  it('moves focus into the menu when it opens', async () => {
    const layers = makeLayers();
    renderPicker(layers, pickerFor(layers));

    const menu = await screen.findByRole('menu');

    // Focus identity, not a spy: the defect was a menu that rendered without
    // ever taking focus, and every handler it did have still ran.
    await waitFor(() => {
      expect(menu.contains(document.activeElement)).toBe(true);
    });
    expect(document.activeElement).not.toBe(document.body);
  });

  it('names the menu from its visible heading and lists one item per layer', async () => {
    const layers = makeLayers();
    renderPicker(layers, pickerFor(layers));

    const menu = await screen.findByRole('menu', { name: 'Select Layer' });
    const items = await menuItems();

    expect(menu.contains(items[0])).toBe(true);
    expect(items.map((item) => item.textContent)).toEqual([
      'BackgroundLayer',
      'MiddleLayer',
      'CaptionText',
    ]);
  });

  it('roves focus across items with Arrow, Home and End', async () => {
    const layers = makeLayers();
    renderPicker(layers, pickerFor(layers));

    const menu = await screen.findByRole('menu');
    const items = await menuItems();

    await waitFor(() => {
      expect(menu.contains(document.activeElement)).toBe(true);
    });

    fireEvent.keyDown(document.activeElement ?? menu, { key: 'ArrowDown' });
    await waitFor(() => {
      expect(document.activeElement).toBe(items[0]);
    });

    fireEvent.keyDown(document.activeElement ?? menu, { key: 'ArrowDown' });
    await waitFor(() => {
      expect(document.activeElement).toBe(items[1]);
    });

    fireEvent.keyDown(document.activeElement ?? menu, { key: 'End' });
    await waitFor(() => {
      expect(document.activeElement).toBe(items[2]);
    });

    fireEvent.keyDown(document.activeElement ?? menu, { key: 'Home' });
    await waitFor(() => {
      expect(document.activeElement).toBe(items[0]);
    });

    fireEvent.keyDown(document.activeElement ?? menu, { key: 'ArrowDown' });
    await waitFor(() => {
      expect(document.activeElement).toBe(items[1]);
    });

    fireEvent.keyDown(document.activeElement ?? menu, { key: 'ArrowUp' });
    await waitFor(() => {
      expect(document.activeElement).toBe(items[0]);
    });
  });

  it('keeps exactly one item in the tab order as focus roves', async () => {
    const layers = makeLayers();
    renderPicker(layers, pickerFor(layers));

    const menu = await screen.findByRole('menu');
    const items = await menuItems();

    await waitFor(() => {
      expect(menu.contains(document.activeElement)).toBe(true);
    });
    fireEvent.keyDown(document.activeElement ?? menu, { key: 'ArrowDown' });
    await waitFor(() => {
      expect(document.activeElement).toBe(items[0]);
    });

    // A roving tabindex: the focused item is the single tab stop, the rest are
    // programmatically focusable only. The pre-fix markup made all three plain
    // buttons, i.e. three tab stops inside a menu.
    expect(items.map((item) => item.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);

    fireEvent.keyDown(document.activeElement ?? menu, { key: 'ArrowDown' });
    await waitFor(() => {
      expect(document.activeElement).toBe(items[1]);
    });
    expect(items.map((item) => item.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
  });

  it('activates a layer with Enter and asks to close', async () => {
    const layers = makeLayers();
    const { onClose, onSelectLayer } = renderPicker(layers, pickerFor(layers));

    const menu = await screen.findByRole('menu');
    const items = await menuItems();

    await waitFor(() => {
      expect(menu.contains(document.activeElement)).toBe(true);
    });
    fireEvent.keyDown(document.activeElement ?? menu, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement ?? menu, { key: 'ArrowDown' });
    await waitFor(() => {
      expect(document.activeElement).toBe(items[1]);
    });

    fireEvent.keyDown(items[1], { key: 'Enter' });
    await waitFor(() => {
      expect(onSelectLayer).toHaveBeenCalledWith(layers[1].id);
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('dismisses on Escape pressed from inside the menu', async () => {
    const layers = makeLayers();
    const { onClose } = renderPicker(layers, pickerFor(layers));

    const menu = await screen.findByRole('menu');

    await waitFor(() => {
      expect(menu.contains(document.activeElement)).toBe(true);
    });

    // Escape is dispatched at the real focused element, not at the document:
    // the canvas keymap stands down inside `[role="menu"]`, so a menu that did
    // not own Escape itself would simply not close.
    fireEvent.keyDown(document.activeElement ?? menu, { key: 'Escape' });

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('returns focus to the opener when it closes', async () => {
    const layers = makeLayers();
    const { rerenderWith } = renderPicker(layers, pickerFor(layers));

    const menu = await screen.findByRole('menu');
    const opener = screen.getByTestId('opener');

    await waitFor(() => {
      expect(menu.contains(document.activeElement)).toBe(true);
    });

    rerenderWith(null);

    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });

  it('sits behind the editor keymap boundary so canvas keys cannot fire under it', async () => {
    const layers = makeLayers();
    renderPicker(layers, pickerFor(layers));

    const menu = await screen.findByRole('menu');
    const items = await menuItems();

    // `useCanvasInteraction`'s window keydown listener bails on
    // `isEditableTarget`, and the global editor keymap on
    // `isLocalShortcutBoundary`. Both are role-driven, so declaring real menu
    // roles is what stops an Arrow press here from nudging the active layer.
    expect(isEditableTarget(menu)).toBe(true);
    expect(isEditableTarget(items[0])).toBe(true);
    expect(isLocalShortcutBoundary(items[0])).toBe(true);
  });

  it('stops a press inside the menu from reaching the canvas surface', async () => {
    const layers = makeLayers();
    const { onCanvasPointerDown } = renderPicker(layers, pickerFor(layers));

    const menu = await screen.findByRole('menu');
    const items = await menuItems();

    // The content is portaled to `document.body`, but React still propagates
    // its events up the *React* tree to the canvas workspace — which clears the
    // picker and starts a tool interaction on pointerdown. Assert at that
    // React boundary, not on a native listener the portal could never reach.
    fireEvent.pointerDown(items[0]);
    fireEvent.pointerDown(menu);

    expect(onCanvasPointerDown).not.toHaveBeenCalled();

    // The fence is the menu's, not the harness's: a press on the canvas itself
    // still arrives.
    fireEvent.pointerDown(screen.getByTestId('opener'));
    expect(onCanvasPointerDown).toHaveBeenCalledTimes(1);
  });
});

describe('the photo right-click menu', () => {
  const source = (id: string, title: string, shortcut?: string): EditorCommandSource =>
    ({ id, title, group: 'Edit', enabled: true, run: vi.fn(), ...(shortcut ? { shortcut } : {}) });
  const commands = [
    source('editor.select.all', 'All', 'Cmd+A'), source('editor.select.none', 'None', 'Cmd+D'), source('editor.select.subject', 'Subject'),
    source('editor.edit.copy-composite', 'Copy Composite', 'Cmd+C'), source('editor.edit.paste-place-image', 'Paste Photo', 'Cmd+V'),
    source('editor.window.agent-run', 'Ask'),
  ];
  const rows = ['Select Subject', 'Select All', 'Deselect', 'Copy', 'Paste', 'Ask About This Area…'];
  const open = (layers: readonly Layer[], list = commands) => {
    const onRunCommand = vi.fn();
    const picker: LayerPickerState = { ...pickerFor(layers), point: { documentId: 'doc', x: 3, y: 4 } };
    render(<Harness commands={list} layers={layers} onCanvasPointerDown={vi.fn()} onClose={vi.fn()} onRunCommand={onRunCommand} onSelectLayer={vi.fn()} picker={picker} />);
    return { onRunCommand, picker };
  };
  const names = () => screen.getAllByRole('menuitem').map((item) => item.firstElementChild?.textContent);

  it('offers the next steps and no layer list when one layer is there', async () => {
    const { onRunCommand, picker } = open(makeLayers().slice(0, 1));
    expect(await screen.findByRole('menu', { name: 'Photo' })).toBeTruthy();
    expect(names()).toEqual(rows);
    expect(screen.queryByText('Select Layer')).toBeNull();
    expect(screen.getAllByRole('separator')).toHaveLength(2);
    expect(screen.getByRole('menuitem', { name: /^Select All/u }).textContent).toMatch(/A$/u);
    fireEvent.click(screen.getByRole('menuitem', { name: /^Copy/u }));
    expect(onRunCommand).toHaveBeenCalledWith(commands[3], picker);
  });

  it('adds the layers under Select Layer when there are several', async () => {
    open(makeLayers());
    await screen.findByRole('menu', { name: 'Photo' });
    expect(names()).toEqual([...rows, 'Background', 'Middle', 'Caption']);
    expect(screen.getByText('Select Layer')).toBeTruthy();
  });

  it('offers selection steps only while they can be used', async () => {
    const invert = source('editor.select.invert', 'Invert'), feather = source('editor.select.feather', 'Feather');
    open(makeLayers().slice(0, 1), [...commands, invert, { ...feather, enabled: false }]);
    await screen.findByRole('menu', { name: 'Photo' });
    expect(names()).toEqual(['Select Subject', 'Select All', 'Deselect', 'Invert Selection', 'Copy', 'Paste', 'Ask About This Area…']);
  });

  it('leaves Ask out of a build without it', async () => {
    open(makeLayers().slice(0, 1), commands.slice(0, 5));
    await screen.findByRole('menu', { name: 'Photo' });
    expect(names()).toEqual(rows.slice(0, 5));
  });

  it('offers the area each frame until Ask takes it, and gives up at the next press', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => { frames.length = 0; });
    const step = () => frames.splice(0).forEach((callback) => callback(0));
    const detail = { documentId: 'doc', x: 3, y: 4, layerIds: ['a'], pickLayer: vi.fn() };
    const announce = vi.fn(() => announceAskArea(detail) ? 'taken' as const : 'waiting' as const);

    announceAreaWhenAskIsReady(announce);
    step(); step();
    expect(announce).toHaveBeenCalledTimes(2);
    const take = (event: Event) => event.preventDefault();
    window.addEventListener('gimpshop:ask-area-context', take);
    step(); step();
    window.removeEventListener('gimpshop:ask-area-context', take);
    expect(announce).toHaveBeenCalledTimes(3);

    announceAreaWhenAskIsReady(announce);
    fireEvent.pointerDown(window);
    step();
    expect(announce).toHaveBeenCalledTimes(3);
  });
});
