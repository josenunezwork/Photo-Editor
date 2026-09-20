// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CANVAS_VIEW_PREFERENCES_KEY = 'gimpshop:canvasViewPreferences:v1';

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
    expect(useEditorStore.getState()).toMatchObject({ showRulers: true, showPixelGrid: false });
    expect(JSON.parse(localStorage.getItem(CANVAS_VIEW_PREFERENCES_KEY) ?? 'null')).toEqual({ showRulers: true, showPixelGrid: false });
  });

  it('falls back to defaults for malformed or unavailable preference storage', async () => {
    for (const raw of ['{malformed', 'null', JSON.stringify({ showRulers: 'yes', showPixelGrid: 1 })]) {
      localStorage.clear();
      localStorage.setItem(CANVAS_VIEW_PREFERENCES_KEY, raw);
      const { useEditorStore } = await freshEditorStore();
      expect(useEditorStore.getState(), raw).toMatchObject({ showRulers: true, showPixelGrid: false });
    }

    localStorage.clear();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    const { useEditorStore } = await freshEditorStore();
    expect(useEditorStore.getState()).toMatchObject({ showRulers: true, showPixelGrid: false });
  });
});
