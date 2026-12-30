import { bakedFilterSourceRefusal } from '@/lib/layer/bakedFilterTarget';
import { healEffectiveDiameter } from '@/lib/shell/healReadout';
import { combineSelectionsOwned, createSelectionFromNormalizedMask, rasterizeEllipse, rasterizePolygon, type Selection } from '@/model/Selection';
import type { Document } from '@/model/Document';
import type { Command } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { activeUnlockedRasterLayer } from '@/ui/canvas/hooks/toolPressBlock';
import type { AskClickCanvasPort, AskSpotStroke } from '@/ui/canvas/agent/askSpotPointPort';
import { rasterizeRoughBrushStroke, type AskAreaPoint } from './area/askAreaBrushRaster';
import { armClickOnPhoto, fadeAround, MOST_OF_THE_PHOTO, readThrough, shareOfPhoto, thingUnderClick, type ReadPhoto } from './armClickOnPhoto';
import { isLargerThanNamed, type AskPartOrWhole } from './partOrWhole';
import { finderForTakingOut, guessRunsOn } from './takeOutFinder';

/** `aim`: the next click on the photo is waited for. `unclear`: nothing stood apart under the last one. `refused`: the fill said why itself. `which`: the person is asked whether only the named part goes. `paint`: that part does not stand apart, so it is painted over. */
export type TakeOutStage = 'aim' | 'unclear' | 'looking' | 'filling' | 'refused' | 'which' | 'paint';

/** What is left of a thing is smaller than a thing (`MOST_OF_THE_PHOTO`). */
const MOST_OF_A_REST = 0.12;
/** Where nothing stands apart in what is left of a thing, a round spot goes: this share of the photo's longer side from its middle. */
const SPOT = 1 / 100;

/** A drag is never thinner on the screen than this, however far away the photo is seen from. */
const LEAST_STROKE_ON_SCREEN = 20;
/** Ends that lie closer than this many widths close the drag to a ring, and what is inside goes too. */
const RING = 2;

const strokeWidth = (): number => { const { toolOptions, viewport } = useEditorStore.getState(); return Math.max(healEffectiveDiameter(toolOptions.brushSize, true), LEAST_STROKE_ON_SCREEN / viewport.zoom); };

/** What a drag painted over, or drew a ring around. */
export function placeOfStroke(points: readonly AskAreaPoint[], across: number, size: Readonly<{ width: number; height: number }>): Selection {
  const { height, width } = size, band = createSelectionFromNormalizedMask(width, height, rasterizeRoughBrushStroke(points, across / 2, width, height));
  const [first] = points, last = points.at(-1);
  if (!first || !last || points.length < 8 || Math.hypot(first.x - last.x, first.y - last.y) > across * RING) return band;
  return combineSelectionsOwned(band, rasterizePolygon(points, size), 'add', width, height) ?? band;
}

/** Shows the drag on the canvas while it is made. */
function strokeShown(): { readonly draw: AskSpotStroke['draw']; readonly clear: () => void } {
  let svg: SVGSVGElement | null = null;
  return {
    draw: (host, points) => {
      const { panX, panY, zoom } = useEditorStore.getState().viewport, NS = 'http://www.w3.org/2000/svg';
      if (!svg) {
        svg = window.document.createElementNS(NS, 'svg');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('class', 'pointer-events-none absolute inset-0 z-[9] h-full w-full');
        const line = window.document.createElementNS(NS, 'polyline');
        for (const [name, value] of Object.entries({ fill: 'none', opacity: '0.5', stroke: 'var(--canvas-ink)', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) line.setAttribute(name, value);
        svg.append(line);
        host.append(svg);
      }
      const line = svg.firstElementChild!;
      line.setAttribute('transform', `matrix(${zoom} 0 0 ${zoom} ${panX} ${panY})`);
      line.setAttribute('stroke-width', String(strokeWidth()));
      line.setAttribute('points', points.map(({ x, y }) => `${x},${y}`).join(' '));
    },
    clear: () => { svg?.remove(); svg = null; },
  };
}

/** The fill works on pixels. A text or a shape may be chosen while the photo is meant. */
function choosePhotoLayer(): void {
  const { document, setActiveLayer } = useEditorStore.getState();
  const active = activeUnlockedRasterLayer(document);
  if (!document || (active && !bakedFilterSourceRefusal(active))) return;
  const photos = document.layers.filter(layer => layer.type === 'raster' && layer.visible && !layer.locked && !bakedFilterSourceRefusal(layer));
  if (photos.length === 1) setActiveLayer(photos[0]!.id);
}

/** Whether two places share any pixel: scans only their shared bounds and stops at the first hit. */
function selectionsTouch(a: Selection, b: Selection): boolean {
  if (!a.bounds || !b.bounds || a.width !== b.width || a.height !== b.height) return false;
  const x0 = Math.max(a.bounds.x, b.bounds.x), y0 = Math.max(a.bounds.y, b.bounds.y);
  const x1 = Math.min(a.bounds.x + a.bounds.w, b.bounds.x + b.bounds.w);
  const y1 = Math.min(a.bounds.y + a.bounds.h, b.bounds.y + b.bounds.h);
  if (x0 >= x1 || y0 >= y1) return false;
  for (let y = y0; y < y1; y += 1) {
    const row = y * a.width;
    for (let x = x0; x < x1; x += 1) if (a.data[row + x]! > 0 && b.data[row + x]! > 0) return true;
  }
  return false;
}

/** Takes a thing out that was found by its name, as a click on it would: with its rim and its fade, one step of Undo. False where the fill refused, or the photo is another one by now. */
export async function takeOutFound(actions: CanvasActions, document: Document, thing: Selection, read: ReadPhoto, signal: AbortSignal, onTaken: (step: Command, place: Selection) => void): Promise<boolean> {
  const { withSoftRim } = await import('@/ui/canvas/segmentation-lazy/fadeAroundThing');
  const place = await fadeAround(read, withSoftRim(thing), signal), newest = () => useEditorStore.getState().history.undoStack.at(-1);
  if (signal.aborted || useEditorStore.getState().document !== document) return false;
  choosePhotoLayer();
  const last = newest();
  await actions.contentAwareFill({ clicked: place, signal }).catch(() => undefined);
  const step = newest();
  if (!step || step === last) return false;
  onTaken(step, place);
  return true;
}

/**
 * The next click on the photo takes out the whole thing under it, filled from what lies around it: one step of Undo, with
 * the open selection left as it is. `before` is the place an earlier click for the same thing filled; when this one touches
 * it, it is filled again with this one, so that nothing of the thing is copied back. A drag says itself what goes: nothing
 * is looked for, and no finder is asked about. `onFound` is told each click first: true where it was on a thing that is
 * outlined already, which then goes as it is outlined.
 */
export function armTakeOutByClick(actions: CanvasActions, before: Selection | null, onStage: (stage: TakeOutStage) => void, onTaken: (step: Command, place: Selection) => void, onEnded: () => void,
  named?: { readonly thing: string | undefined; readonly ask: AskPartOrWhole }, onFound: (point: Readonly<{ x: number; y: number }>) => boolean = () => false): (() => void) | null {
  let search: AbortController | null = null;
  const newest = () => useEditorStore.getState().history.undoStack.at(-1);
  const take = async (point: Readonly<{ x: number; y: number }>, port: AskClickCanvasPort | null, painted: readonly AskAreaPoint[] | null = null) => {
    const { document } = useEditorStore.getState();
    if (!document || !port || search) return;
    const own = search = new AbortController();
    try {
      onStage('looking');
      const sure = painted !== null || await finderForTakingOut(own.signal);
      if (own.signal.aborted) return;
      const seen: Selection[] = [], thing = painted ? placeOfStroke(painted, strokeWidth(), document) : await thingUnderClick(port, document, point, own.signal, seen);
      if (own.signal.aborted) return;
      if (useEditorStore.getState().document !== document) { onStage('aim'); return; }
      const { height, width } = document, reach = Math.max(width, height) * SPOT;
      let found = thing ?? (before ? rasterizeEllipse({ x: point.x - reach, y: point.y - reach, w: reach * 2, h: reach * 2 }, { width, height }) : null);
      if (!found || (!sure && guessRunsOn(found)) || shareOfPhoto(found) > (before && !painted ? MOST_OF_A_REST : MOST_OF_THE_PHOTO)) { onStage('unclear'); return; }
      if (named && !painted && !before && isLargerThanNamed(named.thing, shareOfPhoto(found))) {
        onStage('which');
        const answer = await named.ask(found, own.signal);
        if (own.signal.aborted) return;
        if (answer === null || useEditorStore.getState().document !== document) { onStage('aim'); return; }
        if (answer === 'part') {
          const [part] = seen;
          if (!part || isLargerThanNamed(named.thing, shareOfPhoto(part))) { onStage('paint'); return; }
          found = part;
        }
      }
      onStage('filling');
      choosePhotoLayer();
      // What was painted is taken as it is: the fade of a cable's shadow would run on over the lamp the cable comes out of.
      const { withSoftRim } = await import('@/ui/canvas/segmentation-lazy/fadeAroundThing');
      const faded = painted ? found : await fadeAround(readThrough(port, document), withSoftRim(found), own.signal);
      if (own.signal.aborted) return;
      const place = (before && selectionsTouch(before, faded) ? combineSelectionsOwned(before, faded, 'add', document.width, document.height) : null) ?? faded;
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
  const shown = strokeShown();
  const release = armClickOnPhoto((point, port) => { if (!onFound(point)) void take(point, port); }, () => { shown.clear(); search?.abort(); onEnded(); }, {
    draw: (host, points) => { if (!search) shown.draw(host, points); },
    end: (points, port) => { shown.clear(); if (points?.[0]) void take(points[0], port, points); },
  });
  return release && (() => { shown.clear(); if (release()) search?.abort(); });
}
