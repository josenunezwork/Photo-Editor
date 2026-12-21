// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { useGlobalKeymap } from './keymap';

// Layer and selection keys of the global keymap: Cmd/Ctrl+I on a mask target, Cmd/Ctrl+Option+G
// over a multi-layer selection, and Arrow nudges of the selection outline under a selection tool.

function makeDialogs() {
  return {
    toggleCommandPalette: vi.fn(),
    toggleShortcuts: vi.fn(),
    openNewDocument: vi.fn(),
    openNewLayer: vi.fn(),
    openExport: vi.fn(),
    openMergeDown: vi.fn(),
    copyEditorHandoffPack: vi.fn(),
  };
}

function Harness() {
  useGlobalKeymap(null, makeDialogs());
  return <div data-testid="canvas" tabIndex={-1} />;
}

const initial = useEditorStore.getState();

function install(layers: Layer[], activeLayerId: string, extra: Partial<Document> = {}): void {
  useEditorStore.setState({ history: createHistoryState(), hubOpen: false, quickMaskActive: false, activeEditTarget: null });
  useEditorStore.getState().setDocument({
    ...createDocument({ activeLayerId, height: 100, layers, name: 'Keys', width: 100 }),
    ...extra,
  });
  useEditorStore.getState().setLayerSelection([activeLayerId], activeLayerId);
}

const layer = (id: string) => useEditorStore.getState().document!.layers.find((candidate) => candidate.id === id)!;
const press = (init: KeyboardEventInit) => fireEvent.keyDown(screen.getByTestId('canvas'), init);

beforeEach(() => {
  render(<Harness />);
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({
    document: initial.document,
    history: initial.history,
    hubOpen: initial.hubOpen,
    activeTool: initial.activeTool,
    quickMaskActive: false,
    activeEditTarget: null,
  });
});

describe('Cmd/Ctrl+I with a layer mask as the edit target', () => {
  it('inverts a raster layer’s mask in one undoable step and adds no colour effect', () => {
    const photo = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 100, height: 100 }), hasMask: true };
    install([photo], photo.id);
    useEditorStore.setState({ activeEditTarget: { kind: 'mask', layerId: photo.id } });
    const depth = useEditorStore.getState().history.undoStack.length;

    expect(press({ key: 'i', code: 'KeyI', metaKey: true })).toBe(false);

    expect(layer('photo').maskProperties?.inverted).toBe(true);
    expect(layer('photo').effects).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
    useEditorStore.getState().undo();
    expect(layer('photo').maskProperties?.inverted ?? false).toBe(false);
  });

  it('inverts a group’s mask too', () => {
    const group = { ...createGroupLayer({ id: 'group', name: 'Group', width: 100, height: 100 }), hasMask: true };
    install([group], group.id);
    useEditorStore.setState({ activeEditTarget: { kind: 'mask', layerId: group.id } });

    press({ key: 'i', code: 'KeyI', ctrlKey: true });

    expect(layer('group').maskProperties?.inverted).toBe(true);
  });

  it('is a clean no-op on a locked layer’s mask', () => {
    const photo = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 100, height: 100, locked: true }), hasMask: true };
    install([photo], photo.id);
    useEditorStore.setState({ activeEditTarget: { kind: 'mask', layerId: photo.id } });
    const depth = useEditorStore.getState().history.undoStack.length;

    expect(press({ key: 'i', code: 'KeyI', metaKey: true })).toBe(false);

    expect(layer('photo').maskProperties?.inverted ?? false).toBe(false);
    expect(layer('photo').effects).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth);
  });

  it('still adds Invert to the pixels when the layer itself is the edit target', () => {
    const photo = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 100, height: 100 }), hasMask: true };
    install([photo], photo.id);
    useEditorStore.setState({ activeEditTarget: { kind: 'layer', layerId: photo.id } });

    press({ key: 'i', code: 'KeyI', metaKey: true });

    expect(layer('photo').effects.map((node) => node.type)).toContain('invert-perceptual');
    expect(layer('photo').maskProperties?.inverted ?? false).toBe(false);
  });
});

describe('Cmd/Ctrl+Option+G over several selected layers', () => {
  it('clips every selected layer in one History step', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 100, height: 100 });
    const a = createRasterLayer({ id: 'a', name: 'A', width: 100, height: 100 });
    const b = createRasterLayer({ id: 'b', name: 'B', width: 100, height: 100 });
    install([base, a, b], b.id);
    useEditorStore.getState().setLayerSelection([a.id, b.id], b.id);
    const depth = useEditorStore.getState().history.undoStack.length;

    press({ key: '©', code: 'KeyG', altKey: true, metaKey: true });

    expect(useEditorStore.getState().document!.layers.map((entry) => entry.clipToBelow)).toEqual([false, true, true]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
  });
});

describe('Arrow keys with a selection tool', () => {
  function installSelection(tool: string): void {
    const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: 100, height: 100 });
    install([photo], photo.id);
    useEditorStore.getState().setSelectionDirect(rasterizeRectangle({ x: 20, y: 20, w: 10, h: 10 }, { width: 100, height: 100, antialias: false }), 'Start');
    useEditorStore.setState({ activeTool: tool as never });
  }
  const bounds = () => useEditorStore.getState().document!.selection?.bounds;
  const labels = () => useEditorStore.getState().history.undoStack.map((command) => command.label);

  it('nudges the outline 1 px, 10 px with Shift, as one Undo step', () => {
    installSelection('marquee');

    expect(press({ key: 'ArrowRight', code: 'ArrowRight' })).toBe(false);
    expect(bounds()).toEqual({ x: 21, y: 20, w: 10, h: 10 });
    press({ key: 'ArrowDown', code: 'ArrowDown', shiftKey: true });
    expect(bounds()).toEqual({ x: 21, y: 30, w: 10, h: 10 });
    expect(labels()).toEqual(['Start', 'Move selection']);

    useEditorStore.getState().undo();
    expect(bounds()).toEqual({ x: 20, y: 20, w: 10, h: 10 });
  });

  it('works for the lasso and wand tools as well', () => {
    installSelection('lasso');
    press({ key: 'ArrowLeft', code: 'ArrowLeft' });
    expect(bounds()).toEqual({ x: 19, y: 20, w: 10, h: 10 });
    useEditorStore.setState({ activeTool: 'wand' });
    press({ key: 'ArrowUp', code: 'ArrowUp' });
    expect(bounds()).toEqual({ x: 19, y: 19, w: 10, h: 10 });
  });

  it('stops at the canvas edge without a History entry', () => {
    const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: 100, height: 100 });
    install([photo], photo.id);
    useEditorStore.getState().setSelectionDirect(rasterizeRectangle({ x: 0, y: 5, w: 10, h: 10 }, { width: 100, height: 100, antialias: false }), 'Start');
    useEditorStore.setState({ activeTool: 'marquee' });

    expect(press({ key: 'ArrowLeft', code: 'ArrowLeft' })).toBe(false);
    expect(bounds()).toEqual({ x: 0, y: 5, w: 10, h: 10 });
    expect(labels()).toEqual(['Start']);
  });

  it('leaves the selection alone under Move, Brush and Quick Mask', () => {
    installSelection('move');
    press({ key: 'ArrowRight', code: 'ArrowRight' });
    useEditorStore.setState({ activeTool: 'brush' });
    press({ key: 'ArrowRight', code: 'ArrowRight' });
    useEditorStore.setState({ activeTool: 'marquee', quickMaskActive: true });
    press({ key: 'ArrowRight', code: 'ArrowRight' });

    expect(bounds()).toEqual({ x: 20, y: 20, w: 10, h: 10 });
    expect(labels()).toEqual(['Start']);
  });

  it('leaves Arrow keys to a focused canvas guide', () => {
    installSelection('marquee');
    const guide = document.createElement('button');
    guide.setAttribute('data-canvas-guide-id', 'g1');
    document.body.appendChild(guide);
    fireEvent.keyDown(guide, { key: 'ArrowRight', code: 'ArrowRight' });
    guide.remove();
    expect(bounds()).toEqual({ x: 20, y: 20, w: 10, h: 10 });
  });

  it('leaves Arrow keys alone when something earlier already handled them', () => {
    installSelection('marquee');
    const event = new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true });
    event.preventDefault();
    window.dispatchEvent(event);
    expect(bounds()).toEqual({ x: 20, y: 20, w: 10, h: 10 });
  });
});
