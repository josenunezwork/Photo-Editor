import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent } from '@/model/Layer';
import { rasterizeRectangle, type Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { markAskSpot, type AskClickCanvasPort } from '@/ui/canvas/agent/askSpotPointPort';
import { armTakeOutByClick, type TakeOutStage } from './armTakeOutByClick';

const guess = vi.hoisted(() => ({ thing: null as unknown }));
vi.mock('@/ui/canvas/segmentation-lazy/thingAtClick', () => ({
  findThingAtClick: async (_renderer: unknown, _photo: unknown, _point: unknown, show: (thing: unknown) => void) => { show(guess.thing); },
}));

const click = async (thing: Selection) => {
  guess.thing = thing;
  const contentAwareFill = vi.fn(async () => undefined), stages: TakeOutStage[] = [];
  const release = armTakeOutByClick({ contentAwareFill } as unknown as CanvasActions, null, stage => { stages.push(stage); }, () => undefined, () => undefined);
  markAskSpot({ x: 20, y: 30 }, { renderer: { captureCompositeSampleAsync: async () => null }, redraw: () => undefined } as unknown as AskClickCanvasPort);
  await vi.waitFor(() => expect(['unclear', 'refused']).toContain(stages.at(-1)));
  release?.();
  return { filled: contentAwareFill.mock.calls.length, stage: stages.at(-1) };
};

describe('taking out what a click guessed, without the object finder', () => {
  beforeEach(() => { useEditorStore.getState().setDocument(createDocument({ name: 'Beach', width: 100, height: 80 })); });

  it('fills nothing where the guess runs on over the photo, and fills a thing that stands apart', async () => {
    // The far walker, the shore and the dog's head in one strip: a small share of the photo, but most of its width.
    expect(await click(rasterizeRectangle({ x: 1, y: 28, w: 84, h: 7 }, { width: 100, height: 80 }))).toEqual({ filled: 0, stage: 'unclear' });
    expect((await click(rasterizeRectangle({ x: 15, y: 20, w: 10, h: 25 }, { width: 100, height: 80 }))).filled).toBe(1);
  });

  it('fills the photo when a text layer is chosen, whose own pixels its next edit draws anew', async () => {
    const document = useEditorStore.getState().document!, photo = document.layers[0] ?? createRasterLayer({ name: 'Photo', width: 100, height: 80 });
    const text = { ...createRasterLayer({ name: 'Sale', width: 100, height: 80 }), text: createTextContent(100, 80) };
    useEditorStore.getState().setDocument({ ...document, layers: [photo, text], activeLayerId: text.id });
    await click(rasterizeRectangle({ x: 15, y: 20, w: 10, h: 25 }, { width: 100, height: 80 }));
    expect(useEditorStore.getState().document!.activeLayerId).toBe(photo.id);
  });
});
