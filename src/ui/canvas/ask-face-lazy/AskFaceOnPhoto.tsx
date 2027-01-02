import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';

import type { AskFaceDoubt } from '@/lib/automation/askFace/askFace';
import type { AskLiveBox, AskLivePlace } from '@/lib/automation/askLive/askLiveEvents';
import { navigatorFitRectViewport } from '@/lib/shell/navigator';
import { glideViewportChange } from '@/lib/shell/viewportGlide';
import { useEditorStore } from '@/state/editorStore';
import { AskLivePictureView } from '@/ui/canvas/ask-live-lazy/AskLivePictureView';
import { boxOfLayer } from '@/ui/canvas/ask-live-lazy/AskLivePlaces';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';

import { ASK_FACE_COPY as COPY } from './askFaceCopy';
import { AskFaceCaption } from './AskFaceTable';
import { AskDoubt } from './AskParts';

const RING = '0 0 0 2px var(--door), 0 0 0 3px rgb(0 0 0 / 45%)', LENS = 208, GAP = 16, /** Around a place that is looked at near. */ NEAR_MARGIN = 72, /** “Edit by Hand” stands in the right corner: this wide, and this far down. */ CORNER = 128, UNDER_CORNER = 52, /** Less room than this over the bar: a wide card with words alone, over the photo. */ SHORT = 300, SHORT_WIDTH = 344;

const wholePhoto = (): void => { glideViewportChange(useEditorStore.getState, () => useEditorStore.getState().fitToWindow()); };
/** To the place above the bar, and back to the whole photo. With the doubt it ends, and the photo stands whole again. */
function LookCloser({ bottom, box }: { readonly box: AskLiveBox; readonly bottom: number }) {
  const [isNear, setNear] = useState(false), near = useRef(false);
  useEffect(() => () => { if (near.current) wholePhoto(); }, []);
  const press = (): void => {
    const { canvasSize, document, setViewport } = useEditorStore.getState();
    if (!document) return;
    const next = near.current ? null : navigatorFitRectViewport({ x: box.left, y: box.top, w: box.width, h: box.height }, document.width, document.height, canvasSize.width, canvasSize.height - bottom, Math.min(NEAR_MARGIN, (canvasSize.height - bottom) / 8));
    near.current = next !== null; setNear(near.current);
    if (next) glideViewportChange(useEditorStore.getState, () => setViewport(next)); else wholePhoto();
  };
  return <button className={BUTTON_SECONDARY} onClick={press} type="button">{isNear ? COPY.whole : COPY.nearer}</button>;
}

/** What it has in hand, or is about to touch, lit on the photo, with the name of the thing while a person decides. */
export function AskFaceLights({ documentId, named, onLeave, places }: { readonly documentId: string | null; readonly places: readonly AskLivePlace[]; /** Names stand on the lights. */ readonly named: boolean; /** The person wants this one left as it is. */ readonly onLeave?: (name: string) => void }) {
  const viewport = useEditorStore(state => state.viewport), photo = useEditorStore(state => (state.document?.id === documentId ? state.document : null));
  const lit = useMemo(() => (photo ? places.flatMap((place) => {
    const box = 'box' in place ? place.box : 'layer' in place ? boxOfLayer(photo, place.layer) : null;
    return box ? [{ box, name: 'box' in place ? place.name : 'layer' in place ? place.layer : '' }] : [];
  }) : []), [photo, places]);
  return (
    <div className="pointer-events-none absolute inset-0 z-[8] overflow-clip" data-ask-face-lights={lit.length}>
      {lit.map(({ box, name }) => (
        <div className="mo-light absolute rounded-[4px]" key={`${name} ${String(box.left)} ${String(box.top)}`} style={{ left: viewport.panX + box.left * viewport.zoom - 3, top: viewport.panY + box.top * viewport.zoom - 3, width: box.width * viewport.zoom + 6, height: box.height * viewport.zoom + 6, boxShadow: RING }}>
          {named ? (
            <span className={`pointer-events-auto absolute flex max-w-44 items-center whitespace-nowrap bg-black/75 pl-2 text-[12px] leading-5 text-white ${viewport.panY + box.top * viewport.zoom > 32 ? '-left-0.5 bottom-[calc(100%+3px)] rounded-[4px]' : 'left-0 top-0 rounded-br-[6px] rounded-tl-[4px]'}`}>
              <span className="truncate">{name}</span>
              {onLeave ? <button aria-label={COPY.leave(name)} className="focus-ring grid h-6 w-6 shrink-0 place-items-center rounded-inner hover:bg-white/20" onClick={() => onLeave(name)} title={COPY.leave(name)} type="button"><X aria-hidden="true" className="h-3 w-3" /></button> : <span className="w-2" />}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** Where the lens stands: beside the photo at the nearer side, else at the edge of the canvas that is farther from the place. */
export function lensPlace(box: AskLiveBox, photo: { readonly width: number }, { panX, panY, zoom }: { readonly panX: number; readonly panY: number; readonly zoom: number }, canvas: { readonly width: number; readonly height: number }, height: number, width = LENS): { readonly left: number; readonly top: number; readonly line: { readonly left: number; readonly width: number; readonly top: number } | null } {
  const from = panX + box.left * zoom, to = from + box.width * zoom, middle = panY + (box.top + box.height / 2) * zoom, end = panX + photo.width * zoom;
  const top = Math.max(GAP, Math.min(canvas.height - height - GAP, middle - height / 2)), isLeft = from - panX < end - to, roomLeft = panX - GAP - width >= 8, roomRight = end + GAP + width <= canvas.width - 8;
  if (roomLeft && (isLeft || !roomRight)) return { left: panX - GAP - width, top, line: { left: panX - GAP, width: Math.max(0, from - panX + GAP - 3), top: middle - 1 } };
  if (roomRight) return { left: end + GAP, top, line: { left: to + 3, width: Math.max(0, end + GAP - to - 3), top: middle - 1 } };
  return { left: from + to > canvas.width ? 12 : canvas.width - width - 12, top, line: null };
}

/** One thing the person should look at, close, beside its place. Beside the photo it lies on the canvas itself; over the photo it has ground of its own. */
export function AskFaceLens({ bottom, documentId, doubt, goes, isPointing, onFine, onMend }: { /** Its place is lit. */ readonly isPointing: boolean; /** What Fix It sends and costs. */ readonly goes: string | null; readonly documentId: string | null; readonly doubt: AskFaceDoubt; /** What the bar takes below. */ readonly bottom: number; readonly onFine: () => void; readonly onMend: () => void }) {
  const viewport = useEditorStore(state => state.viewport), size = useEditorStore(state => state.canvasSize), photo = useEditorStore(state => (state.document?.id === documentId ? state.document : null)), ref = useRef<HTMLElement>(null), [height, setHeight] = useState(300);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return undefined;
    const lens = ref.current, watch = new ResizeObserver(() => setHeight(lens.offsetHeight));
    watch.observe(lens);
    return () => watch.disconnect();
  }, [documentId]);
  if (!photo) return null;
  const canvas = { width: size.width, height: size.height - bottom }, place = (width: number) => lensPlace(doubt.box ?? { left: 0, top: 0, width: photo.width, height: photo.height }, photo, viewport, canvas, height, width);
  const isShort = canvas.height < SHORT, width = isShort ? Math.min(SHORT_WIDTH, canvas.width - 24) : [300, 256, LENS].find(one => place(one).line !== null) ?? 256, { left, line, top: middle } = place(width), isBeside = line !== null;
  const least = left + width > canvas.width - CORNER ? UNDER_CORNER : isShort ? 8 : GAP, top = Math.max(least, middle);
  return <>
    {line && doubt.box && isPointing ? <div aria-hidden="true" className="pointer-events-none absolute z-[8] h-0.5" style={{ background: 'var(--ask)', left: line.left, width: line.width, top: line.top }} /> : null}
    <section aria-label={doubt.why} className={`mo-reveal absolute z-[9] flex flex-col gap-2.5 ${isBeside ? 'text-on-canvas-strong' : 'rounded-panel bg-panel p-3 text-primary shadow-xl'} overflow-hidden`} data-ask-face-doubt="true" ref={ref} style={{ left, top, width, maxHeight: Math.max(0, canvas.height - (isShort ? 4 : GAP) - least) }}>
      <AskDoubt from={doubt.from} goes={goes} isFirst isShort={isShort} near={doubt.box ? <LookCloser bottom={bottom} box={doubt.box} /> : undefined} onFine={onFine} onMend={onMend} why={doubt.why}>
        {doubt.before && doubt.picture ? <div className="flex min-h-0 flex-col gap-2 overflow-hidden">{[doubt.before, doubt.picture].map((load, at) => (
          <figure className="relative" key={`${doubt.why} ${String(at)}`}><AskLivePictureView className="max-h-[150px] w-full rounded-inner bg-inset object-cover" edge={640} label={at === 0 ? COPY.before : COPY.now} load={load} /><AskFaceCaption>{at === 0 ? COPY.before : COPY.now}</AskFaceCaption></figure>
        ))}</div> : doubt.picture ? <AskLivePictureView className="max-h-[220px] min-h-0 w-full rounded-inner bg-inset object-cover" edge={640} key={doubt.why} label={doubt.why} load={doubt.picture} /> : null}
      </AskDoubt>
    </section>
  </>;
}
