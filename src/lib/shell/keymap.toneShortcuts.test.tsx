// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { useGlobalKeymap } from './keymap';
import { getLastAppliedFilter } from './repeatLastFilter';

function Harness() {
  useGlobalKeymap(null, {
    toggleCommandPalette: vi.fn(),
    toggleShortcuts: vi.fn(),
    openNewDocument: vi.fn(),
    openNewLayer: vi.fn(),
    openExport: vi.fn(),
    quickExport: vi.fn(),
    openMergeDown: vi.fn(),
    openUngroupLayer: vi.fn(),
    openImageSize: vi.fn(),
    openCanvasSize: vi.fn(),
    copyEditorHandoffPack: vi.fn(),
  });
  return <div data-testid="canvas" tabIndex={-1} />;
}

const initial = useEditorStore.getState();

beforeEach(() => {
  const layer = createRasterLayer({ name: 'Shot', width: 40, height: 30 });
  useEditorStore.setState({
    document: createDocument({ activeLayerId: layer.id, height: 30, layers: [layer], name: 'Shot', width: 40 }),
    activeLayerId: layer.id,
    selectedLayerIds: [layer.id],
    selectedEffectId: null,
    history: createHistoryState(),
    hubOpen: false,
  });
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: initial.document, history: initial.history, hubOpen: initial.hubOpen, selectedEffectId: null });
});

const effects = () => useEditorStore.getState().document?.layers[0]?.effects ?? [];
const press = (key: string) => fireEvent.keyDown(screen.getByTestId('canvas'), { key, metaKey: true, ctrlKey: true });

describe('Levels, Curves, Hue-Saturation and Color Balance shortcuts', () => {
  it.each([
    ['l', 'levels'],
    ['m', 'curves'],
    ['u', 'hue-saturation'],
    ['b', 'color-balance'],
  ] as const)(
    'Cmd+%s reveals Inspector and reopens an untouched %s effect instead of stacking another',
    (key, type) => {
      useEditorStore.setState({
        experienceMode: 'essentials',
        activeEssentialPanel: 'layers',
        showPanels: false,
        panelDockFocusRequest: null,
      });
      render(<Harness />);

      press(key);
      const firstId = effects()[0]?.id;
      expect(firstId).toBeTruthy();
      expect(useEditorStore.getState().showPanels).toBe(true);
      expect(useEditorStore.getState().activeEssentialPanel).toBe('properties');
      expect(useEditorStore.getState().panelDockFocusRequest).toMatchObject({
        panel: 'properties',
        target: { kind: 'effect', nodeId: firstId },
      });

      useEditorStore.setState({ activeEssentialPanel: 'layers', panelDockFocusRequest: null });
      press(key);
      press(key);

      expect(effects().map((node) => node.type)).toEqual([type]);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      expect(useEditorStore.getState().selectedEffectId).toBe(firstId);
      expect(useEditorStore.getState().activeEssentialPanel).toBe('properties');
      expect(useEditorStore.getState().panelDockFocusRequest).toMatchObject({
        panel: 'properties',
        target: { kind: 'effect', nodeId: firstId },
      });
    },
  );

  it('keeps Cmd+I (Invert) instant without forcing Inspector open', () => {
    useEditorStore.setState({
      experienceMode: 'essentials',
      activeEssentialPanel: 'layers',
      showPanels: false,
      panelDockFocusRequest: null,
    });
    render(<Harness />);

    press('i');

    expect(effects().map((node) => node.type)).toEqual(['invert-perceptual']);
    expect(useEditorStore.getState().showPanels).toBe(false);
    expect(useEditorStore.getState().activeEssentialPanel).toBe('layers');
    expect(useEditorStore.getState().panelDockFocusRequest).toBeNull();
  });

  it('Cmd+Shift+U reveals Inspector and reopens an untouched Desaturate like its menu row', () => {
    useEditorStore.setState({ experienceMode: 'essentials', activeEssentialPanel: 'layers', showPanels: false, panelDockFocusRequest: null });
    render(<Harness />);
    const pressShiftU = () => fireEvent.keyDown(screen.getByTestId('canvas'), { key: 'u', metaKey: true, ctrlKey: true, shiftKey: true });

    pressShiftU();
    pressShiftU();

    expect(effects().map((node) => node.type)).toEqual(['desaturate']);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().activeEssentialPanel).toBe('properties');
  });

  it('adds a new effect once the top one has been adjusted', () => {
    render(<Harness />);

    press('l');
    const first = effects()[0];
    if (!first) throw new Error('Levels was not added');
    const layerId = useEditorStore.getState().document?.layers[0]?.id ?? '';
    useEditorStore.getState().setEffectParam(layerId, first.id, 'space', 'linear');
    press('l');

    expect(effects().map((node) => node.type)).toEqual(['levels', 'levels']);
    expect(useEditorStore.getState().selectedEffectId).toBe(effects()[1]?.id);
  });
});

describe('Cmd+F repeats the last filter', () => {
  const pressF = () => fireEvent.keyDown(screen.getByTestId('canvas'), { key: 'f', metaKey: true, ctrlKey: true });
  const layerId = () => useEditorStore.getState().document?.layers[0]?.id ?? '';

  it('before any filter has run, Cmd+F adds nothing but still keeps browser Find away', () => {
    render(<Harness />);
    expect(getLastAppliedFilter()).toBeNull();

    expect(pressF()).toBe(false);

    expect(effects()).toEqual([]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('adds a fresh copy of the last filter with its last settings as one Undo step', () => {
    render(<Harness />);
    const store = useEditorStore.getState();
    store.addEffectToActiveLayer('gaussian-blur');
    const first = effects()[0]!;
    useEditorStore.getState().setEffectParam(layerId(), first.id, 'stdDevX', 6);
    // A tone adjustment afterwards is not a filter, so it is not what Cmd+F repeats.
    useEditorStore.getState().addEffectToActiveLayer('levels');
    const steps = useEditorStore.getState().history.undoStack.length;

    expect(pressF()).toBe(false);

    expect(effects().map((node) => node.type)).toEqual(['gaussian-blur', 'levels', 'gaussian-blur']);
    const repeat = effects()[2]!;
    expect(repeat.id).not.toBe(first.id);
    expect(repeat.params.stdDevX).toBe(6);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(steps + 1);
    expect(useEditorStore.getState().selectedEffectId).toBe(repeat.id);

    // The repeat owns its settings: changing it does not change what the next repeat copies.
    useEditorStore.getState().setEffectParam(layerId(), repeat.id, 'stdDevY', 9);
    expect(getLastAppliedFilter()?.params.stdDevY).toBe(9);
    expect(first.params.stdDevY).not.toBe(9);

    useEditorStore.getState().undo('press');
    useEditorStore.getState().undo('press');
    expect(effects().map((node) => node.type)).toEqual(['gaussian-blur', 'levels']);
  });

  it('Undo and Redo do not change what Cmd+F repeats', () => {
    render(<Harness />);
    useEditorStore.getState().addEffectToActiveLayer('gaussian-blur');
    useEditorStore.getState().setEffectParam(layerId(), effects()[0]!.id, 'stdDevX', 3);
    useEditorStore.getState().undo('press');
    useEditorStore.getState().redo('press');
    useEditorStore.getState().undo('press');
    expect(getLastAppliedFilter()?.params.stdDevX).toBe(3);
  });
});
