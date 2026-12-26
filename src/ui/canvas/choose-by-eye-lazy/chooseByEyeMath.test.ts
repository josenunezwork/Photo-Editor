import { afterEach, expect, it } from 'vitest';

import { bakeCurve } from '@/engine/ops/curveMath';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { curveFor, documentWith, layersFor, LESS, MORE, stepped, stepsFor, UNCHANGED, type Choice, type WayId } from './chooseByEyeMath';

/** The steps for a photo that is all one color. */
const stepsOf = (...color: [number, number, number]) => stepsFor({ data: new Uint8Array(Array.from({ length: 16 }, () => [...color, 255]).flat()), height: 4, width: 4 });
const click = (steps: ReturnType<typeof stepsOf>, ...ways: WayId[]) =>
  ways.reduce<Choice>((choice, id) => stepped(choice, [...LESS, ...MORE].find((way) => way.id === id)!, 1, steps) ?? choice, UNCHANGED);

afterEach(() => useEditorStore.getState().setDocument(null));

it('keeps black, white and the order of the tones, however often a version is chosen', () => {
  for (const tone of [10, 60, 120, 200, 240]) for (const light of ['darker', 'lighter'] as const) for (const contrast of ['softer', 'moreContrast'] as const) {
    const steps = stepsOf(tone, tone, tone), asOftenAsItGoes = Array.from({ length: 20 }, () => [light, contrast]).flat();
    const tones = bakeCurve(curveFor(click(steps, ...asOftenAsItGoes), steps));
    expect([tones[0], tones[255]]).toEqual([0, 1]);
    expect(tones.every((one, at) => at === 0 || one > tones[at - 1]!)).toBe(true);
  }
});

it('keeps the clicks as one step with at most three layers, and Undo gives the photo back', () => {
  const size = { width: 4, height: 4 }, before = createDocument({ ...size, name: 'Photo', layers: [createRasterLayer({ ...size, name: 'Photo' })] });
  const { commitDocumentChange, setDocument, undo } = useEditorStore.getState(), steps = stepsOf(90, 120, 60);
  setDocument(before);
  expect(layersFor(before, click(steps, 'lighter', 'warmer', 'moreColor', 'cooler', 'lessColor', 'darker'), steps)).toEqual([]);

  const layers = layersFor(before, click(steps, 'lighter', 'moreContrast', 'warmer', 'lighter', 'moreColor'), steps);
  expect(layers.map(({ name }) => name)).toEqual(['Lighter, more contrast', 'Warmer', 'More Color']);
  expect(commitDocumentChange('Choose by Eye', before, documentWith(before, layers))).toBeTruthy();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  undo();
  expect(useEditorStore.getState().document?.layers).toEqual(before.layers);
});
