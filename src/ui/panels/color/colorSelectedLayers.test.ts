// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import type { Layer, TextContent } from '@/model/Layer';
import { createVectorFill, createVectorStroke } from '@/model/VectorContent';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { layersASwatchColors } from '@/state/swatchLayers';

import { colorSelected } from './colorSelectedLayers';
import { swatchHint } from './swatchColoring';

// Text drawn here is the name of its color, so the stand-in canvas below can tell which one a layer shows.
vi.mock('@/lib/text/text', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/text/text')>(),
  renderTextToPixels: (text: TextContent, width: number, height: number) => {
    const pixels = new Uint8Array(width * height * 4);
    pixels.set(new TextEncoder().encode(text.color));
    return pixels;
  },
}));

const store = useEditorStore.getState;
const named = (id: string) => store().document!.layers.find(layer => layer.id === id)!;

afterEach(() => { useEditorStore.setState({ document: null, resourceBridge: null }); });

/** A photo with a text, a shape and a line on it. */
function photoWithWords() {
  useEditorStore.setState({ document: createBlankDocument(200, 100, 'Swatches') });
  const photo = store().document!.activeLayerId!;
  store().addTextLayer({ x: 10, y: 10 });
  const text = store().document!.activeLayerId!;
  const at = { x: 10, y: 40, w: 50, h: 30 };
  store().addShapeLayer('rect', at, { fill: createVectorFill({ color: '#111111' }), stroke: createVectorStroke({ enabled: false }) });
  const shape = store().document!.activeLayerId!;
  // As the Shape tool draws one: with the fill it was given still switched on.
  store().addShapeLayer('line', at, { fill: createVectorFill({ color: '#111111' }), stroke: createVectorStroke({ color: '#222222', width: 3, enabled: true }) });
  return { photo, text, shape, line: store().document!.activeLayerId! };
}

describe('a pressed swatch', () => {
  it('colors every selected text and shape in one step, and never a photo or a locked layer', () => {
    const { photo, text, shape, line } = photoWithWords();
    store().setLayerSelection([photo, text, shape, line], line);
    const steps = store().history.undoStack.length;
    expect(swatchHint(layersASwatchColors(store()), 'foreground', false)).toBe('Colors the 3 selected layers');

    colorSelected('#22c55e', null);
    expect(named(text).text!.color).toBe('#22c55e');
    expect(named(shape).vector!.shapes[0]!.fill.color).toBe('#22c55e');
    // A line shows only its stroke, so that takes the color.
    expect(named(line).vector!.shapes[0]).toMatchObject({ fill: { color: '#111111' }, stroke: { color: '#22c55e' } });
    expect(store().history.undoStack).toHaveLength(steps + 1);
    store().undo();
    expect(named(shape).vector!.shapes[0]!.fill.color).toBe('#111111');
    expect(named(line).vector!.shapes[0]!.stroke.color).toBe('#222222');

    store().setLayerSelection([photo], photo);
    expect(swatchHint(layersASwatchColors(store()), 'foreground', false)).toBe('Sets the foreground color');
    store().setLayerSelection([shape], shape);
    useEditorStore.setState({ document: { ...store().document!, layers: store().document!.layers.map(layer => layer.id === shape ? { ...layer, locked: true } : layer) } });
    colorSelected('#22c55e', null);
    expect(named(shape).vector!.shapes[0]!.fill.color).toBe('#111111');
  });

  it('leaves no layer in another color than its text says when the graphics card refuses one of them', () => {
    useEditorStore.setState({ document: createBlankDocument(200, 100, 'Swatches') });
    const [first, last] = [10, 50].map(y => { store().addTextLayer({ x: 10, y }); return store().document!.activeLayerId!; }) as [string, string];
    const shown = new Map([first, last].map(id => [id, named(id).text!.color]));
    let full: string | null = null;
    const put = (id: string, color: string | undefined) => id !== full && color !== undefined && Boolean(shown.set(id, color));
    useEditorStore.setState({ resourceBridge: {
      copyLayerChecked: (from: string, to: string) => put(to, shown.get(from)),
      restoreLayerChecked: (from: string, to: string) => put(to, shown.get(from)),
      replaceLayerPixelsChecked: ({ id }: Layer, _w: number, _h: number, pixels: Uint8Array) => put(id, new TextDecoder().decode(pixels.subarray(0, 7))),
      disposeBackup: (id: string) => { shown.delete(id); },
    } as unknown as LayerResourceBridge });
    store().setLayerSelection([first, last], last);
    const old = named(first).text!.color;
    const agree = (color: string) => {
      expect([first, last].map(id => named(id).text!.color)).toEqual([color, color]);
      expect([first, last].map(id => shown.get(id))).toEqual([color, color]);
    };

    full = last;
    colorSelected('#22c55e', null);
    agree(old);
    expect(shown.size).toBe(2);

    full = null;
    colorSelected('#22c55e', null);
    agree('#22c55e');
    // Undo starts with the last one, Redo with the first.
    full = first;
    expect(() => { store().undo(); }).toThrow();
    agree('#22c55e');
    full = null;
    store().undo();
    agree(old);
    full = last;
    expect(() => { store().redo(); }).toThrow();
    agree(old);
  });
});
