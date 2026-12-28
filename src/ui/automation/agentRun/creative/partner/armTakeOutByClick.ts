import { growSelectionRound } from '@/lib/selection/roundSelectionResize';
import { combineSelectionsOwned, rasterizeEllipse, type Selection } from '@/model/Selection';
import type { Command } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { activeUnlockedRasterLayer } from '@/ui/canvas/hooks/toolPressBlock';
import { bindAskSpotPoint, type AskClickCanvasPort } from '@/ui/canvas/agent/askSpotPointPort';
import { finderForTakingOut, guessRunsOn } from './takeOutFinder';

/** `aim`: the next click on the photo is waited for. `unclear`: nothing stood apart under the last one. `refused`: the fill said why itself. */
export type TakeOutStage = 'aim' | 'unclear' | 'looking' | 'filling' | 'refused';

/** A thing that covers more of the photo than this is the ground around the thing that was meant; what is left of a thing is smaller still. */
const MOST_OF_THE_PHOTO = 0.4, MOST_OF_A_REST = 0.12;
/** The photo's subject takes the place of what stood under the click only up to this many times its size: a whole dog for its coat, but not the table for the lamp on it. */
const WHOLE = 3;
/** Where nothing stands apart in what is left of a thing, a round spot goes: this share of the photo's longer side from its middle. */
const SPOT = 1 / 100;
/** The soft rim of a thing goes with it: this share of the photo's longer side. */
const RIM = 1 / 300;

/** The fill works on pixels. A text or a shape may be chosen while the photo is meant. */
function choosePhotoLayer(): void {
  const { document, setActiveLayer } = useEditorStore.getState();
  if (!document || activeUnlockedRasterLayer(document)) return;
  const photos = document.layers.filter(layer => layer.type === 'raster' && layer.visible && !layer.locked && !layer.vector);
  if (photos.length === 1) setActiveLayer(photos[0]!.id);
}

function shareOfPhoto({ data }: Selection): number {
  let on = 0;
  for (let at = 0; at < data.length; at += 1) if (data[at]! >= 0.5) on += 1;
  return on / data.length;
}

/**
 * The next click on the photo takes out the whole thing under it, filled from what lies around it: one step of Undo, with
 * the open selection left as it is. `before` is the place an earlier click for the same thing filled; it is filled again
 * with this one, so that nothing of the thing is copied back. The Healing Brush lends its press, as it does for Ask's
 * spots; another tool or another photo ends it. Null while the photo cannot be edited.
 */
export function armTakeOutByClick(actions: CanvasActions, before: Selection | null, onStage: (stage: TakeOutStage) => void, onTaken: (step: Command, place: Selection) => void, onEnded: () => void): (() => void) | null {
  const { document: photo, activeTool: toolBefore } = useEditorStore.getState();
  if (!photo) return null;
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
      const { findThingAtClick } = await import('@/ui/canvas/segmentation-lazy/thingAtClick');
      const seen: Selection[] = [];
      await findThingAtClick(port.renderer, document, point, thing => { seen.push(thing); }, port.redraw, own.signal);
      if (own.signal.aborted) return;
      if (useEditorStore.getState().document !== document) { onStage('aim'); return; }
      const [first] = seen, whole = seen.at(-1);
      const thing = first && whole && shareOfPhoto(whole) > shareOfPhoto(first) * WHOLE ? first : whole, { height, width } = document, reach = Math.max(width, height) * SPOT;
      const found = thing ?? (before ? rasterizeEllipse({ x: point.x - reach, y: point.y - reach, w: reach * 2, h: reach * 2 }, { width, height }) : null);
      if (!found || (!sure && guessRunsOn(found)) || shareOfPhoto(found) > (before ? MOST_OF_A_REST : MOST_OF_THE_PHOTO)) { onStage('unclear'); return; }
      onStage('filling');
      choosePhotoLayer();
      const rim = growSelectionRound(found, Math.max(2, Math.round(Math.max(document.width, document.height) * RIM)));
      const { FADE_EDGE, withFadeAround } = await import('@/ui/canvas/segmentation-lazy/fadeAroundThing');
      const small = await port.renderer.captureCompositeSampleAsync({ ...document, selection: null }, FADE_EDGE, own.signal, undefined, true);
      port.redraw();
      if (own.signal.aborted) return;
      const faded = small ? withFadeAround(rim, small) : rim;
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
  const unbind = bindAskSpotPoint((point, port) => { void take(point, port); });
  if (!unbind) return null;
  const { setActiveTool, updateToolOptions } = useEditorStore.getState();
  if (toolBefore !== 'heal') setActiveTool('heal');
  updateToolOptions({ cloneSourceArmed: false });
  const release = () => {
    if (!unbind()) return;
    unsubscribe();
    search?.abort();
    const live = useEditorStore.getState();
    if (live.activeTool === 'heal' && toolBefore !== 'heal') live.setActiveTool(toolBefore);
  };
  const unsubscribe = useEditorStore.subscribe(live => {
    if (live.activeTool === 'heal' && live.document?.id === photo.id && !live.quickMaskActive) return;
    release();
    onEnded();
  });
  return release;
}
