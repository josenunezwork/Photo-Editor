// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createVectorFill, createVectorStroke } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { layersASwatchColors } from '@/state/swatchLayers';

import { colorSelected, swatchHint } from './colorSelectedLayers';

const store = useEditorStore.getState;
const named = (id: string) => store().document!.layers.find(layer => layer.id === id)!;

afterEach(() => { useEditorStore.setState({ document: null }); });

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
});
