/** Touch Up Portrait with its values: the spots and the shine it finds by itself, in one step. */
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { readPortrait } from '@/ui/canvas/touch-up-portrait-lazy/readPortrait';
import { createTouchUpLayers, healSpots, pictureOfTones } from '@/ui/canvas/touch-up-portrait-lazy/touchUpLayers';
import { TOUCH_UP_PORTRAIT_COPY as COPY } from '@/ui/canvas/touch-up-portrait-lazy/touchUpPortraitCopy';

import { boxesOf, boxRound, lookEverywhere, rectPoints, refused, type RepairAnswer } from './repairAnswer';

export async function touchUpPortrait(actions: CanvasActions, values: { readonly spots: number; readonly shine: number }, signal: AbortSignal): Promise<RepairAnswer> {
  const isSelected = Boolean(useEditorStore.getState().document?.selection?.bounds), portrait = await readPortrait(signal);
  if (portrait === COPY.noSkin(isSelected)) return { kind: 'nothing', found: 0, reason: portrait + lookEverywhere(isSelected) };
  const { resourceBridge } = useEditorStore.getState();
  if (typeof portrait === 'string' || !resourceBridge) return refused(typeof portrait === 'string' ? portrait : COPY.unread);

  const { photo, pixels, shine, spots } = portrait, found = spots.length + (shine ? 1 : 0), amounts = { ...values, eyes: 0 };
  const troubles: string[] = [], layers = createTouchUpLayers(actions, photo, resourceBridge, (reason) => { troubles.push(reason); });
  try {
    if (shine && values.shine > 0) await layers.lay('shine', pictureOfTones(shine), signal);
    if (spots.length && values.spots > 0) await layers.lay('spots', await healSpots(pixels, spots, signal), signal);
    if (troubles[0]) return refused(troubles[0]);
    if (!layers.has(amounts)) {
      return { kind: 'nothing', found, reason: found ? 'What was found has the value 0, so nothing was changed.' : 'No spots and no shine found on the skin.' };
    }
    const reason = layers.keep(amounts);
    if (reason) return refused(reason);
    return {
      kind: 'done', found,
      details: {
        spots: { found: spots.length, removed: values.spots > 0 ? spots.length : 0, ...boxesOf(spots.map((spot) => boxRound([spot], pixels, spot.radius))) },
        shine: { found: shine !== null, softened: shine !== null && values.shine > 0, ...boxesOf(shine ? [boxRound(rectPoints(shine), pixels)] : []) },
      },
    };
  } catch {
    return refused(COPY.failed);
  } finally {
    layers.letGo();
  }
}
