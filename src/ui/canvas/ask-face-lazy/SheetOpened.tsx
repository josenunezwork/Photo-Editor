import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';

import type { AskFaceDoubt } from '@/lib/automation/askFace/askFace';
import type { AskLivePicture } from '@/lib/automation/askLive/askLiveEvents';
import { BUTTON_ASK, BUTTON_ICON, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';

import { ASK_FACE_COPY as COPY } from './askFaceCopy';
import { ASK_SENDS, AskDoubt } from './AskParts';
import { SHEET_COPY } from './sheetCopy';
import { SheetPair, SheetPicture } from './SheetPicture';

const LARGE = 1_600, CLOSE = 800;

/** One photo of the sheet, large. With a doubt: the place on it, the same place close before and now, and the three answers. */
export function SheetOpened({ children, doubt, doubtAt, given, goes, isFixing = false, isLeft = false, made, name, onAnswer, onBack, onFix, onLeave, onMend, onMove, onTakeBack, showsGiven, title, wouldGo = null }: {
  readonly name: string; readonly title: string; readonly given: AskLivePicture | undefined; readonly made: AskLivePicture | undefined; readonly showsGiven: boolean;
  /** The first one still to be answered about it. */ readonly doubt: AskFaceDoubt | undefined; /** “1 of 3”, when there are more. */ readonly doubtAt: string; /** What Fix It sends and costs; null where it cannot. */ readonly goes: string | null;
  readonly onAnswer: (doubt: AskFaceDoubt, isFine: boolean) => void; readonly onMend: (doubt: AskFaceDoubt) => void; readonly onBack: () => void; readonly onMove: (by: 1 | -1) => void; /** The others, small. */ readonly children: ReactNode;
  /** They say themselves what is wrong with it. */ readonly isFixing?: boolean; readonly isLeft?: boolean; readonly onFix?: ((isOn: boolean) => void) | undefined; readonly onLeave?: (() => void) | undefined; readonly onTakeBack?: () => void; /** What their own words would send; null where it cannot be made again alone. */ readonly wouldGo?: string | null;
}) {
  const root = useRef<HTMLElement>(null), on = doubt?.on, closeUp = doubt?.before && doubt.picture ? [doubt.before, doubt.picture] as const : null;
  useEffect(() => { (root.current?.querySelector<HTMLElement>('[data-ask-face-first]') ?? root.current)?.focus({ preventScroll: true }); }, [doubt, isFixing, isLeft, name]);
  const keys = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); if (isFixing) onFix?.(false); else onBack(); }
    // In their own words the arrows move the caret.
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    if (event.metaKey || event.ctrlKey || event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault(); onMove(event.key === 'ArrowLeft' ? -1 : 1);
  };
  const way = <div className="flex items-center gap-1"><button className={BUTTON_SECONDARY} onClick={onBack} type="button">{SHEET_COPY.all}</button><button aria-label={SHEET_COPY.previous} className={BUTTON_ICON} onClick={() => onMove(-1)} title={SHEET_COPY.previous} type="button"><ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" /></button><button aria-label={SHEET_COPY.next} className={BUTTON_ICON} onClick={() => onMove(1)} title={SHEET_COPY.next} type="button"><ArrowRight aria-hidden="true" className="h-3.5 w-3.5" /></button><p className="min-w-0 truncate pl-2 text-[13px] leading-[18px] text-on-canvas" title={name}>{title}{doubt && doubtAt !== '' ? <span className="numeric opacity-75"> · {doubtAt}</span> : null}</p>
    {isFixing ? null : <div className="ml-auto flex shrink-0 gap-2">{isLeft ? <button className={BUTTON_SECONDARY} onClick={onTakeBack} type="button">{COPY.takeBack}</button> : doubt ? null : <>{onLeave ? <button className={BUTTON_SECONDARY} onClick={onLeave} type="button">{COPY.leaveOut}</button> : null}{onFix ? <button className={BUTTON_SECONDARY} onClick={() => onFix(true)} type="button">{SHEET_COPY.fixThis}</button> : null}</>}</div>}</div>;
  const large = <figure aria-label={`${title}, ${showsGiven ? COPY.before : COPY.now}`} className="relative min-h-0 flex-1 self-stretch overflow-hidden rounded-[4px]" role="img">
    <SheetPair edge={LARGE} given={given} key={name} made={made} name={name} showsGiven={showsGiven} stands={doubt ? 'top' : 'middle'} turn="asked" />
    {on && !showsGiven ? <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" data-ask-doubt-place="true" preserveAspectRatio="xMinYMin" viewBox={`0 0 ${String(on.width)} ${String(on.height)}`}>
      {(['rgb(0 0 0 / 45%)', 'var(--door)'] as const).map((stroke, at) => <rect fill="none" height={on.box.height} key={stroke} rx={on.width / 150} stroke={stroke} strokeWidth={at === 0 ? 4 : 2} vectorEffect="non-scaling-stroke" width={on.box.width} x={on.box.left} y={on.box.top} />)}
    </svg> : null}
  </figure>;
  return (
    <section aria-label={title} className="flex h-full flex-col gap-4 px-16 text-on-canvas outline-none max-[1100px]:px-6" data-ask-sheet-opened={name} onKeyDown={keys} ref={root} tabIndex={-1}>
      {way}
      {isFixing && onFix ? <div className="flex min-h-0 flex-1 gap-12 max-[1100px]:gap-6">
        <div className="flex min-w-0 flex-1">{large}</div>
        <OwnWords goes={wouldGo} key={name} onBack={() => onFix(false)} onMend={why => onMend({ name, why })} />
      </div> : doubt ? <div className="flex min-h-0 flex-1 gap-12 max-[1100px]:gap-6">
        <div className="flex min-w-0 flex-1">{large}</div>
        {/* Only the words and the close views scroll, and the small ones give way first: the answers stay in sight with their line over them, however short the window is. */}
        <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-hidden p-0.5 text-on-canvas-strong">
          <AskDoubt from={doubt.from} goes={goes} isFirst key={doubt.why} onFine={() => onAnswer(doubt, true)} onLeave={() => onAnswer(doubt, false)} onMend={() => onMend(doubt)} why={doubt.why}>
            {closeUp ? <div className="order-first grid w-full shrink-0 grid-cols-2 gap-4">{closeUp.map((load, at) => { const when = at === 0 ? COPY.before : COPY.now; return <figure className="flex min-w-0 flex-col gap-1.5" key={when}><div className="aspect-[7/5] max-h-[28vh] w-full overflow-hidden rounded-[4px] bg-inset"><SheetPicture className="!object-cover" edge={CLOSE} key={`${doubt.why} ${when}`} label={SHEET_COPY.close(when)} load={load} name={name} turn="asked" /></div><figcaption aria-hidden="true" className="text-[12px] leading-4 opacity-75">{SHEET_COPY.close(when)}</figcaption></figure>; })}</div> : null}
          </AskDoubt>
          <div className="mt-auto flex min-h-0 shrink-[100] flex-col overflow-hidden">{children}</div>
        </div>
      </div> : large}
    </section>
  );
}

/** A fault that only the person sees: their words, then what goes to whom, right over the button that sends it. */
function OwnWords({ goes, onBack, onMend }: { readonly goes: string | null; readonly onBack: () => void; readonly onMend: (why: string) => void }) {
  const [words, setWords] = useState(''), why = words.trim(), send = (): void => { if (why !== '') onMend(why); };
  if (goes === null) return <div className="flex min-w-0 flex-1 flex-col items-start gap-3 text-on-canvas-strong"><p className="text-[20px] leading-[27px]" role="status">{SHEET_COPY.notAlone}</p><button className={BUTTON_SECONDARY} data-ask-face-first="true" onClick={onBack} type="button">{COPY.back}</button></div>;
  return <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-hidden p-0.5 text-on-canvas-strong">
    <label className="flex min-h-0 flex-col gap-2 text-[20px] leading-[27px]">{SHEET_COPY.wrong}
      <textarea className="focus-ring min-h-9 w-full resize-none rounded bg-panel px-2.5 py-1.5 text-[15px] leading-[22px] text-primary" data-ask-face-first="true" maxLength={500} onChange={event => setWords(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!event.repeat) send(); } }} rows={3} value={words} /></label>
    <div className="flex shrink-0 flex-col gap-2" data-ask-sends="true">
      <p className={`${ASK_SENDS} numeric shrink-0`}><span className="font-medium">{COPY.mend}</span> {goes}</p>
      <div className="flex shrink-0 flex-wrap gap-2"><button className={why === '' ? BUTTON_SECONDARY : BUTTON_ASK} disabled={why === ''} onClick={send} type="button">{COPY.mend}</button><button className={`${BUTTON_SECONDARY} !bg-panel shadow`} onClick={onBack} type="button">{COPY.back}</button></div>
    </div>
  </div>;
}
