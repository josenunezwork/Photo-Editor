import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createLayerStyle, createRasterLayer, createTextContent, type Layer, type LayerStyleType } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { historyIconForCommand } from '@/state/history';

import { createLayerStyleSlice, layerStyleParamLabel, type LayerStyleCommitOptions } from './layerStyleSlice';

function documentWithActiveLayer(kind: 'group' | 'raster'): Document {
  const layer = kind === 'group'
    ? createGroupLayer({ id: 'active', name: 'Group', width: 40, height: 30 })
    : createRasterLayer({ id: 'active', name: 'Raster', width: 40, height: 30 });

  return createDocument({ name: 'Styles', width: 40, height: 30, layers: [layer], activeLayerId: 'active' });
}

const ports = (document: () => Document) => ({
  get: () => ({ document: document(), layerStyleClipboard: null }),
  set: () => {},
  refuse: () => {},
});

describe('layerStyleSlice', () => {
  it('refuses to add a style to a group layer with a plain reason, and commits nothing', () => {
    // A group carries no styles of its own (the compositor draws styles on pixel and text layers only),
    // so the refusal is said out loud rather than offered to history as an invisible change.
    let document = documentWithActiveLayer('group');
    const commits: string[] = [];
    const refusals: string[] = [];
    const commitDocumentChange = (label: string, buildNext: (current: Document) => Document) => {
      commits.push(label);
      document = buildNext(document);
    };
    const slice = createLayerStyleSlice({ ...ports(() => document), refuse: (message) => { refusals.push(message); }, commitDocumentChange });
    const before = document;

    slice.addLayerStyle('drop-shadow');

    expect(commits).toEqual([]);
    expect(refusals).toEqual(["Groups can't show layer styles. Select a pixel or text layer."]);
    expect(document).toBe(before);
  });

  it('forwards a slider gesture through the four unused command positions into the coalescing tail', () => {
    // setLayerStyleParam is the only moved action that needs more than (label, buildNext): it
    // passes resourceDo/resourceUndo/backupIds/memoryBytes as `undefined` to reach the options
    // parameter. The port must carry all seven positions or the drag stops coalescing.
    const document = documentWithActiveLayer('raster');
    const commitDocumentChange = vi.fn();
    const slice = createLayerStyleSlice({ ...ports(() => document), commitDocumentChange });
    const undoDocument = document;

    slice.setLayerStyleParam('style-1', 'distance', 12, { coalesceKey: 'style:distance', undoDocument });
    slice.setLayerStyleParam('style-1', 'distance', 14);

    expect(commitDocumentChange).toHaveBeenNthCalledWith(
      1, 'Change layer style', expect.any(Function), undefined, undefined, undefined, undefined,
      { coalesceKey: 'style:distance', undoDocument } satisfies LayerStyleCommitOptions,
    );
    expect(commitDocumentChange).toHaveBeenNthCalledWith(
      2, 'Change layer style', expect.any(Function), undefined, undefined, undefined, undefined, undefined,
    );
  });

  it('names the style being reset in the history label, and falls back when the style is gone', () => {
    // The only reader of the `get` port: the label is derived from the live document before the
    // command is built, so a reset of a vanished style still gets a truthful generic label.
    const document = documentWithActiveLayer('raster');
    const commitDocumentChange = vi.fn();
    const slice = createLayerStyleSlice({ ...ports(() => document), commitDocumentChange });

    slice.resetLayerStyleParams('active', 'not-a-style');

    expect(commitDocumentChange).toHaveBeenCalledWith('Reset layer style', expect.any(Function));
  });

  it('names the style and the act in every History row it commits, and keeps each row\'s old icon', () => {
    const style = { ...createLayerStyle('drop-shadow'), id: 'shadow' };
    const base = documentWithActiveLayer('raster');
    let document: Document = { ...base, layers: base.layers.map((layer) => ({ ...layer, styles: [style] })) };
    const labels: string[] = [];
    const commitDocumentChange = (label: string, buildNext: (current: Document) => Document) => {
      labels.push(label);
      document = buildNext(document);
    };
    const slice = createLayerStyleSlice({ ...ports(() => document), commitDocumentChange });

    slice.setLayerStyleParam('shadow', 'opacity', 0.4);
    slice.toggleLayerStyle('shadow');
    slice.toggleLayerStyle('shadow');
    slice.addLayerStyle('stroke');
    slice.deleteLayerStyle('shadow');

    expect(labels).toEqual(['Drop Shadow Opacity', 'Hide Drop Shadow', 'Show Drop Shadow', 'Add Stroke', 'Delete Drop Shadow']);
    const icon = (label: string) => historyIconForCommand({ label, do: () => {}, undo: () => {} });
    for (const old of ['Change layer style', 'Toggle layer style', 'Add layer style', 'Delete layer style']) {
      expect(icon(old)).toBe('adjustment');
    }
    expect(labels.map(icon)).toEqual(labels.map(() => 'adjustment'));
  });

  it('keeps the adjustment icon for every style and parameter label it can name', () => {
    const types: LayerStyleType[] = ['drop-shadow', 'inner-shadow', 'outer-glow', 'inner-glow', 'bevel-emboss', 'stroke', 'color-overlay', 'gradient-overlay'];
    const params = ['color', 'opacity', 'distance', 'angle', 'size', 'highlightColor', 'shadowColor', 'depth', 'width', 'placement', 'color1', 'color2'];
    for (const type of types) {
      const style = { ...createLayerStyle(type), id: 's' };
      const base = documentWithActiveLayer('raster');
      const document: Document = { ...base, layers: base.layers.map((layer) => ({ ...layer, styles: [style] })) };
      const labels: string[] = [];
      const slice = createLayerStyleSlice({ ...ports(() => document), commitDocumentChange: (label) => { labels.push(label); } });
      slice.addLayerStyle(type);
      slice.toggleLayerStyle('s');
      slice.deleteLayerStyle('s');
      for (const param of params) slice.setLayerStyleParam('s', param, 1);
      for (const label of labels) {
        expect(historyIconForCommand({ label, do: () => {}, undo: () => {} }), label).toBe('adjustment');
      }
    }
    expect(['highlightColor', 'shadowColor', 'color1', 'opacity'].map(layerStyleParamLabel)).toEqual(['Highlight', 'Shadow', 'Color 1', 'Opacity']);
  });
});

// ── Through the store: what a person gets from the Layers menu, the palette and Properties ──

const store = () => useEditorStore.getState();
const layerById = (id: string): Layer => {
  const found = store().document?.layers.find((candidate) => candidate.id === id);
  if (!found) throw new Error('Expected layer ' + id);
  return found;
};
const undoDepth = () => store().history.undoStack.length;
const lastLabel = () => store().history.undoStack.at(-1)?.label;
const raster = (id: string, locked = false) => createRasterLayer({ id, name: id.toUpperCase(), width: 20, height: 20, locked });
const textLayer = (id: string, locked = false): Layer => ({ ...raster(id, locked), text: createTextContent(20, 20) });
const adjustmentLayer = (id: string) => createAdjustmentLayer({ id, name: 'Levels', width: 20, height: 20, effects: [] });
const ADJUSTMENT_REFUSAL = "Adjustment layers can't show layer styles. Select a pixel or text layer.";

function install(layers: Layer[], activeLayerId: string): void {
  store().setDocument(createDocument({ name: 'Styles', width: 20, height: 20, layers, activeLayerId }));
}

describe('layer styles only go where they can be seen', () => {
  beforeEach(() => useEditorStore.setState({ documentByteAdmissionWarning: null, layerStyleClipboard: null, resourceBridge: null }));

  it('refuses Add Layer Style and style presets on an adjustment layer with a plain reason', () => {
    install([raster('pixels'), adjustmentLayer('adjustment')], 'adjustment');

    store().addLayerStyle('drop-shadow');
    store().applyLayerStylePreset('soft-shadow');

    expect(layerById('adjustment').styles).toEqual([]);
    expect(undoDepth()).toBe(0);
    expect(store().documentByteAdmissionWarning?.message).toBe(ADJUSTMENT_REFUSAL);
  });

  it('refuses a style preset on a group', () => {
    install([createGroupLayer({ id: 'group', name: 'Group', width: 20, height: 20 })], 'group');

    store().applyLayerStylePreset('soft-shadow');

    expect(layerById('group').styles).toEqual([]);
    expect(undoDepth()).toBe(0);
    expect(store().documentByteAdmissionWarning?.message).toBe("Groups can't show layer styles. Select a pixel or text layer.");
  });

  it('still applies presets to pixel layers, locked ones included (styles never touch pixels)', () => {
    install([raster('pixels', true)], 'pixels');

    store().applyLayerStylePreset('soft-shadow');

    expect(layerById('pixels').styles.map((style) => style.type)).toEqual(['drop-shadow']);
    expect(undoDepth()).toBe(1);
    expect(store().documentByteAdmissionWarning).toBeNull();
  });

  it('refuses a Type Style preset on a locked text layer with a plain reason', () => {
    install([textLayer('title', true)], 'title');
    const before = layerById('title').text;

    store().applyTextStylePreset('text-hero');

    expect(layerById('title').text).toBe(before);
    expect(undoDepth()).toBe(0);
    expect(store().documentByteAdmissionWarning?.message).toBe('Unlock the text layer to change its style.');
  });
});

describe('Copy, Paste and Clear Layer Style', () => {
  beforeEach(() => useEditorStore.setState({ documentByteAdmissionWarning: null, layerStyleClipboard: null, resourceBridge: null }));

  function installPair(extra: Layer[] = []): void {
    install([raster('a'), raster('b'), ...extra], 'a');
    store().addLayerStyle('drop-shadow');
    store().addLayerStyle('stroke');
  }

  it('pastes an unaliased copy with fresh ids as one undoable step', () => {
    installPair();
    const source = layerById('a').styles;
    store().copyLayerStyles('a');
    store().setLayerStyleParam(source[0]!.id, 'distance', 99);
    const depth = undoDepth();

    store().pasteLayerStyles(['b']);

    const pasted = layerById('b').styles;
    expect(pasted.map((style) => style.type)).toEqual(['drop-shadow', 'stroke']);
    expect(layerById('a').styles[0]!.params.distance).toBe(99);
    expect(pasted[0]!.params).toEqual(source[0]!.params);
    expect(pasted[0]!.params).not.toBe(source[0]!.params);
    expect(new Set([...pasted, ...layerById('a').styles].map((style) => style.id)).size).toBe(4);
    expect(undoDepth()).toBe(depth + 1);
    expect(lastLabel()).toBe('Paste layer style');

    store().undo();
    expect(layerById('b').styles).toEqual([]);
  });

  it('replaces each target stack, onto several selected layers (text and locked included), in one step', () => {
    installPair([textLayer('c'), raster('d', true)]);
    store().copyLayerStyles('a');
    store().setActiveLayer('b');
    store().addLayerStyle('outer-glow');
    const depth = undoDepth();

    store().pasteLayerStyles(['b', 'c', 'd']);

    for (const id of ['b', 'c', 'd']) expect(layerById(id).styles.map((style) => style.type)).toEqual(['drop-shadow', 'stroke']);
    expect(new Set(['b', 'c', 'd'].flatMap((id) => layerById(id).styles.map((style) => style.id))).size).toBe(6);
    expect(undoDepth()).toBe(depth + 1);

    store().undo();
    expect(layerById('b').styles.map((style) => style.type)).toEqual(['outer-glow']);
    expect(layerById('c').styles).toEqual([]);
    expect(layerById('d').styles).toEqual([]);
  });

  it('refuses Paste on an adjustment layer, and skips it inside a mixed selection', () => {
    installPair([adjustmentLayer('adj')]);
    store().copyLayerStyles('a');
    const depth = undoDepth();

    store().pasteLayerStyles(['adj']);
    expect(layerById('adj').styles).toEqual([]);
    expect(undoDepth()).toBe(depth);
    expect(store().documentByteAdmissionWarning?.message).toBe(ADJUSTMENT_REFUSAL);

    store().pasteLayerStyles(['b', 'adj']);
    expect(layerById('b').styles).toHaveLength(2);
    expect(layerById('adj').styles).toEqual([]);
    expect(undoDepth()).toBe(depth + 1);
  });

  it('adds no History row when there is nothing to copy, paste or clear', () => {
    installPair();
    store().copyLayerStyles('b');
    expect(store().layerStyleClipboard).toBeNull();
    const depth = undoDepth();

    store().pasteLayerStyles(['b']);
    store().clearLayerStyles(['b']);

    expect(undoDepth()).toBe(depth);
  });

  it('clears every style on the chosen layers as one undoable step', () => {
    installPair([raster('c')]);
    store().copyLayerStyles('a');
    store().pasteLayerStyles(['c']);
    const styles = layerById('a').styles;
    const depth = undoDepth();

    store().clearLayerStyles(['a', 'c']);

    expect(layerById('a').styles).toEqual([]);
    expect(layerById('c').styles).toEqual([]);
    expect(undoDepth()).toBe(depth + 1);
    expect(lastLabel()).toBe('Clear layer styles');
    store().undo();
    expect(layerById('a').styles).toEqual(styles);
    expect(layerById('c').styles).toHaveLength(2);
  });
});
