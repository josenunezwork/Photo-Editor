import { useMemo } from 'react';
import { X } from 'lucide-react';

import type { AskFaceDoubt } from '@/lib/automation/askFace/askFace';
import type { AskLiveBox, AskLivePlace } from '@/lib/automation/askLive/askLiveEvents';
import { useEditorStore } from '@/state/editorStore';
import { AskLivePictureView } from '@/ui/canvas/ask-live-lazy/AskLivePictureView';
import { boxOfLayer } from '@/ui/canvas/ask-live-lazy/AskLivePlaces';
import { BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';

import { ASK_FACE_COPY as COPY } from './askFaceCopy';
import { AskFaceCaption } from './AskFaceTable';

const RING = '0 0 0 2px var(--door), 0 0 0 3px rgb(0 0 0 / 45%)', LENS = 208, GAP = 16;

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
export function lensPlace(box: AskLiveBox, photo: { readonly width: number }, { panX, panY, zoom }: { readonly panX: number; readonly panY: number; readonly zoom: number }, canvas: { readonly width: number; readonly height: number }, height: number): { readonly left: number; readonly top: number; readonly line: { readonly left: number; readonly width: number; readonly top: number } | null } {
  const from = panX + box.left * zoom, to = from + box.width * zoom, middle = panY + (box.top + box.height / 2) * zoom, end = panX + photo.width * zoom;
  const top = Math.max(GAP, Math.min(canvas.height - height - GAP, middle - height / 2)), isLeft = from - panX < end - to, roomLeft = panX - GAP - LENS >= 8, roomRight = end + GAP + LENS <= canvas.width - 8;
  if (roomLeft && (isLeft || !roomRight)) return { left: panX - GAP - LENS, top, line: { left: panX - GAP, width: Math.max(0, from - panX + GAP - 3), top: middle - 1 } };
  if (roomRight) return { left: end + GAP, top, line: { left: to + 3, width: Math.max(0, end + GAP - to - 3), top: middle - 1 } };
  return { left: from + to > canvas.width ? 12 : canvas.width - LENS - 12, top, line: null };
}

/** One thing the person should look at, close, beside its place. */
export function AskFaceLens({ bottom, costs, documentId, doubt, onFine, onMend }: { /** What the mend goes by, and what it can cost at most. */ readonly costs?: string | undefined; readonly documentId: string | null; readonly doubt: AskFaceDoubt; /** What the bar takes below. */ readonly bottom: number; readonly onFine: () => void; readonly onMend: () => void }) {
  const viewport = useEditorStore(state => state.viewport), size = useEditorStore(state => state.canvasSize), photo = useEditorStore(state => (state.document?.id === documentId ? state.document : null));
  if (!photo) return null;
  const height = (doubt.before ? 396 : doubt.picture ? 340 : 112) + (costs === undefined ? 0 : 40), at = doubt.box ? lensPlace(doubt.box, photo, viewport, { width: size.width, height: size.height - bottom }, height) : { left: size.width - LENS - 12, top: GAP, line: null };
  return <>
    {at.line ? <div aria-hidden="true" className="pointer-events-none absolute z-[8] h-0.5" style={{ background: 'var(--door)', left: at.line.left, width: at.line.width, top: at.line.top }} /> : null}
    <section aria-label={doubt.why} className="mo-reveal absolute z-[9] flex flex-col gap-2 rounded-panel bg-panel p-2.5 text-[13px] leading-[18px] text-primary shadow-xl" data-ask-face-doubt="true" style={{ left: at.left, top: at.top, width: LENS }}>
      <p className="max-h-40 overflow-y-auto px-0.5 [overflow-wrap:anywhere]">{doubt.why}</p>
      {doubt.before && doubt.picture ? [doubt.before, doubt.picture].map((load, at) => (
        <figure className="relative" key={`${doubt.why} ${String(at)}`}><AskLivePictureView className="max-h-[126px] w-full rounded-inner bg-inset object-cover" label={at === 0 ? COPY.before : COPY.now} load={load} /><AskFaceCaption>{at === 0 ? COPY.before : COPY.now}</AskFaceCaption></figure>
      )) : doubt.picture ? <AskLivePictureView className="max-h-[260px] w-full rounded-inner bg-inset object-contain" key={doubt.why} label={`${COPY.before}, ${COPY.now}`} load={doubt.picture} /> : null}
      {costs === undefined ? null : <p className="numeric px-0.5 text-[12px] leading-4 text-secondary">{COPY.mend}: {costs}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={BUTTON_PRIMARY} data-ask-face-first="true" onClick={onFine} type="button">{COPY.fine}</button>
        <button className={BUTTON_SECONDARY} onClick={onMend} type="button">{doubt.mendUsd ? COPY.mendFor(doubt.mendUsd) : COPY.mend}</button>
      </div>
    </section>
  </>;
}
