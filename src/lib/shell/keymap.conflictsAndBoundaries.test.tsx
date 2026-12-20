// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument, createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import {
  KEYBOARD_SHORTCUT_SECTIONS,
  SHORTCUTS,
  TOOL_SHORTCUTS,
  adjacentLayerId,
  applyOpacityKey,
  ariaKeyShortcut,
  editorKeymapAllowedInHub,
  isCommandPaletteShortcut,
  toolForKey,
  useGlobalKeymap,
  type GlobalKeymapActions,
} from './keymap';

function makeActions(): GlobalKeymapActions {
  return {
    actualSize: vi.fn(),
    copyCompositeToClipboard: vi.fn(async () => undefined),
    cutPixelsToClipboard: vi.fn(async () => undefined),
    fitToWindow: vi.fn(),
    openFilePicker: vi.fn(async () => undefined),
    previewEffectSolo: vi.fn(() => false),
    saveProject: vi.fn(async () => true),
    showToast: vi.fn(),
  };
}

function makeDialogs() {
  return {
    copyEditorHandoffPack: vi.fn(),
    openAsk: vi.fn(),
    openCanvasSize: vi.fn(),
    openExport: vi.fn(),
    openImageSize: vi.fn(),
    openMergeDown: vi.fn(),
    openNewDocument: vi.fn(),
    openNewLayer: vi.fn(),
    openPreferences: vi.fn(),
    openUngroupLayer: vi.fn(),
    quickExport: vi.fn(),
    toggleCommandPalette: vi.fn(),
    toggleShortcuts: vi.fn(),
  };
}

function KeymapHost({ actions, dialogs }: { actions: GlobalKeymapActions; dialogs: ReturnType<typeof makeDialogs> }) {
  useGlobalKeymap(actions, dialogs);
  return <div id="canvas-workspace" tabIndex={-1} />;
}

const baselineState = useEditorStore.getState();

beforeEach(() => {
  useEditorStore.setState({
    ...baselineState,
    activeTool: 'move',
    compareEffectsEnabled: false,
    compareEffectsPeek: false,
    document: createBlankDocument(64, 64),
    hubOpen: false,
    showRulers: true,
    zenMode: false,
  });
});

afterEach(() => {
  cleanup();
  useEditorStore.setState(baselineState);
});

describe('shortcut modifier bleed and conflicts', () => {
  it.fails(
    'does not hijack Cmd+Shift+K or Cmd+Alt+K as the Command Palette shortcut (shortcutBoundaries.ts:174-178)',
    () => {
      // Defect: isCommandPaletteShortcut only checks (metaKey || ctrlKey) && key === 'k'
      // without checking !shiftKey && !altKey, so Cmd+Shift+K and Cmd+Alt+K toggle the
      // Command Palette and suppress browser/OS chords.
      const actions = makeActions();
      const dialogs = makeDialogs();
      render(<KeymapHost actions={actions} dialogs={dialogs} />);

      const shiftK = new KeyboardEvent('keydown', { key: 'k', metaKey: true, shiftKey: true, cancelable: true, bubbles: true });
      const altK = new KeyboardEvent('keydown', { key: 'k', metaKey: true, altKey: true, cancelable: true, bubbles: true });

      expect(isCommandPaletteShortcut(shiftK)).toBe(false);
      expect(isCommandPaletteShortcut(altK)).toBe(false);

      window.dispatchEvent(shiftK);
      window.dispatchEvent(altK);

      expect(dialogs.toggleCommandPalette).not.toHaveBeenCalled();
      expect(shiftK.defaultPrevented).toBe(false);
      expect(altK.defaultPrevented).toBe(false);
    },
  );

  it.fails(
    'rejects extra Alt/Shift modifiers on Hub-allowed chords Cmd+K, Cmd+N, and Cmd+Shift+P (shortcutBoundaries.ts:215,227,239)',
    () => {
      // Defect: editorKeymapAllowedInHub omits !shiftKey/!altKey on Cmd+K (L215),
      // !altKey on Cmd+N (L227), and !altKey on Cmd+Shift+P (L239).
      expect(editorKeymapAllowedInHub({ key: 'k', metaKey: true, ctrlKey: false, shiftKey: true, altKey: false })).toBe(false);
      expect(editorKeymapAllowedInHub({ key: 'k', metaKey: true, ctrlKey: false, shiftKey: false, altKey: true })).toBe(false);
      expect(editorKeymapAllowedInHub({ key: 'n', metaKey: true, ctrlKey: false, shiftKey: false, altKey: true })).toBe(false);
      expect(editorKeymapAllowedInHub({ key: 'p', metaKey: true, ctrlKey: false, shiftKey: true, altKey: true })).toBe(false);
    },
  );

  it.fails(
    'ignores keydown events already handled by an earlier listener via event.preventDefault() (keymap.ts:122-670)',
    () => {
      // Defect: useGlobalKeymap does not guard on event.defaultPrevented at the top of onKeyDown
      // (only 3 isolated branches check it), so an earlier listener that calls preventDefault()
      // without stopPropagation() causes two actions to fire on one keypress.
      const actions = makeActions();
      const dialogs = makeDialogs();
      render(<KeymapHost actions={actions} dialogs={dialogs} />);

      const preHandled = (init: KeyboardEventInit) => {
        const event = new KeyboardEvent('keydown', { cancelable: true, bubbles: true, ...init });
        event.preventDefault();
        window.dispatchEvent(event);
      };

      preHandled({ key: 'k', metaKey: true });
      preHandled({ key: '?' });
      preHandled({ key: 'f' });
      preHandled({ key: 'b' });

      expect(dialogs.toggleCommandPalette).not.toHaveBeenCalled();
      expect(dialogs.toggleShortcuts).not.toHaveBeenCalled();
      expect(useEditorStore.getState().zenMode).toBe(false);
      expect(useEditorStore.getState().activeTool).toBe('move');
    },
  );

  it.fails(
    'ignores global shortcuts while an IME composition is active (keymap.ts:122-670)',
    () => {
      // Defect: useGlobalKeymap only checks event.isComposing / keyCode === 229 inside the
      // treegrid fallback (L160) and bare '/' (L558), not at the top of onKeyDown.
      const actions = makeActions();
      const dialogs = makeDialogs();
      render(<KeymapHost actions={actions} dialogs={dialogs} />);

      const composingF = new KeyboardEvent('keydown', { key: 'f', isComposing: true, cancelable: true, bubbles: true });
      const composingQuestion = new KeyboardEvent('keydown', { key: '?', isComposing: true, cancelable: true, bubbles: true });
      const composingBrush = new KeyboardEvent('keydown', { key: 'b', keyCode: 229, cancelable: true, bubbles: true });

      window.dispatchEvent(composingF);
      window.dispatchEvent(composingQuestion);
      window.dispatchEvent(composingBrush);

      expect(useEditorStore.getState().zenMode).toBe(false);
      expect(dialogs.toggleShortcuts).not.toHaveBeenCalled();
      expect(useEditorStore.getState().activeTool).toBe('move');
    },
  );

  it.fails(
    'publishes both Meta and Control in ariaKeyShortcut for Ctrl-spelled primary shortcuts projectHub, quickExport, and fillBackground (shortcutHelp.ts:22-63,417-426)',
    () => {
      // Defect: PRIMARY_SHORTCUT_KEYS omits 'projectHub', 'quickExport', and 'fillBackground'
      // (even though PRIMARY_SEARCH_SHORTCUT_VALUES includes all three at L76-78). On non-Mac
      // platforms where shortcutDisplayLabel spells them with Ctrl+, ariaKeyShortcut drops Meta+.
      expect(ariaKeyShortcut('Ctrl+Shift+P')).toBe('Meta+Shift+P Control+Shift+P');
      expect(ariaKeyShortcut('Alt+Shift+Ctrl+E')).toBe('Alt+Shift+Meta+E Alt+Shift+Control+E');
      expect(ariaKeyShortcut('Ctrl+Backspace')).toBe('Meta+Backspace Control+Backspace');
    },
  );

  it('keeps SHORTCUTS and TOOL_SHORTCUTS completely disjoint with no duplicate chord bindings', () => {
    const shortcutValues = new Set<string>(Object.values(SHORTCUTS));
    const collisions = Object.entries(TOOL_SHORTCUTS).filter(([, chord]) => shortcutValues.has(chord));
    expect(collisions).toEqual([]);

    // No single editor section in KEYBOARD_SHORTCUT_SECTIONS repeats a chord except intentional multi-context pointer gestures.
    for (const section of KEYBOARD_SHORTCUT_SECTIONS) {
      if (section.title === 'Canvas and Pointer' || section.title === 'Ask') continue;
      const chords = section.rows.map((row) => row.shortcut);
      expect(new Set(chords).size, `duplicate chord in section "${section.title}"`).toBe(chords.length);
    }
  });
});

describe('shortcut second-run toggles, Undo/Redo, and empty/zero boundaries', () => {
  it('toggles Zen Mode and Rulers cleanly on a second press after the first', () => {
    const actions = makeActions();
    const dialogs = makeDialogs();
    render(<KeymapHost actions={actions} dialogs={dialogs} />);

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', cancelable: true, bubbles: true })));
    expect(useEditorStore.getState().zenMode).toBe(true);
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', cancelable: true, bubbles: true })));
    expect(useEditorStore.getState().zenMode).toBe(false);

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', metaKey: true, cancelable: true, bubbles: true })));
    expect(useEditorStore.getState().showRulers).toBe(false);
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', metaKey: true, cancelable: true, bubbles: true })));
    expect(useEditorStore.getState().showRulers).toBe(true);
  });

  it('supports Cmd+Z Undo and Cmd+Shift+Z / Ctrl+Y Redo after shortcut-triggered document edits', () => {
    const actions = makeActions();
    const dialogs = makeDialogs();
    const bottom = createRasterLayer({ id: 'layer-bottom', name: 'Bottom', width: 64, height: 64 });
    const top = createRasterLayer({ id: 'layer-top', name: 'Top', width: 64, height: 64 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'Shortcut Undo', width: 64, height: 64, layers: [bottom, top], activeLayerId: top.id }),
    );
    render(<KeymapHost actions={actions} dialogs={dialogs} />);

    // Opacity shortcut '5' -> 50%, then Cmd+Z -> 100%, then Ctrl+Y -> 50%.
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: '5', cancelable: true, bubbles: true })));
    expect(useEditorStore.getState().document?.layers.find((l) => l.id === top.id)?.opacity).toBeCloseTo(0.5);

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, cancelable: true, bubbles: true })));
    expect(useEditorStore.getState().document?.layers.find((l) => l.id === top.id)?.opacity).toBeCloseTo(1);

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, cancelable: true, bubbles: true })));
    expect(useEditorStore.getState().document?.layers.find((l) => l.id === top.id)?.opacity).toBeCloseTo(0.5);

    // Cmd+G groups the layer -> Cmd+Z undoes -> Cmd+Shift+Z redoes.
    const layersBeforeGroup = useEditorStore.getState().document!.layers.length;
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', metaKey: true, cancelable: true, bubbles: true })));
    expect(useEditorStore.getState().document!.layers.length).toBeGreaterThan(layersBeforeGroup);

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, cancelable: true, bubbles: true })));
    expect(useEditorStore.getState().document!.layers.length).toBe(layersBeforeGroup);

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, cancelable: true, bubbles: true })));
    expect(useEditorStore.getState().document!.layers.length).toBeGreaterThan(layersBeforeGroup);
  });

  it('handles zero-layer documents and odd/unmapped keys without throwing', () => {
    const emptyDoc = createDocument({ name: 'Empty', width: 32, height: 32, layers: [], activeLayerId: null });
    expect(adjacentLayerId(emptyDoc, 1)).toBeNull();
    expect(adjacentLayerId(emptyDoc, -1)).toBeNull();

    useEditorStore.setState({ document: emptyDoc, activeLayerId: null, activeTool: 'move' });
    expect(applyOpacityKey(useEditorStore.getState(), 5)).toBe(false);

    for (const oddKey of ['', 'Dead', 'Unidentified', '🎨', '§', 'F24']) {
      expect(toolForKey(oddKey, false, 'move')).toBeNull();
    }
  });
});
