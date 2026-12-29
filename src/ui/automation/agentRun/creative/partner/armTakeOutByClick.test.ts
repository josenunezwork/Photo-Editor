import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent } from '@/model/Layer';
import { rasterizeRectangle, type Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { askSpotStroke, markAskSpot, type AskClickCanvasPort } from '@/ui/canvas/agent/askSpotPointPort';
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

  it('asks before the whole mug goes where only its sticker was named, and never fills it unasked', async () => {
    const mug = rasterizeRectangle({ x: 30, y: 20, w: 30, h: 40 }, { width: 100, height: 80 }), port = { renderer: { captureCompositeSampleAsync: async () => null }, redraw: () => undefined } as unknown as AskClickCanvasPort;
    const say = async (thing: string, answer: 'part' | 'whole') => {
      guess.thing = mug;
      const contentAwareFill = vi.fn(async () => undefined), stages: TakeOutStage[] = [], ask = vi.fn(async () => answer);
      const release = armTakeOutByClick({ contentAwareFill } as unknown as CanvasActions, null, stage => { stages.push(stage); }, () => undefined, () => undefined, { thing, ask });
      markAskSpot({ x: 40, y: 30 }, port);
      await vi.waitFor(() => expect(['paint', 'refused']).toContain(stages.at(-1)));
      release?.();
      return [ask.mock.calls.length, contentAwareFill.mock.calls.length];
    };
    expect(await say('sticker', 'part')).toEqual([1, 0]);
    expect(await say('sticker on the mug', 'whole')).toEqual([1, 1]);
    expect(await say('mug', 'part')).toEqual([0, 1]);
  });

  it('fills the photo when a text layer is chosen, whose own pixels its next edit draws anew', async () => {
    const document = useEditorStore.getState().document!, photo = document.layers[0] ?? createRasterLayer({ name: 'Photo', width: 100, height: 80 });
    const text = { ...createRasterLayer({ name: 'Sale', width: 100, height: 80 }), text: createTextContent(100, 80) };
    useEditorStore.getState().setDocument({ ...document, layers: [photo, text], activeLayerId: text.id });
    await click(rasterizeRectangle({ x: 15, y: 20, w: 10, h: 25 }, { width: 100, height: 80 }));
    expect(useEditorStore.getState().document!.activeLayerId).toBe(photo.id);
  });

  it('fills what a drag painted over, and all inside a ring, without asking what stands there', async () => {
    guess.thing = null;
    const look = vi.fn(async () => null), places: Selection[] = [], port = { renderer: { captureCompositeSampleAsync: look }, redraw: () => undefined } as unknown as AskClickCanvasPort;
    const contentAwareFill = vi.fn(async (options?: { clicked?: Selection }) => { places.push(options!.clicked!); });
    const release = armTakeOutByClick({ contentAwareFill } as unknown as CanvasActions, null, () => undefined, () => undefined, () => undefined);
    useEditorStore.getState().updateToolOptions({ brushSize: 6 });
    useEditorStore.setState(({ viewport }) => ({ viewport: { ...viewport, zoom: 4 } }));
    const drag = async (points: { x: number; y: number }[]) => { const before = places.length; askSpotStroke()!.end(points, port); await vi.waitFor(() => expect(places.length).toBe(before + 1)); return places.at(-1)!; };
    const line = await drag([{ x: 20, y: 20 }, { x: 20, y: 40 }]);
    expect([line.data[30 * 100 + 20]! > 0.5, line.data[30 * 100 + 60]]).toEqual([true, 0]);
    const ring = await drag(Array.from({ length: 24 }, (_, i) => ({ x: 60 + 14 * Math.cos(i / 24 * 2 * Math.PI), y: 40 + 14 * Math.sin(i / 24 * 2 * Math.PI) })));
    expect(ring.data[40 * 100 + 60]).toBe(1);
    // No soft shadow is looked for and added: beside a lamp's cable that ran on over the lamp.
    expect(look).not.toHaveBeenCalled();
    release?.();
  });

  it('joins the earlier place only when the new stroke or click touches it, and still joins a click for what is left beside it', async () => {
    const places: Selection[] = [], port = { renderer: { captureCompositeSampleAsync: async () => null }, redraw: () => undefined } as unknown as AskClickCanvasPort;
    const contentAwareFill = vi.fn(async (options?: { clicked?: Selection }) => { places.push(options!.clicked!); });
    useEditorStore.getState().updateToolOptions({ brushSize: 6 });
    useEditorStore.setState(({ viewport }) => ({ viewport: { ...viewport, zoom: 4 } }));
    const run = async (before: Selection | null, act: () => void) => {
      const count = places.length;
      const release = armTakeOutByClick({ contentAwareFill } as unknown as CanvasActions, before, () => undefined, () => undefined, () => undefined);
      act();
      await vi.waitFor(() => expect(places.length).toBe(count + 1));
      release?.();
      return places.at(-1)!;
    };

    const first = await run(null, () => askSpotStroke()!.end([{ x: 20, y: 20 }, { x: 20, y: 40 }], port));

    // A second stroke far away fills only the second place, leaving the first untouched.
    const farStroke = await run(first, () => askSpotStroke()!.end([{ x: 80, y: 55 }, { x: 80, y: 70 }], port));
    expect([farStroke.data[30 * 100 + 20], farStroke.data[62 * 100 + 80]! > 0.5]).toEqual([0, true]);

    // A second stroke touching the first fills both together.
    const touchingStroke = await run(first, () => askSpotStroke()!.end([{ x: 20, y: 38 }, { x: 20, y: 55 }], port));
    expect([touchingStroke.data[22 * 100 + 20]! > 0.5, touchingStroke.data[52 * 100 + 20]! > 0.5]).toEqual([true, true]);

    // A click on another thing far away fills only that thing, not the first place.
    guess.thing = rasterizeRectangle({ x: 75, y: 55, w: 10, h: 12 }, { width: 100, height: 80 });
    const farClick = await run(first, () => markAskSpot({ x: 80, y: 60 }, port));
    expect([farClick.data[30 * 100 + 20], farClick.data[60 * 100 + 80]! > 0.5]).toEqual([0, true]);

    // A click for what is left (round spot) right beside the earlier place still joins it.
    guess.thing = null;
    const besideY = first.bounds!.y + first.bounds!.h + 1;
    expect(first.data[besideY * 100 + 20]).toBe(0);
    const restClick = await run(first, () => markAskSpot({ x: 20, y: besideY }, port));
    expect([restClick.data[22 * 100 + 20]! > 0.5, restClick.data[besideY * 100 + 20]! > 0.5]).toEqual([true, true]);
  });
});
