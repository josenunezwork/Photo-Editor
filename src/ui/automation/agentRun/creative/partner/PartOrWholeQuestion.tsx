import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { ASK_CONTROL_CLASS } from './askCopy';
import type { AskPartOrWhole, PartOrWhole } from './partOrWhole';

const COPY = {
  question: (thing: string) => `Only the ${thing}, or everything shown on the photo? All of that would go.`,
  part: (thing: string) => `Only the ${thing.replace(/(?:^|\s)\p{Ll}/gu, letter => letter.toUpperCase())}`,
  whole: 'Everything Shown',
};
const SHOWN_EDGE = 640;

/** What would go, washed over the photo while the question stands. */
function PlaceShown({ place }: { readonly place: Selection }) {
  const canvas = useRef<HTMLCanvasElement>(null), viewport = useEditorStore(state => state.viewport), host = document.getElementById('canvas-workspace');
  const scale = Math.min(1, SHOWN_EDGE / Math.max(place.width, place.height)), width = Math.max(1, Math.round(place.width * scale)), height = Math.max(1, Math.round(place.height * scale));
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context || !canvas.current) return;
    const [red, green, blue] = (/(\d+)\D+(\d+)\D+(\d+)/u.exec(getComputedStyle(canvas.current).color)?.slice(1) ?? []).map(Number), wash = context.createImageData(width, height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (place.data[Math.floor((y + 0.5) / height * place.height) * place.width + Math.floor((x + 0.5) / width * place.width)]! >= 0.5) wash.data.set([red ?? 0, green ?? 0, blue ?? 0, 130], (y * width + x) * 4);
    }
    context.putImageData(wash, 0, 0);
  }, [height, place, width]);
  return host && createPortal(<canvas ref={canvas} aria-hidden="true" data-ask-place-shown="true" data-automation-workspace-host="true" width={width} height={height} className="pointer-events-none absolute left-0 top-0 z-[8] text-[var(--door)]"
    style={{ transformOrigin: '0 0', width: place.width, height: place.height, transform: `matrix(${viewport.zoom} 0 0 ${viewport.zoom} ${viewport.panX} ${viewport.panY})` }} />, host);
}

/** One question instead of a guess: "the sticker" was named, and the click found the whole mug. */
export function usePartOrWhole(thing: string | undefined): { readonly ask: AskPartOrWhole; readonly question: React.ReactNode } {
  const [open, setOpen] = useState<{ readonly place: Selection; readonly answer: (answer: PartOrWhole | null) => void } | null>(null);
  const ask = useCallback<AskPartOrWhole>((place, signal) => new Promise(resolve => {
    const answer = (said: PartOrWhole | null) => { signal.removeEventListener('abort', gone); setOpen(null); resolve(said); }, gone = () => answer(null);
    signal.addEventListener('abort', gone, { once: true });
    setOpen({ place, answer });
  }), []);
  const name = (thing ?? '').trim().replace(/^the /iu, '');
  return { ask, question: open && <div role="group" aria-label={COPY.question(name)} data-ask-part-or-whole="true" className="grid gap-2">
    <PlaceShown place={open.place} />
    <p role="status" className="text-[13px] leading-5 text-primary">{COPY.question(name)}</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" data-ask-part="true" className={ASK_CONTROL_CLASS} onClick={() => open.answer('part')}>{COPY.part(name)}</button>
      <button type="button" data-ask-whole="true" className={ASK_CONTROL_CLASS} onClick={() => open.answer('whole')}>{COPY.whole}</button>
    </div>
  </div> };
}
