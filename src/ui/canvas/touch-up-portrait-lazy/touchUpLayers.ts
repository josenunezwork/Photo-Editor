/** The touch-ups as layers in a group of their own, right over the photo. */
import { TOUCH_UPS } from '@/lib/repairChoices';
import { planSpeckPatches } from '@/lib/specks/speckPatches';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { fillSpecks } from '@/ui/canvas/find-specks-lazy/speckWorkerHost';
import { freeLayerName, installPixels, type KeptPixels } from '@/ui/canvas/restore-old-photo-lazy/keptPixels';
import { createLayersOverPhoto } from '@/ui/canvas/restore-old-photo-lazy/layersOverPhoto';
import type { SeenPhoto } from '@/ui/canvas/restore-old-photo-lazy/photoAsSeen';
import { cutPart } from '@/ui/canvas/smooth-skin-lazy/skinArea';

import { maskOfSpot, type Spot } from './portraitSpots';
import type { PhotoPixels, TonePicture } from './portraitTones';
import { TOUCH_UP_PORTRAIT_COPY as COPY } from './touchUpPortraitCopy';

export type TouchUpId = (typeof TOUCH_UPS)[number];
/** 0 to 100, as the sliders have them: how opaque each layer is. */
export type Amounts = Readonly<Record<TouchUpId, number>>;

/** The middle of Shine takes most of a wet spot away, for half a wet spot is still one; what it leaves of a natural sheen is in the picture itself. 0 and 100 are what they were. */
const opacityOf = (id: TouchUpId, amount: number): number => (id === 'shine' ? 1 - (1 - amount / 100) ** 2.3 : amount / 100);

const BLEND = { spots: 'normal', shine: 'multiply', eyes: 'divide' } as const;

/** A picture and where it lies on the photo; `bytes` is what History keeps of it. */
export type TouchUpPicture = Omit<TonePicture, 'data'> & Pick<KeptPixels, 'bytes' | 'lay'>;

export const pictureOfTones = ({ data, ...place }: TonePicture): TouchUpPicture => ({ ...place, bytes: data.byteLength, lay: () => data });

/** The spots filled with the skin round them, by Content-Aware Fill's own fill. Null when there are none, or it was stopped. */
export async function healSpots(photo: PhotoPixels, spots: readonly Spot[], signal: AbortSignal): Promise<TouchUpPicture | null> {
  if (!spots.length) return null;
  const masks = spots.map((spot) => maskOfSpot(spot, photo.width, photo.height)), source = { ...photo, data: photo.data as Uint8Array };
  const jobs = planSpeckPatches(masks, photo.width, photo.height).map((plan) => {
    const { h, w, x, y } = plan.surround;
    return { plan, surround: cutPart(source, { x, y, width: w, height: h }).data };
  });
  const filled = await fillSpecks(jobs, masks, signal);
  const patches = jobs.flatMap(({ plan: { mask, rect } }, index) => { const data = filled?.[index]; return data ? [{ data, mask, rect }] : []; });
  if (!patches.length) return null;
  const x = Math.min(...patches.map(({ rect }) => rect.x)), y = Math.min(...patches.map(({ rect }) => rect.y));
  const width = Math.max(...patches.map(({ rect }) => rect.x + rect.w)) - x, height = Math.max(...patches.map(({ rect }) => rect.y + rect.h)) - y;
  return {
    x, y, width, height, columns: width, rows: height, bytes: patches.reduce((sum, { data, mask }) => sum + data.byteLength + mask.byteLength, 0),
    lay: () => {
      const out = new Uint8Array(width * height * 4);
      for (const { data, mask, rect } of patches) for (let v = 0, i = 0; v < rect.h; v += 1) for (let u = 0; u < rect.w; u += 1, i += 1) {
        const to = ((rect.y - y + v) * width + rect.x - x + u) * 4;
        // Clear pixels beside the spot keep the photo's color, or a layer that is turned later would draw a dark rim.
        out[to] = data[i * 4]!; out[to + 1] = data[i * 4 + 1]!; out[to + 2] = data[i * 4 + 2]!;
        out[to + 3] = mask[i] ? data[i * 4 + 3]! : 0;
      }
      return out;
    },
  };
}

export type TouchUpLayers = ReturnType<typeof createTouchUpLayers>;

export function createTouchUpLayers(actions: CanvasActions, photo: SeenPhoto, bridge: LayerResourceBridge, onTrouble: (reason: string) => void) {
  const { document } = photo, over = createLayersOverPhoto(actions, photo, bridge, COPY, onTrouble), laid = new Map<TouchUpId, KeptPixels>();
  const group = createGroupLayer({ name: freeLayerName(document, COPY.title), width: document.width, height: document.height });
  /** Layers another one took the place of: the canvas may still show them. */
  let leaving: KeptPixels[] = [];

  const inUse = (amounts: Amounts): KeptPixels[] => TOUCH_UPS.flatMap((id) => {
    const one = laid.get(id);
    return one && amounts[id] > 0 ? [{ ...one, layer: { ...one.layer, opacity: opacityOf(id, amounts[id]) } }] : [];
  });
  const grouped = (pixels: readonly KeptPixels[]): Layer[] => [group, ...pixels.map(({ layer }) => layer)];

  return {
    /** Puts a picture in place of the one before; null takes it away. The next `show` shows it. False when it was stopped. */
    async lay(id: TouchUpId, picture: TouchUpPicture | null, signal: AbortSignal): Promise<boolean> {
      let next: KeptPixels | null = null;
      if (picture) {
        const { bytes, columns, height, lay, rows, width, x, y } = picture;
        next = { bytes, columns, lay, layer: createRasterLayer({ name: COPY.names[id], blendMode: BLEND[id], sourceSize: { w: columns, h: rows }, width, height, offset: { x, y }, parentId: group.id }), rows };
        const isDone = await installPixels(next, bridge, signal);
        if (!isDone || signal.aborted) {
          if (isDone) over.drop([next]);
          if (!signal.aborted) onTrouble(COPY.failed);
          return false;
        }
      }
      const before = laid.get(id);
      if (before) leaving.push(before);
      if (next) laid.set(id, next); else laid.delete(id);
      return true;
    },
    /** Whether `amounts` change anything. */
    has: (amounts: Amounts): boolean => inUse(amounts).length > 0,
    /** Shows the photo with the touch-ups, or as it was with null. */
    show(amounts: Amounts | null): void {
      const pixels = amounts ? inUse(amounts) : [];
      if (pixels.length) over.show(grouped(pixels)); else over.clear();
      over.drop(leaving);
      leaving = [];
    },
    /** One step of History. Returns why there is none. */
    keep(amounts: Amounts): string | null {
      const pixels = inUse(amounts), refusal = over.keep(grouped(pixels), pixels);
      if (refusal) return refusal;
      // These belong to the document now.
      for (const id of TOUCH_UPS) if (amounts[id] > 0) laid.delete(id);
      return null;
    },
    /** Takes everything back that was not kept. */
    letGo(): void {
      over.clear();
      over.drop([...laid.values(), ...leaving]);
      laid.clear();
      leaving = [];
    },
  };
}
