// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { useGlobalKeymap } from './keymap';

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
