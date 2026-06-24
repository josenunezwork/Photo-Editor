import { beforeEach, describe, expect, it } from 'vitest';

import { useEditorStore } from './editorStore';

beforeEach(() => {
  useEditorStore.setState({ customLayerStylePresets: [], customPresets: [], lastPickedColor: null, recentColors: [], savedColors: [] });
});

function activeLayerOffset(): { x: number; y: number } {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);

  if (!layer) {
    throw new Error('Expected an active layer');
  }

  return layer.offset;
}

function activeLayer() {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);

  if (!layer) {
    throw new Error('Expected an active layer');
  }

  return layer;
}

function layerByName(name: string) {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.name === name);

  if (!layer) {
    throw new Error('Expected layer named ' + name);
  }

  return layer;
}

function layerNames(): string[] {
  const document = useEditorStore.getState().document;

  if (!document) {
    throw new Error('Expected a document');
  }

  return document.layers.map((layer) => layer.name);
}

describe('editorStore.resizeCanvas', () => {
  it('keeps legacy top-left anchoring when no anchor is provided', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().resizeCanvas(120, 70);

    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
  });

  it('shifts raster layers by half the canvas delta for center anchoring', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().resizeCanvas(120, 70, 'center');

    expect(activeLayerOffset()).toEqual({ x: 10, y: 10 });
  });
});

describe('editorStore.saveCurrentLayerAsPreset', () => {
  it('uses the requested custom preset name', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');

    useEditorStore.getState().saveCurrentLayerAsPreset('Moody Punch');

    const presets = useEditorStore.getState().customPresets;
    expect(presets[presets.length - 1]?.label).toBe('Moody Punch');
  });

  it('preserves node enabled state and opacity when saving and applying a custom look', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('levels');
    const source = activeLayer().effects[0];

    if (!source) {
      throw new Error('Expected a source effect');
    }

    useEditorStore.getState().setEffectOpacity(layerId, source.id, 0.42);
    useEditorStore.getState().toggleEffect(layerId, source.id);
    const tuned = activeLayer().effects[0];

    if (!tuned) {
      throw new Error('Expected a tuned source effect');
    }

    useEditorStore.getState().saveCurrentLayerAsPreset('Faded Levels');
    const preset = useEditorStore.getState().customPresets[0];

    expect(preset?.nodes[0]?.enabled).toBe(false);
    expect(preset?.nodes[0]?.opacity).toBe(0.42);
    expect(preset?.nodes[0]?.params).toEqual(tuned.params);
    expect(preset?.nodes[0]?.params).not.toBe(tuned.params);

    if (!preset) {
      throw new Error('Expected a custom preset');
    }

    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().applyPreset(preset.id);

    const applied = activeLayer().effects[0];
    expect(applied?.id).not.toBe(source.id);
    expect(applied?.type).toBe('levels');
    expect(applied?.enabled).toBe(false);
    expect(applied?.opacity).toBe(0.42);

    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Apply Faded Levels');

    useEditorStore.getState().undo();

    expect(activeLayer().effects).toEqual([]);
  });

  it('suffixes duplicate custom preset names', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');

    useEditorStore.getState().saveCurrentLayerAsPreset('Moody Punch');
    useEditorStore.getState().saveCurrentLayerAsPreset('Moody Punch');

    expect(useEditorStore.getState().customPresets.map((preset) => preset.label)).toEqual(['Moody Punch', 'Moody Punch 2']);
  });

  it('deletes custom presets by id', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().saveCurrentLayerAsPreset('Moody Punch');
    const presetId = useEditorStore.getState().customPresets[0]?.id;

    if (!presetId) {
      throw new Error('Expected a custom preset id');
    }

    useEditorStore.getState().deleteCustomPreset(presetId);

    expect(useEditorStore.getState().customPresets).toEqual([]);
  });
});

describe('editorStore.duplicateEffect', () => {
  it('inserts a deep-cloned effect copy after the source and selects it', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('levels');
    const source = activeLayer().effects[0];

    if (!source) {
      throw new Error('Expected a source effect');
    }

    useEditorStore.getState().duplicateEffect(layerId, source.id);

    const effects = activeLayer().effects;
    expect(effects).toHaveLength(2);
    expect(effects[0]).toBe(source);
    expect(effects[1]?.id).not.toBe(source.id);
    expect(effects[1]?.type).toBe(source.type);
    expect(effects[1]?.enabled).toBe(source.enabled);
    expect(effects[1]?.opacity).toBe(source.opacity);
    expect(effects[1]?.params).toEqual(source.params);
    expect(effects[1]?.params).not.toBe(source.params);
    expect(effects[1]?.params.levels).not.toBe(source.params.levels);
    expect(useEditorStore.getState().selectedEffectId).toBe(effects[1]?.id);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Duplicate Levels');
  });

  it('undoes a duplicated effect back to the source selection', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const source = activeLayer().effects[0];

    if (!source) {
      throw new Error('Expected a source effect');
    }

    useEditorStore.getState().duplicateEffect(layerId, source.id);
    useEditorStore.getState().undo();

    expect(activeLayer().effects.map((effect) => effect.id)).toEqual([source.id]);
    expect(useEditorStore.getState().selectedEffectId).toBe(source.id);
  });
});

describe('editorStore.setEffectStackEnabled', () => {
  it('bypasses every effect in the stack as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('levels');

    useEditorStore.getState().setEffectStackEnabled(layerId, false);

    expect(activeLayer().effects.map((effect) => effect.enabled)).toEqual([false, false]);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Bypass effect stack');

    useEditorStore.getState().undo();

    expect(activeLayer().effects.map((effect) => effect.enabled)).toEqual([true, true]);
  });

  it('enables a mixed stack without adding history for an already enabled stack', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('levels');
    const firstEffect = activeLayer().effects[0];

    if (!firstEffect) {
      throw new Error('Expected a first effect');
    }

    useEditorStore.getState().toggleEffect(layerId, firstEffect.id);
    useEditorStore.getState().setEffectStackEnabled(layerId, true);

    expect(activeLayer().effects.map((effect) => effect.enabled)).toEqual([true, true]);
    const enabledUndoStack = useEditorStore.getState().history.undoStack;
    expect(enabledUndoStack[enabledUndoStack.length - 1]?.label).toBe('Enable effect stack');

    const historyLength = enabledUndoStack.length;
    useEditorStore.getState().setEffectStackEnabled(layerId, true);

    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });
});

describe('editorStore.duplicateLayerStyle', () => {
  it('inserts a deep-cloned layer style copy after the source', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('drop-shadow');
    const sourceId = activeLayer().styles[0]?.id;

    if (!sourceId) {
      throw new Error('Expected a source style');
    }

    useEditorStore.getState().setLayerStyleParam(sourceId, 'size', 18);
    useEditorStore.getState().toggleLayerStyle(sourceId);
    const source = activeLayer().styles[0];

    if (!source) {
      throw new Error('Expected a tuned source style');
    }

    useEditorStore.getState().duplicateLayerStyle(source.id);

    const styles = activeLayer().styles;
    expect(styles).toHaveLength(2);
    expect(styles[0]).toBe(source);
    expect(styles[1]?.id).not.toBe(source.id);
    expect(styles[1]?.type).toBe(source.type);
    expect(styles[1]?.enabled).toBe(false);
    expect(styles[1]?.params).toEqual(source.params);
    expect(styles[1]?.params).not.toBe(source.params);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Duplicate Drop Shadow');
  });

  it('undoes a duplicated layer style', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('stroke');
    const source = activeLayer().styles[0];

    if (!source) {
      throw new Error('Expected a source style');
    }

    useEditorStore.getState().duplicateLayerStyle(source.id);
    useEditorStore.getState().undo();

    expect(activeLayer().styles.map((style) => style.id)).toEqual([source.id]);
  });
});

describe('editorStore.setLayerStylesEnabled', () => {
  it('bypasses every layer style as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    useEditorStore.getState().addLayerStyle('stroke');

    useEditorStore.getState().setLayerStylesEnabled(layerId, false);

    expect(activeLayer().styles.map((style) => style.enabled)).toEqual([false, false]);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Bypass layer effects');

    useEditorStore.getState().undo();

    expect(activeLayer().styles.map((style) => style.enabled)).toEqual([true, true]);
  });

  it('enables a mixed layer style stack without adding history for an already enabled stack', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    useEditorStore.getState().addLayerStyle('stroke');
    const firstStyle = activeLayer().styles[0];

    if (!firstStyle) {
      throw new Error('Expected a first style');
    }

    useEditorStore.getState().toggleLayerStyle(firstStyle.id);
    useEditorStore.getState().setLayerStylesEnabled(layerId, true);

    expect(activeLayer().styles.map((style) => style.enabled)).toEqual([true, true]);
    const enabledUndoStack = useEditorStore.getState().history.undoStack;
    expect(enabledUndoStack[enabledUndoStack.length - 1]?.label).toBe('Enable layer effects');

    const historyLength = enabledUndoStack.length;
    useEditorStore.getState().setLayerStylesEnabled(layerId, true);

    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });
});

describe('editorStore.reorderLayerStyle', () => {
  it('reorders layer styles as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    useEditorStore.getState().addLayerStyle('stroke');
    useEditorStore.getState().addLayerStyle('outer-glow');
    const [shadow, stroke, glow] = activeLayer().styles;

    if (!shadow || !stroke || !glow) {
      throw new Error('Expected three styles');
    }

    useEditorStore.getState().reorderLayerStyle(layerId, shadow.id, glow.id);

    expect(activeLayer().styles.map((style) => style.id)).toEqual([stroke.id, glow.id, shadow.id]);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Reorder layer effect');

    useEditorStore.getState().undo();

    expect(activeLayer().styles.map((style) => style.id)).toEqual([shadow.id, stroke.id, glow.id]);
  });

  it('does not add history when dropping a layer style on itself', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    const style = activeLayer().styles[0];

    if (!style) {
      throw new Error('Expected a style');
    }

    const historyLength = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().reorderLayerStyle(layerId, style.id, style.id);

    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });
});

describe('editorStore.customLayerStylePresets', () => {
  it('saves the active layer style stack as a custom preset', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('drop-shadow');
    const sourceId = activeLayer().styles[0]?.id;

    if (!sourceId) {
      throw new Error('Expected a source style');
    }

    useEditorStore.getState().setLayerStyleParam(sourceId, 'size', 18);
    useEditorStore.getState().toggleLayerStyle(sourceId);
    const source = activeLayer().styles[0];

    if (!source) {
      throw new Error('Expected a tuned source style');
    }

    useEditorStore.getState().saveCurrentLayerStylesAsPreset('Poster Badge');

    const preset = useEditorStore.getState().customLayerStylePresets[0];
    expect(preset?.label).toBe('Poster Badge');
    expect(preset?.styles).toHaveLength(1);
    expect(preset?.styles[0]?.type).toBe('drop-shadow');
    expect(preset?.styles[0]?.enabled).toBe(false);
    expect(preset?.styles[0]?.params).toEqual(source.params);
    expect(preset?.styles[0]?.params).not.toBe(source.params);
  });

  it('suffixes duplicate custom layer style preset names and deletes by id', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('stroke');

    useEditorStore.getState().saveCurrentLayerStylesAsPreset('Badge');
    useEditorStore.getState().saveCurrentLayerStylesAsPreset('Badge');

    expect(useEditorStore.getState().customLayerStylePresets.map((preset) => preset.label)).toEqual(['Badge', 'Badge 2']);
    const presetId = useEditorStore.getState().customLayerStylePresets[0]?.id;

    if (!presetId) {
      throw new Error('Expected a custom layer style preset id');
    }

    useEditorStore.getState().deleteCustomLayerStylePreset(presetId);

    expect(useEditorStore.getState().customLayerStylePresets.map((preset) => preset.label)).toEqual(['Badge 2']);
  });

  it('applies custom layer style presets as fresh undoable styles', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('outer-glow');
    const source = activeLayer().styles[0];

    if (!source) {
      throw new Error('Expected a source style');
    }

    useEditorStore.getState().toggleLayerStyle(source.id);
    useEditorStore.getState().saveCurrentLayerStylesAsPreset('Glow Draft');
    const preset = useEditorStore.getState().customLayerStylePresets[0];

    if (!preset) {
      throw new Error('Expected a custom layer style preset');
    }

    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().applyLayerStylePreset(preset.id);

    const applied = activeLayer().styles[0];
    expect(applied?.id).not.toBe(source.id);
    expect(applied?.type).toBe('outer-glow');
    expect(applied?.enabled).toBe(false);
    expect(applied?.params).toEqual(source.params);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Apply Glow Draft');

    useEditorStore.getState().undo();

    expect(activeLayer().styles).toEqual([]);
  });
});

describe('editorStore colors', () => {
  it('swaps foreground and background colors', () => {
    useEditorStore.getState().setForegroundColor('#112233');
    useEditorStore.getState().setBackgroundColor('#445566');

    useEditorStore.getState().swapColors();

    expect(useEditorStore.getState().foregroundColor).toBe('#445566');
    expect(useEditorStore.getState().backgroundColor).toBe('#112233');
    useEditorStore.getState().resetColors();
  });

  it('resets foreground and background colors to the editor defaults', () => {
    useEditorStore.getState().setForegroundColor('#112233');
    useEditorStore.getState().setBackgroundColor('#445566');

    useEditorStore.getState().resetColors();

    expect(useEditorStore.getState().foregroundColor).toBe('#f2f2f4');
    expect(useEditorStore.getState().backgroundColor).toBe('#17171a');
  });

  it('tracks normalized recent foreground and background colors', () => {
    useEditorStore.getState().setForegroundColor('#ABC');
    useEditorStore.getState().setBackgroundColor('123456');
    useEditorStore.getState().setForegroundColor('#aabbcc');

    expect(useEditorStore.getState().recentColors).toEqual(['#aabbcc', '#123456']);
    expect(useEditorStore.getState().foregroundColor).toBe('#aabbcc');
    expect(useEditorStore.getState().backgroundColor).toBe('#123456');
  });

  it('caps recent colors at the newest twelve entries', () => {
    for (let index = 0; index < 14; index += 1) {
      useEditorStore.getState().setForegroundColor('#0000' + index.toString(16).padStart(2, '0'));
    }

    expect(useEditorStore.getState().recentColors).toHaveLength(12);
    expect(useEditorStore.getState().recentColors[0]).toBe('#00000d');
    expect(useEditorStore.getState().recentColors[11]).toBe('#000002');
  });

  it('clears recent colors without changing active colors', () => {
    useEditorStore.getState().setForegroundColor('#ABC');
    useEditorStore.getState().setBackgroundColor('#123456');

    useEditorStore.getState().clearRecentColors();

    expect(useEditorStore.getState().recentColors).toEqual([]);
    expect(useEditorStore.getState().foregroundColor).toBe('#aabbcc');
    expect(useEditorStore.getState().backgroundColor).toBe('#123456');
  });

  it('ignores invalid color updates', () => {
    useEditorStore.getState().setForegroundColor('#112233');
    useEditorStore.getState().setForegroundColor('not-a-color');

    expect(useEditorStore.getState().foregroundColor).toBe('#112233');
    expect(useEditorStore.getState().recentColors).toEqual(['#112233']);
  });

  it('saves normalized active colors as a bounded reusable palette', () => {
    for (let index = 0; index < 26; index += 1) {
      useEditorStore.getState().addSavedColor('#0000' + index.toString(16).padStart(2, '0'));
    }

    useEditorStore.getState().addSavedColor('#00000a');
    useEditorStore.getState().addSavedColor('not-a-color');

    expect(useEditorStore.getState().savedColors).toHaveLength(24);
    expect(useEditorStore.getState().savedColors[0]).toBe('#00000a');
    expect(useEditorStore.getState().savedColors[23]).toBe('#000002');
  });

  it('imports multiple saved palette colors in source order', () => {
    useEditorStore.setState({ savedColors: ['#112233', '#445566'] });

    useEditorStore.getState().addSavedColors(['#ABC', '#445566', '#abc', 'not-a-color']);

    expect(useEditorStore.getState().savedColors).toEqual(['#aabbcc', '#445566', '#112233']);
  });

  it('deletes saved palette colors by normalized hex value', () => {
    useEditorStore.getState().addSavedColor('#112233');
    useEditorStore.getState().addSavedColor('#ABC');

    useEditorStore.getState().deleteSavedColor('#aabbcc');
    useEditorStore.getState().deleteSavedColor('not-a-color');

    expect(useEditorStore.getState().savedColors).toEqual(['#112233']);
  });

  it('clears every saved palette color', () => {
    useEditorStore.setState({ savedColors: ['#112233', '#aabbcc'] });

    useEditorStore.getState().clearSavedColors();

    expect(useEditorStore.getState().savedColors).toEqual([]);
  });

  it('sorts saved palette colors by hue', () => {
    useEditorStore.setState({ savedColors: ['#808080', '#0000ff', '#ffffff', '#ff0000', '#00ff00'] });

    useEditorStore.getState().sortSavedColorsByHue();

    expect(useEditorStore.getState().savedColors).toEqual(['#ff0000', '#00ff00', '#0000ff', '#ffffff', '#808080']);
  });

  it('records normalized last color picker metadata', () => {
    useEditorStore.getState().recordPickedColor({
      hex: '#ABC',
      target: 'background',
      source: 'layer',
      sampleSize: 3,
      x: 12,
      y: 34,
    });

    expect(useEditorStore.getState().lastPickedColor).toEqual({
      hex: '#aabbcc',
      target: 'background',
      source: 'layer',
      sampleSize: 3,
      x: 12,
      y: 34,
    });

    useEditorStore.getState().recordPickedColor({
      hex: 'not-a-color',
      target: 'foreground',
      source: 'merged',
      sampleSize: 1,
      x: 1,
      y: 2,
    });

    expect(useEditorStore.getState().lastPickedColor).toEqual({
      hex: '#aabbcc',
      target: 'background',
      source: 'layer',
      sampleSize: 3,
      x: 12,
      y: 34,
    });
  });
});

describe('editorStore tool options', () => {
  it('updates wand and bucket edge antialiasing independently', () => {
    useEditorStore.getState().updateToolOptions({ wandAntialias: false, bucketAntialias: true });

    expect(useEditorStore.getState().toolOptions.wandAntialias).toBe(false);
    expect(useEditorStore.getState().toolOptions.bucketAntialias).toBe(true);

    useEditorStore.getState().updateToolOptions({ bucketAntialias: false });

    expect(useEditorStore.getState().toolOptions.wandAntialias).toBe(false);
    expect(useEditorStore.getState().toolOptions.bucketAntialias).toBe(false);
  });

  it('keeps wand and bucket diagonal connectivity off by default and independently editable', () => {
    expect(useEditorStore.getState().toolOptions.wandDiagonal).toBe(false);
    expect(useEditorStore.getState().toolOptions.bucketDiagonal).toBe(false);

    useEditorStore.getState().updateToolOptions({ wandDiagonal: true });

    expect(useEditorStore.getState().toolOptions.wandDiagonal).toBe(true);
    expect(useEditorStore.getState().toolOptions.bucketDiagonal).toBe(false);

    useEditorStore.getState().updateToolOptions({ bucketDiagonal: true, wandDiagonal: false });

    expect(useEditorStore.getState().toolOptions.wandDiagonal).toBe(false);
    expect(useEditorStore.getState().toolOptions.bucketDiagonal).toBe(true);
  });

  it('keeps fill opacity separate from brush opacity', () => {
    expect(useEditorStore.getState().toolOptions.fillOpacity).toBe(100);

    useEditorStore.getState().updateToolOptions({ brushOpacity: 42, fillOpacity: 65 });

    expect(useEditorStore.getState().toolOptions.brushOpacity).toBe(42);
    expect(useEditorStore.getState().toolOptions.fillOpacity).toBe(65);
  });

  it('keeps clone source alignment fixed by default and editable', () => {
    expect(useEditorStore.getState().toolOptions.cloneAligned).toBe(false);

    useEditorStore.getState().updateToolOptions({ cloneAligned: true });

    expect(useEditorStore.getState().toolOptions.cloneAligned).toBe(true);
  });

  it('keeps clone sampling on the active layer by default and editable', () => {
    expect(useEditorStore.getState().toolOptions.cloneSampleMerged).toBe(false);

    useEditorStore.getState().updateToolOptions({ cloneSampleMerged: true });

    expect(useEditorStore.getState().toolOptions.cloneSampleMerged).toBe(true);
  });

  it('keeps color picker source merged by default and independently editable', () => {
    expect(useEditorStore.getState().toolOptions.pickerSampleMerged).toBe(true);
    expect(useEditorStore.getState().toolOptions.pickerSampleSize).toBe(1);
    expect(useEditorStore.getState().toolOptions.pickerTarget).toBe('foreground');

    useEditorStore.getState().updateToolOptions({ pickerSampleMerged: false, pickerSampleSize: 5, pickerTarget: 'background' });

    expect(useEditorStore.getState().toolOptions.pickerSampleMerged).toBe(false);
    expect(useEditorStore.getState().toolOptions.pickerSampleSize).toBe(5);
    expect(useEditorStore.getState().toolOptions.pickerTarget).toBe('background');
  });
});

describe('editorStore.resetWorkspace', () => {
  it('restores the default visible workspace chrome', () => {
    useEditorStore.getState().resetWorkspace();
    useEditorStore.getState().togglePanel('layers');
    useEditorStore.getState().togglePanel('properties');
    useEditorStore.getState().togglePanel('history');
    useEditorStore.getState().togglePanel('color');
    useEditorStore.getState().toggleRulers();
    useEditorStore.getState().togglePixelGrid();
    useEditorStore.getState().togglePanels();

    useEditorStore.getState().resetWorkspace();

    expect(useEditorStore.getState().collapsedPanels).toEqual({
      layers: false,
      properties: false,
      history: false,
      color: false,
      scopes: true,
      navigator: true,
    });
    expect(useEditorStore.getState().showRulers).toBe(true);
    expect(useEditorStore.getState().showPixelGrid).toBe(false);
    expect(useEditorStore.getState().showPanels).toBe(true);
  });
});

describe('editorStore.togglePerfHud', () => {
  it('defaults to hidden and flips on toggle', () => {
    useEditorStore.setState({ showPerfHud: false });
    expect(useEditorStore.getState().showPerfHud).toBe(false);
    useEditorStore.getState().togglePerfHud();
    expect(useEditorStore.getState().showPerfHud).toBe(true);
    useEditorStore.getState().togglePerfHud();
    expect(useEditorStore.getState().showPerfHud).toBe(false);
  });
});

describe('editorStore.addGroup', () => {
  it('uses the requested group name', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addGroup({ name: 'Retouch Group' });

    const document = useEditorStore.getState().document;
    const group = document?.layers.find((layer) => layer.type === 'group');
    expect(group?.name).toBe('Retouch Group');
  });
});

describe('editorStore layer properties', () => {
  it('renames the active layer through setLayerName', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerName(layerId, 'Retouch Base');

    expect(activeLayer().name).toBe('Retouch Base');
  });

  it('ignores blank and unchanged layer names without adding history commands', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;
    const historyLength = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().setLayerName(layerId, '   ');
    useEditorStore.getState().setLayerName(layerId, activeLayer().name);

    expect(activeLayer().name).toBe('Background');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });

  it('updates active layer visibility and lock state', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerVisibility(layerId, false);
    useEditorStore.getState().setLayerLocked(layerId, true);

    expect(activeLayer().visible).toBe(false);
    expect(activeLayer().locked).toBe(true);
  });

  it('sets a layer color label through undoable state', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerColorLabel(layerId, 'orange');

    expect(activeLayer().colorLabel).toBe('orange');
    useEditorStore.getState().undo();
    expect(activeLayer().colorLabel).toBe('none');
  });

  it('sets the active raster layer offset through undoable state', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerOffset(layerId, { x: 12.4, y: -6.6 });

    expect(activeLayerOffset()).toEqual({ x: 12, y: -7 });
    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
  });

  it('does not move locked raster layers through setLayerOffset', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;
    useEditorStore.getState().setLayerLocked(layerId, true);

    useEditorStore.getState().setLayerOffset(layerId, { x: 24, y: 18 });

    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
  });

  it('sets the active raster layer rotation through undoable state', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerRotation(layerId, Math.PI / 6);

    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 6);
    useEditorStore.getState().undo();
    expect(activeLayer().rotation).toBe(0);
  });

  it('does not rotate locked raster layers through setLayerRotation', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;
    useEditorStore.getState().setLayerLocked(layerId, true);

    useEditorStore.getState().setLayerRotation(layerId, Math.PI / 4);

    expect(activeLayer().rotation).toBe(0);
  });

  it('requires an active selection before adding a selection mask', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const historyLength = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().addLayerMask('selection');

    expect(activeLayer().hasMask).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);

    useEditorStore.getState().selectAll();
    useEditorStore.getState().addLayerMask('selection');

    expect(activeLayer().hasMask).toBe(true);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: activeLayer().id });
  });

  it('selects a newly added mask target and restores the prior target on undo', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'layer', layerId });

    useEditorStore.getState().addLayerMask('white');

    expect(activeLayer().hasMask).toBe(true);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId });

    useEditorStore.getState().undo();

    expect(activeLayer().hasMask).toBe(false);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'layer', layerId });

    useEditorStore.getState().redo();

    expect(activeLayer().hasMask).toBe(true);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId });
  });

  it('does not replace an existing layer mask with a new mask command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addLayerMask('white');
    const historyLength = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().addLayerMask('black');

    expect(activeLayer().hasMask).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });

  it('returns to the layer pixel target when the active mask is deleted', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().addLayerMask('white');
    useEditorStore.getState().setActiveEditTarget({ kind: 'mask', layerId });
    useEditorStore.getState().deleteLayerMask(layerId);

    expect(activeLayer().hasMask).toBe(false);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'layer', layerId });
  });

  it('toggles layer masks only when a mask exists', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;
    const historyLength = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().toggleLayerMaskEnabled(layerId);

    expect(activeLayer().maskEnabled).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);

    useEditorStore.getState().addLayerMask('white');
    useEditorStore.getState().toggleLayerMaskEnabled(layerId);

    expect(activeLayer().maskEnabled).toBe(false);
    useEditorStore.getState().undo();
    expect(activeLayer().maskEnabled).toBe(true);
  });

  it('shows only the requested layer and keeps ancestors visible', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addGroup({ name: 'Retouch' });
    useEditorStore.getState().addLayer({ name: 'Dodge' });
    useEditorStore.getState().addLayer({ name: 'Burn' });

    useEditorStore.getState().isolateLayerVisibility(layerByName('Dodge').id);

    expect(layerByName('Background').visible).toBe(false);
    expect(layerByName('Retouch').visible).toBe(true);
    expect(layerByName('Dodge').visible).toBe(true);
    expect(layerByName('Burn').visible).toBe(false);
  });

  it('shows all layers after a visibility isolation', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addLayer({ name: 'Retouch' });
    useEditorStore.getState().addLayer({ name: 'Texture' });

    useEditorStore.getState().isolateLayerVisibility(layerByName('Retouch').id);
    useEditorStore.getState().showAllLayers();

    expect(layerByName('Background').visible).toBe(true);
    expect(layerByName('Retouch').visible).toBe(true);
    expect(layerByName('Texture').visible).toBe(true);
  });
});

describe('editorStore.duplicateActiveLayer', () => {
  it('uses the requested duplicate root layer name', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().duplicateActiveLayer({ name: 'Retouch Copy' });

    expect(activeLayer().name).toBe('Retouch Copy');
  });

  it('assigns readable sequential names to repeated duplicates', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().duplicateActiveLayer();
    useEditorStore.getState().duplicateActiveLayer();

    expect(layerNames()).toEqual(['Background', 'Background copy', 'Background copy 2']);
    expect(activeLayer().name).toBe('Background copy 2');
  });

  it('continues the copy series when duplicating the original again', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const originalLayerId = activeLayer().id;

    useEditorStore.getState().duplicateActiveLayer();
    useEditorStore.getState().setActiveLayer(originalLayerId);
    useEditorStore.getState().duplicateActiveLayer();

    expect(layerNames()).toEqual(['Background', 'Background copy 2', 'Background copy']);
    expect(activeLayer().name).toBe('Background copy 2');
  });
});

describe('editorStore.moveActiveLayerToBoundary', () => {
  it('moves the active layer to the top of its sibling stack', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addLayer({ name: 'Middle' });
    useEditorStore.getState().addLayer({ name: 'Top' });
    useEditorStore.getState().setActiveLayer(layerByName('Middle').id);

    useEditorStore.getState().moveActiveLayerToBoundary(1);

    expect(layerNames()).toEqual(['Background', 'Top', 'Middle']);
    expect(activeLayer().name).toBe('Middle');
  });

  it('moves the active layer to the bottom of its sibling stack', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addLayer({ name: 'Middle' });
    useEditorStore.getState().addLayer({ name: 'Top' });
    useEditorStore.getState().setActiveLayer(layerByName('Middle').id);

    useEditorStore.getState().moveActiveLayerToBoundary(-1);

    expect(layerNames()).toEqual(['Middle', 'Background', 'Top']);
    expect(activeLayer().name).toBe('Middle');
  });

  it('keeps nested layers inside their parent group', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addGroup({ name: 'Retouch' });
    useEditorStore.getState().addLayer({ name: 'Dodge' });
    useEditorStore.getState().addLayer({ name: 'Burn' });
    useEditorStore.getState().setActiveLayer(layerByName('Dodge').id);

    useEditorStore.getState().moveActiveLayerToBoundary(1);

    expect(layerNames()).toEqual(['Background', 'Retouch', 'Burn', 'Dodge']);
    expect(layerByName('Dodge').parentId).toBe(layerByName('Retouch').id);
  });
});

describe('editorStore.addTextLayer', () => {
  it('uses requested text layer name and content', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ color: '#3B82F6', content: 'Hello studio', fontFamily: 'Georgia, serif', fontSize: 72, lineHeight: 1.6, name: 'Headline' });

    const layer = activeLayer();
    expect(layer.name).toBe('Headline');
    expect(layer.text?.content).toBe('Hello studio');
    expect(layer.text?.color).toBe('#3b82f6');
    expect(layer.text?.fontFamily).toBe('Georgia, serif');
    expect(layer.text?.fontSize).toBe(72);
    expect(layer.text?.lineHeight).toBe(1.6);
  });

  it('clamps text layer font size options', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ content: 'Tiny', fontSize: -20, lineHeight: 0.1 });
    expect(activeLayer().text?.fontSize).toBe(6);
    expect(activeLayer().text?.lineHeight).toBe(0.5);

    useEditorStore.getState().addTextLayer({ content: 'Huge', fontSize: 999, lineHeight: 9 });
    expect(activeLayer().text?.fontSize).toBe(400);
    expect(activeLayer().text?.lineHeight).toBe(3);
  });

  it('uses requested text style options', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ align: 'center', bold: false, content: 'Styled', italic: true });

    expect(activeLayer().text?.align).toBe('center');
    expect(activeLayer().text?.bold).toBe(false);
    expect(activeLayer().text?.italic).toBe(true);
  });

  it('falls back to honest default text when requested content is blank', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ content: '   ' });

    expect(activeLayer().text?.content).toBe('New text');
  });

  it('keeps point-based text placement compatibility', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ x: 12.4, y: 18.6 });

    expect(activeLayer().text?.x).toBe(12);
    expect(activeLayer().text?.y).toBe(19);
  });
});

describe('editorStore.setTextContent', () => {
  it('clamps editable text geometry and line spacing', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ content: 'Editable', fontSize: 48 });

    const layerId = activeLayer().id;
    useEditorStore.getState().setTextContent(layerId, { fontSize: 999, lineHeight: 9, x: -42, y: 99 });

    expect(activeLayer().text?.fontSize).toBe(400);
    expect(activeLayer().text?.lineHeight).toBe(3);
    expect(activeLayer().text?.x).toBe(0);
    expect(activeLayer().text?.y).toBe(49);

    useEditorStore.getState().setTextContent(layerId, { fontSize: -20, lineHeight: 0.1, x: 12.6, y: 18.2 });

    expect(activeLayer().text?.fontSize).toBe(6);
    expect(activeLayer().text?.lineHeight).toBe(0.5);
    expect(activeLayer().text?.x).toBe(13);
    expect(activeLayer().text?.y).toBe(18);
  });

  it('normalizes editable text color and keeps a non-empty font family', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ color: '#ffffff', content: 'Editable' });

    const layerId = activeLayer().id;
    const fontFamily = activeLayer().text?.fontFamily;

    useEditorStore.getState().setTextContent(layerId, { color: '#ABC', fontFamily: '   ' });

    expect(activeLayer().text?.color).toBe('#aabbcc');
    expect(activeLayer().text?.fontFamily).toBe(fontFamily);

    useEditorStore.getState().setTextContent(layerId, { color: 'not-a-color' });

    expect(activeLayer().text?.color).toBe('#aabbcc');
  });
});
