import { describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createLayerStyle, createRasterLayer, type LayerStyleType } from '@/model/Layer';

import { historyIconForCommand } from '@/state/history';

import { createLayerStyleSlice, layerStyleParamLabel, type LayerStyleCommitOptions } from './layerStyleSlice';

function documentWithActiveLayer(kind: 'group' | 'raster'): Document {
  const layer = kind === 'group'
    ? createGroupLayer({ id: 'active', name: 'Group', width: 40, height: 30 })
    : createRasterLayer({ id: 'active', name: 'Raster', width: 40, height: 30 });

  return createDocument({ name: 'Styles', width: 40, height: 30, layers: [layer], activeLayerId: 'active' });
}

describe('layerStyleSlice', () => {
  it('refuses to add a style to a group layer, and commits a document map that changes nothing', () => {
    // A group carries no styles of its own. The refusal lives inside the committed map — not in an
    // early return — so the command is still offered to history and history is what drops it. The
    // store's own tests exercise this only through a raster layer, so the group branch is pinned here.
    let document = documentWithActiveLayer('group');
    const commits: string[] = [];
    const commitDocumentChange = (label: string, buildNext: (current: Document) => Document) => {
      commits.push(label);
      document = buildNext(document);
    };
    const slice = createLayerStyleSlice({ get: () => ({ document }), commitDocumentChange });
    const before = document;

    slice.addLayerStyle('drop-shadow');

    expect(commits).toEqual(['Add Drop Shadow']);
    expect(document).toBe(before);
  });

  it('forwards a slider gesture through the four unused command positions into the coalescing tail', () => {
    // setLayerStyleParam is the only moved action that needs more than (label, buildNext): it
    // passes resourceDo/resourceUndo/backupIds/memoryBytes as `undefined` to reach the options
    // parameter. The port must carry all seven positions or the drag stops coalescing.
    const document = documentWithActiveLayer('raster');
    const commitDocumentChange = vi.fn();
    const slice = createLayerStyleSlice({ get: () => ({ document }), commitDocumentChange });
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
    const slice = createLayerStyleSlice({ get: () => ({ document }), commitDocumentChange });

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
    const slice = createLayerStyleSlice({ get: () => ({ document }), commitDocumentChange });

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
      const slice = createLayerStyleSlice({ get: () => ({ document }), commitDocumentChange: (label) => { labels.push(label); } });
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
