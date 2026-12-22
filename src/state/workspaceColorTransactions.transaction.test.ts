// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';

const CANVAS_VIEW_PREFERENCES_KEY = 'gimpshop:canvasViewPreferences:v1';
const COLOR_PREFERENCES_KEY = 'gimpshop:colorPreferences:v1';

async function freshEditorStore() {
  vi.resetModules();
  return import('./editorStore');
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('saved palette state transactions', () => {
  it('gives every palette mutation entrypoint one reversible previous value', async () => {
    const { useEditorStore } = await freshEditorStore();
    const initial = ['#0000ff', '#ff0000', '#00ff00'];
    const mutations: Array<readonly [string, () => void]> = [
      ['add one', () => { useEditorStore.getState().addSavedColor('#abcdef'); }],
      ['add many', () => { useEditorStore.getState().addSavedColors(['#abcdef', '#fedcba']); }],
      ['clear', () => { useEditorStore.getState().clearSavedColors(); }],
      ['delete', () => { useEditorStore.getState().deleteSavedColor('#ff0000'); }],
      ['move', () => { useEditorStore.getState().moveSavedColor('#ff0000', 0); }],
      ['sort', () => { useEditorStore.getState().sortSavedColorsByHue(); }],
    ];

    for (const [label, mutate] of mutations) {
      useEditorStore.setState({ savedColors: [...initial], savedPaletteUndo: null });
      mutate();
      expect(useEditorStore.getState().savedPaletteUndo, label).toEqual(initial);
      expect(useEditorStore.getState().undoSavedPaletteChange(), label).toBe(true);
      expect(useEditorStore.getState().savedColors, label).toEqual(initial);
      expect(useEditorStore.getState().savedPaletteUndo, label).toBeNull();
    }
  });
});

describe('persisted ruler and pixel-grid preferences', () => {
  it('loads persisted values, writes each toggle, and reset restores persisted defaults', async () => {
    localStorage.setItem(CANVAS_VIEW_PREFERENCES_KEY, JSON.stringify({ showRulers: false, showPixelGrid: true }));
    const { useEditorStore } = await freshEditorStore();

    expect(useEditorStore.getState()).toMatchObject({ showRulers: false, showPixelGrid: true });

    useEditorStore.getState().toggleRulers();
    expect(useEditorStore.getState()).toMatchObject({ showRulers: true, showPixelGrid: true });
    expect(JSON.parse(localStorage.getItem(CANVAS_VIEW_PREFERENCES_KEY) ?? 'null')).toEqual({ showRulers: true, showPixelGrid: true });

    useEditorStore.getState().togglePixelGrid();
    expect(useEditorStore.getState()).toMatchObject({ showRulers: true, showPixelGrid: false });
    expect(JSON.parse(localStorage.getItem(CANVAS_VIEW_PREFERENCES_KEY) ?? 'null')).toEqual({ showRulers: true, showPixelGrid: false });

    useEditorStore.getState().resetWorkspace();
    expect(useEditorStore.getState()).toMatchObject({ showRulers: false, showPixelGrid: false });
    expect(JSON.parse(localStorage.getItem(CANVAS_VIEW_PREFERENCES_KEY) ?? 'null')).toEqual({ showRulers: false, showPixelGrid: false });
  });

  it('starts with rulers hidden when nothing is stored, and writes nothing until a toggle', async () => {
    const { useEditorStore } = await freshEditorStore();

    expect(useEditorStore.getState()).toMatchObject({ showRulers: false, showPixelGrid: false });
    expect(localStorage.getItem(CANVAS_VIEW_PREFERENCES_KEY)).toBeNull();

    useEditorStore.getState().toggleRulers();
    expect(useEditorStore.getState().showRulers).toBe(true);
    expect(JSON.parse(localStorage.getItem(CANVAS_VIEW_PREFERENCES_KEY) ?? 'null')).toEqual({ showRulers: true, showPixelGrid: false });
  });

  it('reads a stored choice to show rulers as-is and never rewrites it at boot', async () => {
    const stored = JSON.stringify({ showRulers: true, showPixelGrid: false });
    localStorage.setItem(CANVAS_VIEW_PREFERENCES_KEY, stored);
    const { useEditorStore } = await freshEditorStore();

    expect(useEditorStore.getState().showRulers).toBe(true);
    expect(localStorage.getItem(CANVAS_VIEW_PREFERENCES_KEY)).toBe(stored);
  });

  it('falls back to defaults for malformed or unavailable preference storage', async () => {
    for (const raw of ['{malformed', 'null', JSON.stringify({ showRulers: 'yes', showPixelGrid: 1 })]) {
      localStorage.clear();
      localStorage.setItem(CANVAS_VIEW_PREFERENCES_KEY, raw);
      const { useEditorStore } = await freshEditorStore();
      expect(useEditorStore.getState(), raw).toMatchObject({ showRulers: false, showPixelGrid: false });
    }

    localStorage.clear();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    const { useEditorStore } = await freshEditorStore();
    expect(useEditorStore.getState()).toMatchObject({ showRulers: false, showPixelGrid: false });
  });
});

describe('persisted foreground and background preferences', () => {
  it('restores both explicit choices in a new store, and the recent colors', async () => {
    const { useEditorStore } = await freshEditorStore();
    useEditorStore.getState().setForegroundColor('#FF2B55', true, 'preference');
    useEditorStore.getState().setBackgroundColor('#155EEF', true, 'preference');
    expect(useEditorStore.getState().recentColors).toEqual(['#155eef', '#ff2b55']);

    const reloaded = (await freshEditorStore()).useEditorStore.getState();
    expect(reloaded).toMatchObject({ foregroundColor: '#ff2b55', backgroundColor: '#155eef', recentColors: ['#155eef', '#ff2b55'] });
  });

  it('keeps working colors session-only and writes only the preference the person changed', async () => {
    const { useEditorStore } = await freshEditorStore();
    useEditorStore.getState().setBackgroundColor('#155eef', true, 'preference');
    useEditorStore.getState().setBackgroundColor('#123456');
    useEditorStore.getState().setForegroundColor('#654321', false);
    useEditorStore.getState().setForegroundColor('#f25', true, 'preference');
    expect(useEditorStore.getState().backgroundColor).toBe('#123456');
    useEditorStore.getState().swapColors();
    useEditorStore.getState().resetColors();

    expect((await freshEditorStore()).useEditorStore.getState()).toMatchObject({
      foregroundColor: '#ff2255', backgroundColor: '#155eef',
    });
  });

  it('resets the device palette from Preferences even when a mask is the edit target', async () => {
    const { useEditorStore } = await freshEditorStore();
    const document = createBlankDocument(32, 32, 'Mask');
    document.layers[0]!.hasMask = true;
    useEditorStore.setState({ document, activeEditTarget: { kind: 'mask', layerId: document.activeLayerId! }, maskForegroundWhite: true });
    const { history } = useEditorStore.getState();

    useEditorStore.getState().setForegroundColor('#ff2b55', true, 'preference');
    useEditorStore.getState().setBackgroundColor('#155eef', true, 'preference');
    expect(useEditorStore.getState()).toMatchObject({ foregroundColor: '#ff2b55', backgroundColor: '#155eef', maskForegroundWhite: true });

    useEditorStore.getState().resetColors('preference');
    const reset = useEditorStore.getState();
    expect(reset).toMatchObject({ foregroundColor: '#f2f2f4', backgroundColor: '#17171a', maskForegroundWhite: true });
    expect(reset.document).toBe(document);
    expect(reset.history).toBe(history);
    expect((await freshEditorStore()).useEditorStore.getState()).toMatchObject({ foregroundColor: '#f2f2f4', backgroundColor: '#17171a' });
  });

  it('validates each stored color independently and ignores invalid changes', async () => {
    localStorage.setItem(COLOR_PREFERENCES_KEY, JSON.stringify({ foregroundColor: 123, backgroundColor: '#1AF' }));
    const { useEditorStore } = await freshEditorStore();
    const initial = { foregroundColor: '#f2f2f4', backgroundColor: '#11aaff' };
    expect(useEditorStore.getState()).toMatchObject(initial);
    useEditorStore.getState().setBackgroundColor('invalid', true, 'preference');
    expect(useEditorStore.getState()).toMatchObject(initial);
    expect((await freshEditorStore()).useEditorStore.getState()).toMatchObject(initial);
  });

  it('recovers from malformed storage and allows changes when storage is unavailable', async () => {
    localStorage.setItem(COLOR_PREFERENCES_KEY, '{malformed');
    const { useEditorStore } = await freshEditorStore();
    expect(useEditorStore.getState()).toMatchObject({ foregroundColor: '#f2f2f4', backgroundColor: '#17171a' });
    useEditorStore.getState().setForegroundColor('#ff2b55', true, 'preference');
    expect((await freshEditorStore()).useEditorStore.getState().foregroundColor).toBe('#ff2b55');

    const read = vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => { throw new Error('read unavailable'); });
    const blockedStorage = (await freshEditorStore()).useEditorStore;
    expect(blockedStorage.getState()).toMatchObject({ foregroundColor: '#f2f2f4', backgroundColor: '#17171a' });
    expect(read).toHaveBeenCalledWith(COLOR_PREFERENCES_KEY);
    read.mockRestore();

    const write = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('write unavailable'); });
    blockedStorage.getState().setBackgroundColor('#155eef', true, 'preference');
    expect(blockedStorage.getState().backgroundColor).toBe('#155eef');
    expect(write).toHaveBeenCalledWith(COLOR_PREFERENCES_KEY, JSON.stringify({ foregroundColor: '#ff2b55', backgroundColor: '#155eef' }));
    expect((await freshEditorStore()).useEditorStore.getState().backgroundColor).toBe('#17171a');
  });
});
