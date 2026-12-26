/**
 * The touch-ups as layers in a group of their own. The canvas shows them over the photo before the document knows of them,
 * and Keep publishes the very same layers, so what was seen is what is kept.
 */
import { planSpeckPatches } from '@/lib/specks/speckPatches';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { replaceLayers, type Document } from '@/model/Document';
import { createGroupLayer, createId, createRasterLayer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { fillSpecks } from '@/ui/canvas/find-specks-lazy/speckWorkerHost';
import { commitWithPixels, dropPixels, freeLayerName, installPixels, noRoomFor, type KeptPixels } from '@/ui/canvas/restore-old-photo-lazy/keptPixels';
import type { SeenPhoto } from '@/ui/canvas/restore-old-photo-lazy/photoAsSeen';
import { cutPart } from '@/ui/canvas/smooth-skin-lazy/skinArea';

import { maskOfSpot, type Spot } from './portraitSpots';
import type { PhotoPixels, TonePicture } from './portraitTones';
import { TOUCH_UP_PORTRAIT_COPY as COPY } from './touchUpPortraitCopy';

/** As the window lists them, and from the lowest layer to the top one. */
export const TOUCH_UPS = ['spots', 'shine', 'eyes'] as const;
export type TouchUpId = (typeof TOUCH_UPS)[number];
/** 0 to 100, as the sliders have them: how opaque each layer is. */
export type Amounts = Readonly<Record<TouchUpId, number>>;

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

export function createTouchUpLayers(actions: CanvasActions, { document, top }: SeenPhoto, bridge: LayerResourceBridge, onTrouble: (reason: string) => void) {
  const ownerToken = createId('touch-up-portrait'), laid = new Map<TouchUpId, KeptPixels>();
  const group = createGroupLayer({ name: freeLayerName(document, COPY.title), width: document.width, height: document.height });
  /** Layers another one took the place of: the canvas may still show them. */
  let leaving: KeptPixels[] = [], lease: string | null = null, turn = 0;

  const drop = (pixels: readonly KeptPixels[]) => { if (useEditorStore.getState().resourceBridge === bridge) dropPixels(pixels, bridge); };
  const inUse = (amounts: Amounts): KeptPixels[] => TOUCH_UPS.flatMap((id) => {
    const one = laid.get(id);
    return one && amounts[id] > 0 ? [{ ...one, layer: { ...one.layer, opacity: amounts[id] / 100 } }] : [];
  });
  const documentWith = (pixels: readonly KeptPixels[]): Document => {
    const layers = [...document.layers];
    layers.splice(insertionIndexAboveClippingRun(layers, top.id, null), 0, group, ...pixels.map(({ layer }) => layer));
    return replaceLayers(document, layers, group.id);
  };
  const clear = () => {
    const leaseToken = lease;
    turn += 1;
    lease = null;
    if (leaseToken) actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken });
  };

  return {
    /** Puts a picture in place of the one before; null takes it away. The next `show` shows it. False when it was stopped. */
    async lay(id: TouchUpId, picture: TouchUpPicture | null, signal: AbortSignal): Promise<boolean> {
      let next: KeptPixels | null = null;
      if (picture) {
        const { bytes, columns, height, lay, rows, width, x, y } = picture;
        next = { bytes, columns, lay, layer: createRasterLayer({ name: COPY.names[id], blendMode: BLEND[id], sourceSize: { w: columns, h: rows }, width, height, offset: { x, y }, parentId: group.id }), rows };
        const isDone = await installPixels(next, bridge, signal);
        if (!isDone || signal.aborted) {
          if (isDone) drop([next]);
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
      if (!pixels.length) clear();
      else {
        turn += 1;
        const mine = turn, answer = actions.previewTransientDocument({
          kind: 'show', ownerToken, sourceDocument: document, previewDocument: { ...documentWith(pixels), revision: document.revision }, affectedEffectNodeIds: [],
          presentation: { previewAtViewport: true, visualLabel: '', announceShown: COPY.shown, announceCleared: '' },
          onCleared: (reason) => {
            if (mine !== turn) return;
            lease = null;
            if (reason === 'source-changed') onTrouble(COPY.changed);
          },
        });
        lease = answer.code === 'shown' ? answer.leaseToken : null;
        if (answer.code !== 'shown') onTrouble(answer.code === 'occupied' ? COPY.occupied : answer.code === 'stale' ? COPY.changed : COPY.failed);
      }
      drop(leaving);
      leaving = [];
    },
    /** One step of History. Returns why there is none. */
    keep(amounts: Amounts): string | null {
      const pixels = inUse(amounts), after = documentWith(pixels);
      if (useEditorStore.getState().document !== document) return COPY.changed;
      const refusal = noRoomFor(document, after, pixels);
      if (refusal) return refusal;
      clear();
      if (!commitWithPixels(COPY.title, document, after, pixels, { selectedLayerIdsAfter: [group.id] })) return COPY.changed;
      // These belong to the document now.
      for (const id of TOUCH_UPS) if (amounts[id] > 0) laid.delete(id);
      shopReadyPort()?.markDirty();
      return null;
    },
    /** Takes everything back that was not kept. */
    letGo(): void {
      clear();
      drop([...laid.values(), ...leaving]);
      laid.clear();
      leaving = [];
    },
  };
}
