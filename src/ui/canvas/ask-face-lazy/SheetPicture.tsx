import { useEffect, useRef, useState, type RefObject } from 'react';

import type { AskLivePicture } from '@/lib/automation/askLive/askLiveEvents';

/** What a person is asked about, then what was made, then how it was. */
export type PictureTurn = 'asked' | 'made' | 'given';
const waiting: Record<PictureTurn, (() => Promise<void>)[]> = { asked: [], made: [], given: [] };
let isMaking = false;
const nextWaiting = (): (() => Promise<void>) | undefined => waiting.asked.shift() ?? waiting.made.shift() ?? waiting.given.shift();
async function makeWaiting(): Promise<void> {
  if (isMaking) return;
  isMaking = true;
  for (let next = nextWaiting(); next; next = nextWaiting()) await next();
  isMaking = false;
}

/** One whole photo after the other, each drawn small and let go at once. One that is out of view again by its turn is never read: three hundred would stand before the one a person waits for. */
export function SheetPicture({ className = '', edge, label, load, name, onDrawn, turn }: { readonly className?: string; /** Its longest side, in pixels of the screen. */ readonly edge: number; /** Empty when the words beside it say the same. */ readonly label: string; readonly load: AskLivePicture; /** Stands there when there is no picture to be had. */ readonly name: string; readonly onDrawn?: () => void; readonly turn: PictureTurn }) {
  const ref = useRef<HTMLCanvasElement>(null), now = useRef({ edge, load, onDrawn, turn }), [isBroken, setBroken] = useState(false);
  useEffect(() => { now.current.onDrawn = onDrawn; });
  useEffect(() => {
    let isThere = true;
    waiting[now.current.turn].push(async () => {
      if (!isThere) return;
      const bitmap = await now.current.load().catch(() => null), canvas = ref.current;
      if (!isThere) { bitmap?.close(); return; }
      if (!bitmap) { setBroken(true); now.current.onDrawn?.(); return; }
      if (canvas) {
        const scale = Math.min(1, now.current.edge / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const at = canvas.getContext('2d');
        if (at) { at.imageSmoothingQuality = 'high'; at.drawImage(bitmap, 0, 0, canvas.width, canvas.height); }
      }
      bitmap.close();
      now.current.onDrawn?.();
    });
    void makeWaiting();
    return () => { isThere = false; };
  }, []);
  if (isBroken) return <SheetName name={name} />;
  return <canvas aria-hidden={label === '' || undefined} aria-label={label || undefined} className={`h-full w-full object-contain ${className}`} height={1} ref={ref} role={label === '' ? undefined : 'img'} width={1} />;
}

export const SheetName = ({ name }: { readonly name: string }) => <span className="grid h-full w-full place-items-center bg-inset p-3 text-center text-[13px] leading-[18px] text-secondary [overflow-wrap:anywhere]">{name}</span>;

/** A photo as it was and as it is, in one place. The old one passes into the new one once, when it is made before the person's eyes; after that only `showsGiven` turns it back. */
export function SheetPair({ edge, given, made, name, showsGiven, stands = 'middle', turn = 'made' }: { readonly stands?: 'top' | 'middle'; readonly edge: number; readonly given: AskLivePicture | undefined; readonly made: AskLivePicture | undefined; readonly name: string; readonly showsGiven: boolean; readonly turn?: PictureTurn }) {
  const wasGiven = useRef(made === undefined), [isDrawn, setDrawn] = useState(false), showsOld = given !== undefined && (made === undefined || showsGiven || (wasGiven.current && !isDrawn));
  useEffect(() => { if (made === undefined) { wasGiven.current = true; setDrawn(false); } }, [made]);
  if (!given && !made) return <SheetName name={name} />;
  const at = stands === 'top' ? 'object-left-top' : '', layer = 'absolute inset-0 motion-reduce:transition-none';
  return <>
    {made ? <span className={`${layer} ${wasGiven.current ? 'transition-opacity duration-500' : ''} ${isDrawn || !given ? '' : 'opacity-0'}`} style={showsOld && isDrawn ? { visibility: 'hidden' } : undefined}><SheetPicture className={at} edge={edge} key={`made ${String(edge)}`} label="" load={made} name={name} onDrawn={() => setDrawn(true)} turn={turn} /></span> : null}
    {given ? <span className={`${layer} ${made && wasGiven.current && !showsGiven ? 'transition-opacity duration-500' : ''} ${showsOld ? '' : 'opacity-0'}`}><SheetPicture className={at} edge={edge} key={`given ${String(edge)}`} label="" load={given} name={name} turn={made ? 'given' : turn} /></span> : null}
  </>;
}

/** Whether it is near what can be seen: what is far is let go, for three hundred at once would fill the memory. */
export function useIsNear<T extends Element>(): readonly [RefObject<T>, boolean] {
  const ref = useRef<T>(null), [isNear, setNear] = useState(false);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') { setNear(true); return undefined; }
    const watch = new IntersectionObserver(entries => setNear(entries.at(-1)!.isIntersecting), { rootMargin: '300px' });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return [ref, isNear];
}
