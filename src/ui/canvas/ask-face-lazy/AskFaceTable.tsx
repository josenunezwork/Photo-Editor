import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check } from 'lucide-react';

import type { AskFaceDoubt, AskFaceNew, AskFaceNow } from '@/lib/automation/askFace/askFace';
import type { AskLivePicture, AskLiveTile } from '@/lib/automation/askLive/askLiveEvents';
import { isList } from '@/lib/automation/programBox/manyNames';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';

import { ASK_FACE_COPY as COPY } from './askFaceCopy';
import { SHEET_COPY, sheetNames } from './sheetCopy';
import { SHEET_GAP, SHEET_NAME, sheetGrid } from './sheetGrid';
import { SheetOpened } from './SheetOpened';
import { SheetPair, useIsNear } from './SheetPicture';

export function AskFaceCaption({ children }: { readonly children: string }) {
  return <figcaption aria-hidden="true" className="absolute left-1.5 top-1.5 rounded-[4px] bg-black/60 px-1.5 text-[11px] leading-[14px] text-white">{children}</figcaption>;
}

/** The bar says a line or two, by turns: the photos do not jump with it. */
const HEAD = 116, /** “Edit by Hand” and Jobs stand there. */ FOOT = 48;
type TileState = 'own' | 'waiting' | 'read' | 'made' | 'left' | 'doubt' | 'same';
const DIM: ReadonlySet<TileState> = new Set(['waiting']);
/** The screen's pixels for one picture, in steps, so that a window being drawn larger does not read every photo again. */
const edgeFor = (cell: number): number => { const pixels = cell * Math.min(2, globalThis.devicePixelRatio || 1); return pixels <= 320 ? 320 : pixels <= 640 ? 640 : 1_280; };

const SheetTile = memo(function SheetTile({ edge, given, isChosen, made, name, onFix, onLeave, onOpen, onTakeBack, showsGiven, state, title }: { readonly edge: number; readonly given: AskLivePicture | undefined; readonly made: AskLivePicture | undefined; readonly name: string; readonly title: string; readonly state: TileState; readonly showsGiven: boolean; /** The one that Tab comes to. */ readonly isChosen: boolean; readonly onOpen: (name: string) => void; readonly onTakeBack: (name: string) => void; /** What a person can do about this one photo, in doubt or not. */ readonly onLeave: ((name: string) => void) | undefined; readonly onFix: ((name: string) => void) | undefined }) {
  const [box, isNear] = useIsNear<HTMLSpanElement>(), isLit = state === 'read' || state === 'doubt';
  return (
    <li className="group relative min-w-0" data-ask-live-tile={state} title={name}>
      <button aria-label={SHEET_COPY.open(name, state === 'own' ? '' : SHEET_COPY.is[state])} className="focus-ring block w-full rounded-[4px]" data-ask-sheet-tile={name} onClick={() => onOpen(name)} tabIndex={isChosen ? 0 : -1} type="button">
        <span className="relative block aspect-square overflow-hidden rounded-[4px]" ref={box} style={isLit ? { boxShadow: '0 0 0 2px var(--ask)' } : undefined}>
          <span className={`absolute inset-0 transition-opacity duration-300 motion-reduce:transition-none ${DIM.has(state) ? 'opacity-40' : ''}`}>{isNear ? <SheetPair edge={edge} given={given} made={made} name={name} showsGiven={showsGiven || state === 'left'} /> : null}</span>
        </span>
        <span className="flex items-center justify-center gap-1.5 overflow-hidden text-[13px] leading-5 text-on-canvas" style={{ height: SHEET_NAME, paddingBottom: 8 }}>
          {state === 'made' ? <Check aria-hidden="true" className="h-3 w-3 shrink-0" strokeWidth={2.5} /> : null}
          <span className={`truncate ${state === 'waiting' ? 'opacity-75' : ''}`}>{state === 'read' ? SHEET_COPY.working(title) : title}</span>
          {state === 'doubt' ? <span className="shrink-0 font-medium">· {SHEET_COPY.lookAt}</span> : state === 'same' || state === 'left' ? <span className="shrink-0 opacity-75">· {SHEET_COPY.is[state]}</span> : null}
        </span>
      </button>
      {state === 'left' ? <button className={`${BUTTON_SECONDARY} absolute left-1/2 -translate-x-1/2 !bg-panel !text-primary shadow-lg`} onClick={() => onTakeBack(name)} style={{ bottom: SHEET_NAME + 12 }} type="button">{COPY.takeBack}</button>
        : onLeave || onFix ? <div className="invisible absolute inset-x-0 flex flex-wrap justify-center gap-2 px-2 group-hover:visible group-has-[:focus-visible]:visible [&>button]:!bg-panel [&>button]:!text-primary [&>button]:shadow-lg" data-ask-tile-acts="true" style={{ bottom: SHEET_NAME + 12 }}>
          {onLeave ? <button aria-label={`${COPY.leaveOut}: ${title}`} className={BUTTON_SECONDARY} onClick={() => onLeave(name)} type="button">{COPY.leaveOut}</button> : null}
          {onFix ? <button aria-label={`${SHEET_COPY.fixThis}: ${title}`} className={BUTTON_SECONDARY} onClick={() => onFix(name)} type="button">{SHEET_COPY.fixThis}</button> : null}
        </div> : null}
    </li>
  );
});

/**
 * The chosen photos as one sheet: each changes in its place. Before the press their own photos, then dim is what waits, ringed what is in
 * hand, and lit with a tick what is done. One in doubt comes forward by itself (SheetOpened).
 */
export function AskFaceTable({ canLeave, doubts, fresh, isShown, left, mendGoes, names, onAnswer, onLeave, onMend, onTakeBack, phase, showsBefore, sources, tiles: live, top }: {
  /** All the chosen files, in their order. */ readonly names: readonly string[]; /** What the work has said of them so far. */ readonly tiles: readonly AskLiveTile[]; /** New ones that stand in no chosen file's place: they come first. */ readonly fresh: readonly AskFaceNew[]; readonly sources: ReadonlyMap<string, AskLivePicture>;
  /** Only those still to be answered. */ readonly doubts: readonly AskFaceDoubt[]; /** Files the person leaves out. */ readonly left: ReadonlySet<string>; /** Fine, or left out. */ readonly onAnswer: (doubt: AskFaceDoubt, isFine: boolean) => void; readonly onMend: (doubt: AskFaceDoubt) => void; /** What “Fix It” sends, to whom and for how much; null where it cannot be made again alone. */ readonly mendGoes: (doubt: AskFaceDoubt) => string | null; /** A file that was left out comes along again. */ readonly onTakeBack: (name: string) => void;
  /** Whether Keep would still take it. */ readonly canLeave: (name: string) => boolean; readonly onLeave: (name: string) => void; /** A finished result lies there, and nothing is asked about it. */ readonly isShown: boolean;
  readonly phase: AskFaceNow['phase']; /** Every photo as it was. */ readonly showsBefore: boolean; /** Room for the bar. */ readonly top: number;
}) {
  const scroll = useRef<HTMLDivElement>(null), [size, setSize] = useState({ width: 0, height: 0 }), [opened, setOpened] = useState<string | null>(null), [chosen, setChosen] = useState<string | null>(null), offered = useRef(new Set<AskFaceDoubt>()), goesBackTo = useRef<string | null>(null), /** Made again by a press here: the first thing to see when it is done. */ mended = useRef<string | null>(null), /** The one they say what is wrong with. */ [fixing, setFixing] = useState<string | null>(null);
  const isOver = phase === 'done' || phase === 'plans', isCalm = phase === 'say' || phase === 'ended' || phase === 'asks';
  const all = useMemo(() => { const said = new Map(live.map(one => [one.name, one])); return [...fresh.map((one): AskLiveTile => ({ ...one, is: 'made' })), ...names.map((name): AskLiveTile => said.get(name) ?? { name, is: 'waiting' })]; }, [fresh, live, names]), titles = useMemo(() => sheetNames(all.map(({ name }) => name)), [all]);
  /** The last one read: a program may read all of them before it gives anything back. */
  const hand = phase === 'works' ? live.filter(({ is }) => is === 'read').at(-1)?.name : undefined, hasBegun = live.some(({ is }) => is !== 'waiting'), made = all.filter(({ is }) => is === 'made'), /** A list of colors or prices that pictures were made by was used: nothing had to be done with it. */ isUsed = (name: string): boolean => made.length === 0 || (isList(name) && !made.some(one => isList(one.name))), doubted = new Set(doubts.map(({ name }) => name)), inWork = new Set(live.map(({ name }) => name));
  /** Of very many the first three are done first, and the others wait for a yes. */
  const isThree = (phase === 'works' || phase === 'plans') && live.length > 0 && live.length < names.length;
  const stateOf = ({ is, name }: AskLiveTile): TileState => (left.has(name) ? 'left' : doubted.has(name) && isOver ? 'doubt' : is === 'made' ? 'made' : name === hand ? 'read' : isCalm ? 'own' : isThree && !inWork.has(name) ? 'waiting' : isOver ? (isUsed(name) || (phase === 'plans' && !isThree) ? 'own' : 'same') : hasBegun ? 'waiting' : 'own');
  const lots = isThree ? [{ name: phase === 'plans' ? SHEET_COPY.threeDone : SHEET_COPY.three, of: all.filter(({ name }) => inWork.has(name) || !names.includes(name)) }, { name: (phase === 'plans' ? SHEET_COPY.rest : SHEET_COPY.restLater)(names.length - live.length), of: all.filter(({ name }) => !inWork.has(name) && names.includes(name)) }] : [{ name: '', of: all }];
  const hasSheet = opened === null || !all.some(({ name }) => name === opened), grid = sheetGrid(all.length, Math.max(0, size.width - 128), size.height), edge = edgeFor(grid.cell);

  useLayoutEffect(() => {
    const at = scroll.current;
    if (!at || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(() => setSize({ width: at.clientWidth, height: at.clientHeight }));
    watch.observe(at);
    return () => watch.disconnect();
  }, [hasSheet]);
  const tileOf = useCallback((name: string): HTMLElement | undefined => [...scroll.current?.querySelectorAll<HTMLElement>('[data-ask-sheet-tile]') ?? []].find(one => one.dataset.askSheetTile === name), []);
  useEffect(() => { if (hand !== undefined) tileOf(hand)?.scrollIntoView?.({ block: 'nearest' }); }, [hand, tileOf]);
  // While it works all of them are in sight again.
  useEffect(() => { if (phase === 'works') { offered.current.clear(); setOpened(null); setFixing(null); } }, [phase]);
  // What a person has to look at comes forward once; afterwards they go where they like.
  useEffect(() => {
    if (!isOver) return;
    const again = mended.current;
    mended.current = null;
    if (again !== null && opened === null) { for (const one of doubts) offered.current.add(one); setChosen(again); setOpened(again); return; }
    const next = doubts.find(one => one.name !== undefined && !offered.current.has(one));
    if (!next || opened !== null) return;
    for (const one of doubts) offered.current.add(one);
    setOpened(next.name!);
  }, [doubts, isOver, opened]);
  useEffect(() => { if (opened === null && goesBackTo.current !== null) { tileOf(goesBackTo.current)?.focus(); goesBackTo.current = null; } }, [opened, tileOf]);

  const open = useCallback((name: string) => { setChosen(name); setOpened(name); }, []), back = () => { setFixing(null); goesBackTo.current = opened; setChosen(opened); setOpened(null); };
  const takeBack = useCallback((name: string) => { onTakeBack(name); setChosen(name); tileOf(name)?.focus(); }, [onTakeBack, tileOf]);
  const leave = useCallback((name: string) => { onLeave(name); setChosen(name); tileOf(name)?.focus(); }, [onLeave, tileOf]), fix = useCallback((name: string) => { setChosen(name); setFixing(name); setOpened(name); }, []);
  const mend = (doubt: AskFaceDoubt): void => { mended.current = doubt.name ?? null; onMend(doubt); };
  const canDo = (one: AskLiveTile): boolean => one.is === 'made' && !left.has(one.name), leaves = (one: AskLiveTile): boolean => canDo(one) && canLeave(one.name), fixes = (one: AskLiveTile): boolean => isShown && canDo(one) && names.includes(one.name);
  const answer = (doubt: AskFaceDoubt, isFine: boolean): void => {
    const rest = doubts.filter(one => one !== doubt && one.name !== undefined && (isFine || one.name !== doubt.name)), next = rest.find(({ name }) => name === doubt.name) ?? rest[0];
    onAnswer(doubt, isFine);
    if (opened !== null) { if (next) setOpened(next.name!); else back(); }
  };
  const move = (by: number): void => { const at = all.findIndex(({ name }) => name === opened), next = all[(at + by + all.length) % all.length]; if (next) { setFixing(null); setOpened(next.name); } };
  const keys = (event: KeyboardEvent): void => {
    const name = (event.target as HTMLElement).dataset.askSheetTile, order = lots.flatMap(({ of }) => of.map(one => one.name)), at = name === undefined ? -1 : order.indexOf(name), by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -grid.columns, ArrowDown: grid.columns, Home: -at, End: order.length - 1 - at }[event.key];
    if (at < 0 || by === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const next = order[at + by];
    if (next !== undefined) { setChosen(next); tileOf(next)?.focus(); }
  };
  const tabStop = chosen !== null && titles.has(chosen) ? chosen : all[0]?.name, current = all.find(({ name }) => name === opened), named = doubts.filter(({ name }) => name !== undefined), doubt = named.find(({ name }) => name === opened), general = doubts.filter(({ name }) => name === undefined || !titles.has(name));
  const showsGiven = (name: string): boolean => showsBefore && sources.has(name);
  return (
    <div className="absolute inset-0 z-[8] flex flex-col bg-canvas" data-ask-face-table={all.length} style={{ paddingTop: Math.max(top, HEAD), paddingBottom: FOOT }}>
      {general.length > 0 ? <div className="shrink-0 px-16 max-[1100px]:px-6" data-ask-sheet-general="true">{general.map(one => <p className="mb-4 flex items-center gap-3 text-[15px] leading-[22px] text-on-canvas-strong" key={one.why}><span className="min-w-0 [overflow-wrap:anywhere]">{one.why}</span><button className={BUTTON_SECONDARY} onClick={() => onAnswer(one, true)} type="button">{COPY.fine}</button></p>)}</div> : null}
      <div className="min-h-0 flex-1">
      {current && isOver ? (
        <SheetOpened doubt={doubt} doubtAt={doubt && named.length > 1 ? SHEET_COPY.of(named.indexOf(doubt) + 1, named.length) : ''} given={sources.get(current.name)} goes={doubt ? mendGoes(doubt) : null} made={current.picture} name={current.name} onAnswer={answer} onBack={back} isFixing={fixing === current.name} isLeft={left.has(current.name)} onFix={fixes(current) ? isOn => setFixing(isOn ? current.name : null) : undefined} onLeave={leaves(current) ? () => onLeave(current.name) : undefined} onTakeBack={() => onTakeBack(current.name)} wouldGo={fixing === current.name ? mendGoes({ name: current.name, why: '' }) : null} onMend={mend} onMove={move} showsGiven={showsBefore || left.has(current.name)} title={titles.get(current.name)!}>
          <ul aria-label={SHEET_COPY.others} className="grid max-h-[184px] grid-cols-[repeat(auto-fill,88px)] gap-2 overflow-y-auto p-0.5">{all.filter(one => one !== current).map(one => <SmallTile given={sources.get(one.name)} isLit={stateOf(one) === 'doubt'} key={one.name} made={one.picture} name={one.name} onOpen={open} showsGiven={showsGiven(one.name) || left.has(one.name)} title={titles.get(one.name)!} />)}</ul>
        </SheetOpened>
      ) : current ? (
        <SheetOpened doubt={undefined} doubtAt="" given={sources.get(current.name)} goes={null} made={current.picture} name={current.name} onAnswer={answer} onBack={back} onMend={onMend} onMove={move} showsGiven={showsBefore} title={titles.get(current.name)!}>{null}</SheetOpened>
      ) : (
        <div className="h-full overflow-y-auto px-16 pt-0.5" onKeyDown={keys} ref={scroll}>
          {lots.map(lot => (
            <section aria-label={lot.name || SHEET_COPY.tiles} key={lot.name}>
              {lot.name === '' ? null : <p className="mb-3 text-[15px] leading-[22px] text-on-canvas">{lot.name}</p>}
              <ul aria-label={lot.name || SHEET_COPY.tiles} className="grid justify-center" style={{ columnGap: SHEET_GAP, rowGap: 2, gridTemplateColumns: `repeat(${String(grid.columns)}, ${size.width === 0 ? 'minmax(0, 1fr)' : `${String(grid.cell)}px`})` }}>
                {lot.of.map(one => <SheetTile edge={edge} given={sources.get(one.name)} isChosen={one.name === tabStop} key={one.name} made={one.picture} name={one.name} onOpen={open} onFix={fixes(one) ? fix : undefined} onLeave={leaves(one) ? leave : undefined} onTakeBack={takeBack} showsGiven={showsGiven(one.name)} state={stateOf(one)} title={titles.get(one.name)!} />)}
              </ul>
            </section>
          ))}
        </div>
      )}
      </div>
    </div>
  );
}

const SmallTile = memo(function SmallTile({ given, isLit, made, name, onOpen, showsGiven, title }: { readonly given: AskLivePicture | undefined; readonly isLit: boolean; readonly made: AskLivePicture | undefined; readonly name: string; readonly onOpen: (name: string) => void; readonly showsGiven: boolean; readonly title: string }) {
  const [box, isNear] = useIsNear<HTMLLIElement>();
  return <li ref={box}><button aria-label={isLit ? SHEET_COPY.open(name, SHEET_COPY.is.doubt) : name} className="focus-ring relative block h-[88px] w-[88px] overflow-hidden rounded-[4px] bg-inset" onClick={() => onOpen(name)} style={isLit ? { boxShadow: '0 0 0 2px var(--ask)' } : undefined} title={title} type="button">{isNear ? <SheetPair edge={176} given={given} made={made} name={title} showsGiven={showsGiven} /> : null}</button></li>;
});
