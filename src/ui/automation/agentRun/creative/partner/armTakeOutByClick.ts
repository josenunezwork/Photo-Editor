import { bakedFilterSourceRefusal } from '@/lib/layer/bakedFilterTarget';
import { combineSelectionsOwned, rasterizeEllipse, type Selection } from '@/model/Selection';
import type { Command } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { activeUnlockedRasterLayer } from '@/ui/canvas/hooks/toolPressBlock';
import type { AskClickCanvasPort } from '@/ui/canvas/agent/askSpotPointPort';
import { armClickOnPhoto, fadeAround, MOST_OF_THE_PHOTO, shareOfPhoto, thingUnderClick } from './armClickOnPhoto';
import { finderForTakingOut, guessRunsOn } from './takeOutFinder';

/** `aim`: the next click on the photo is waited for. `unclear`: nothing stood apart under the last one. `refused`: the fill said why itself. */
export type TakeOutStage = 'aim' | 'unclear' | 'looking' | 'filling' | 'refused';

/** What is left of a thing is smaller than a thing (`MOST_OF_THE_PHOTO`). */
const MOST_OF_A_REST = 0.12;
/** Where nothing stands apart in what is left of a thing, a round spot goes: this share of the photo's longer side from its middle. */
const SPOT = 1 / 100;

/** The fill works on pixels. A text or a shape may be chosen while the photo is meant. */
function choosePhotoLayer(): void {
  const { document, setActiveLayer } = useEditorStore.getState();
  const active = activeUnlockedRasterLayer(document);
  if (!document || (active && !bakedFilterSourceRefusal(active))) return;
  const photos = document.layers.filter(layer => layer.type === 'raster' && layer.visible && !layer.locked && !bakedFilterSourceRefusal(layer));
  if (photos.length === 1) setActiveLayer(photos[0]!.id);
}

/**
 * The next click on the photo takes out the whole thing under it, filled from what lies around it: one step of Undo, with
 * the open selection left as it is. `before` is the place an earlier click for the same thing filled; it is filled again
 * with this one, so that nothing of the thing is copied back.
 */
export function armTakeOutByClick(actions: CanvasActions, before: Selection | null, onStage: (stage: TakeOutStage) => void, onTaken: (step: Command, place: Selection) => void, onEnded: () => void): (() => void) | null {
  let search: AbortController | null = null;
  const newest = () => useEditorStore.getState().history.undoStack.at(-1);
  const take = async (point: Readonly<{ x: number; y: number }>, port: AskClickCanvasPort | null) => {
    const { document } = useEditorStore.getState();
    if (!document || !port || search) return;
    const own = search = new AbortController();
    try {
      onStage('looking');
      const sure = await finderForTakingOut(own.signal);
      if (own.signal.aborted) return;
      const thing = await thingUnderClick(port, document, point, own.signal);
      if (own.signal.aborted) return;
      if (useEditorStore.getState().document !== document) { onStage('aim'); return; }
      const { height, width } = document, reach = Math.max(width, height) * SPOT;
      const found = thing ?? (before ? rasterizeEllipse({ x: point.x - reach, y: point.y - reach, w: reach * 2, h: reach * 2 }, { width, height }) : null);
      if (!found || (!sure && guessRunsOn(found)) || shareOfPhoto(found) > (before ? MOST_OF_A_REST : MOST_OF_THE_PHOTO)) { onStage('unclear'); return; }
      onStage('filling');
      choosePhotoLayer();
      const { withSoftRim } = await import('@/ui/canvas/segmentation-lazy/fadeAroundThing');
      const faded = await fadeAround(port, document, withSoftRim(found), own.signal);
      if (own.signal.aborted) return;
      const place = (before && combineSelectionsOwned(before, faded, 'add', document.width, document.height)) ?? faded;
      const last = newest();
      await actions.contentAwareFill({ clicked: place, signal: own.signal }).catch(() => undefined);
      const step = newest();
      if (step && step !== last) onTaken(step, place);
      else if (!own.signal.aborted) onStage('refused');
    } catch {
      if (!own.signal.aborted) onStage('unclear');
    } finally {
      if (search === own) search = null;
    }
  };
  const release = armClickOnPhoto((point, port) => { void take(point, port); }, () => { search?.abort(); onEnded(); });
  return release && (() => { if (release()) search?.abort(); });
}
