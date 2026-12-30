import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';

import type { AskFaceDoubt, AskFaceNew } from '@/lib/automation/askFace/askFace';
import type { AskLivePicture, AskLiveTile } from '@/lib/automation/askLive/askLiveEvents';
import { isList } from '@/lib/automation/programBox/manyNames';
import { AskLivePictureView } from '@/ui/canvas/ask-live-lazy/AskLivePictureView';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';

import { ASK_FACE_COPY as COPY } from './askFaceCopy';

const asked: (() => Promise<void>)[] = [], others: (() => Promise<void>)[] = [];
let isMaking = false;
async function makeWaiting(): Promise<void> {
  if (isMaking) return;
  isMaking = true;
  for (let next = asked.shift() ?? others.shift(); next; next = asked.shift() ?? others.shift()) await next();
  isMaking = false;
}
const FileName = ({ name }: { readonly name: string }) => <span className="block h-full bg-inset p-1.5 text-[11px] leading-[14px] text-secondary [overflow-wrap:anywhere]">{name}</span>;
/** One picture after the other: first what a person is asked about, then the rest. One that is out of view again by its turn is never read: three hundred whole photos would stand before the pair a person waits for. */
function inTurn(load: AskLivePicture, isWanted: () => boolean, isAsked: boolean): Promise<ImageBitmap> {
  return new Promise((resolve, reject) => {
    (isAsked ? asked : others).push(() => isWanted() ? load().then(resolve, reject) : Promise.resolve(reject(new Error('Out of view.'))));
    void makeWaiting();
  });
}
function InTurn({ className, isAsked, label, load, name }: { readonly className: string; readonly isAsked: boolean; readonly label: string; readonly load: AskLivePicture; /** Stands there when there is no picture to be had. */ readonly name: string }) {
  const isThere = useRef(true), [isBroken, setBroken] = useState(false);
  useEffect(() => { isThere.current = true; return () => { isThere.current = false; }; }, []);
  if (isBroken) return <FileName name={name} />;
  return <AskLivePictureView className={className} label={label} load={() => inTurn(load, () => isThere.current, isAsked).catch((error: unknown) => { if (isThere.current) setBroken(true); throw error; })} />;
}
/** Its picture is made when the tile comes near, and let go when it is far: three hundred at once would fill the memory. */
function WhenNear({ box, picture, ...rest }: { readonly box: string; /** Another word for another picture. */ readonly picture: string } & Parameters<typeof InTurn>[0]) {
  const ref = useRef<HTMLSpanElement>(null), [isNear, setNear] = useState(false);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') { setNear(true); return undefined; }
    const watch = new IntersectionObserver(entries => setNear(entries.at(-1)!.isIntersecting), { rootMargin: '300px' });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return <span className={box} ref={ref}>{isNear ? <InTurn key={picture} {...rest} /> : null}</span>;
}

export function AskFaceCaption({ children }: { readonly children: string }) {
  return <figcaption aria-hidden="true" className="absolute left-1.5 top-1.5 rounded-[4px] bg-black/60 px-1.5 text-[11px] leading-[14px] text-white">{children}</figcaption>;
}

/** The files as a light table over the canvas: what waits is dim, what is in hand is lit, what is done has a tick. In doubt stands first, large, before and now; then the smaller lot of what was changed and what was not. */
export function AskFaceTable({ bottom, doubts, fresh, isOver, left, onAnswer, onTakeBack, sources, tiles: given }: {
  /** The chosen files. */ readonly tiles: readonly AskLiveTile[]; /** New ones that stand in no chosen file's place: they come first. */ readonly fresh: readonly AskFaceNew[]; readonly sources: ReadonlyMap<string, AskLivePicture>; /** Only those still to be answered. */ readonly doubts: readonly AskFaceDoubt[];
  /** Files the person leaves out. */ readonly left: ReadonlySet<string>; readonly onAnswer: (index: number, isFine: boolean) => void; /** A file that was left out comes along again. */ readonly onTakeBack: (name: string) => void; /** Room for the bar. */ readonly bottom: number; /** Nothing is in hand: it is done, or waits for the person. */ readonly isOver: boolean;
}) {
  const tiles: readonly AskLiveTile[] = [...fresh.map((one) => ({ ...one, is: 'made' as const })), ...given], inHand = useRef<HTMLLIElement>(null), /** The last one read: a program may read all of them before it gives anything back. */ hand = isOver ? undefined : tiles.filter(({ is }) => is === 'read').at(-1)?.name, few = tiles.length <= 3, asked = new Set(doubts.map(({ name }) => name));
  const scroll = useRef<HTMLDivElement>(null), hasDoubts = doubts.length > 0;
  useEffect(() => { inHand.current?.scrollIntoView?.({ block: 'nearest' }); }, [hand]);
  // What a person has to look at now stands at the top.
  useEffect(() => { if ((hasDoubts || isOver) && scroll.current) scroll.current.scrollTop = 0; }, [hasDoubts, isOver]);
  // A list of colors or prices that pictures were made by was used: nothing had to be done with it.
  const made = tiles.filter(({ is }) => is === 'made'), untouched = tiles.filter(({ is, name }) => is !== 'made' && (!isList(name) || made.some((one) => isList(one.name)))), isMixed = isOver && !few && made.length > 0 && untouched.length > 0;
  const lots = isMixed ? [{ name: COPY.untouched(untouched.length), of: untouched }, { name: COPY.changed(made.length), of: made }].sort((one, other) => one.of.length - other.of.length) : [{ name: '', of: isOver && made.length ? tiles.filter((one) => made.includes(one) || untouched.includes(one)) : tiles }];
  return (
    <div className="absolute inset-0 z-[8] bg-canvas" data-ask-face-table={tiles.length} style={{ paddingBottom: bottom }}>
    <div className="h-full overflow-y-auto px-6 py-5" ref={scroll}>
      {hasDoubts ? (
        <section aria-label={COPY.look(doubts.length)} className="mb-5 flex flex-col gap-3">
          <p className="text-[15px] leading-[22px] text-on-canvas">{COPY.look(doubts.length)}</p>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
            {doubts.map((doubt, index) => {
              const name = doubt.name ?? '', given = sources.get(name), made = doubt.picture ?? tiles.find(tile => tile.name === name)?.picture;
              return (
                <li className="flex flex-col gap-2 rounded-panel bg-panel p-2.5 text-[13px] leading-[18px] text-primary" key={`${name} ${String(index)}`}>
                  <div className="grid grid-cols-2 gap-1">
                    {[given, made].map((load, at) => load ? <figure className="relative" key={at}><WhenNear box="block aspect-square w-full overflow-hidden rounded-inner bg-inset" className="h-full w-full object-contain" isAsked label={at === 0 ? COPY.before : COPY.now} load={load} name={name} picture="asked" /><AskFaceCaption>{at === 0 ? COPY.before : COPY.now}</AskFaceCaption></figure> : null)}
                  </div>
                  <p className="flex-1 [overflow-wrap:anywhere]">{doubt.why} <span className="text-secondary">{name}</span></p>
                  <div className="flex gap-2"><button className={BUTTON_SECONDARY} data-ask-face-first={index === 0 || undefined} onClick={() => onAnswer(index, true)} type="button">{COPY.fine}</button>{doubt.name === undefined ? null : <button className={BUTTON_SECONDARY} onClick={() => onAnswer(index, false)} type="button">{COPY.leaveOut}</button>}</div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {lots.map(lot => (
        <section className={few ? 'h-full' : 'mb-5'} key={lot.name}>
          {lot.name === '' ? null : <p className="mb-3 text-[15px] leading-[22px] text-on-canvas">{lot.name}</p>}
          <ul aria-label={lot.name || COPY.yourFiles} className={few ? 'mx-auto grid h-full max-w-5xl auto-cols-fr grid-flow-col items-center gap-4' : 'grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2'}>
            {lot.of.map(({ is, name, picture }) => {
              const load = picture ?? sources.get(name), isOut = left.has(name);
              return (
                <li aria-label={(isOver && is !== 'made') || (is === 'read' && name !== hand) ? name : `${name}, ${isOut ? COPY.leaveOut : COPY.tile[is]}`} className={few ? 'flex min-w-0 flex-col gap-2' : 'min-w-0'} data-ask-live-tile={is} key={name} ref={name === hand ? inHand : undefined} title={name}>
                  <span className="relative block aspect-square overflow-hidden rounded" style={name === hand ? { boxShadow: '0 0 0 2px var(--door)' } : undefined}>
                    {load ? <WhenNear box="absolute inset-0" className={`h-full w-full object-contain transition-opacity duration-150 motion-reduce:transition-none ${(is === 'waiting' && !isOver) || isOut ? 'opacity-35' : ''}`} isAsked={false} label="" load={load} name={name} picture={picture ? 'made' : 'given'} /> : <FileName name={name} />}
                    {is === 'made' && !few && !isOut && !asked.has(name) ? <span className="mo-light absolute bottom-1 right-1 grid h-4 w-4 place-items-center rounded-full bg-black text-white"><Check aria-hidden="true" className="h-2.5 w-2.5" strokeWidth={3} /></span> : null}
                  </span>
                  {few ? <span className="text-center text-[12px] leading-4 text-on-canvas"><span className="block truncate">{name}</span>{isOver && is !== 'made' ? COPY.notChanged : null}</span> : null}
                  {isOut ? <button className={`${BUTTON_SECONDARY} mt-1 w-full`} onClick={() => onTakeBack(name)} type="button">{COPY.takeBack}</button> : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
    </div>
  );
}
