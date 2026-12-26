import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Eye, UserRound } from 'lucide-react';

import { closeTouchUpPortrait, useTouchUpPortraitDialog } from '@/lib/shell/touchUpPortraitState';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { useBeforePress } from '@/ui/hooks/useBeforePress';
import { Dialog, DraftNumberInput, Slider, Tooltip } from '@/ui/primitives';
import { BEFORE_COPY } from '@/ui/primitives/beforeCompare';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_GHOST, BUTTON_SECONDARY, BUTTON_TOGGLE } from '@/ui/primitives/buttonStyles';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS } from '@/ui/primitives/dialogLayout';

import { PortraitCanvasOverlay } from './PortraitCanvasOverlay';
import { spotAt, type Spot } from './portraitSpots';
import { LINE_REACH, tiredEyes } from './portraitTones';
import { readPortrait, type Portrait } from './readPortrait';
import { createTouchUpLayers, healSpots, pictureOfTones, TOUCH_UPS, type Amounts, type TouchUpId, type TouchUpLayers, type TouchUpPicture } from './touchUpLayers';
import { TOUCH_UP_PORTRAIT_COPY as COPY } from './touchUpPortraitCopy';

/** A spot is gone, shine and shade only half: without any a face looks flat. */
const START: Amounts = { spots: 100, shine: 50, eyes: 50 };

/** What was clicked and drawn on the photo so far. */
interface Marks { readonly spots: readonly Spot[]; readonly leftOut: ReadonlySet<string>; readonly lines: readonly (readonly Point[])[] }
const NO_MARKS: Marks = { spots: [], leftOut: new Set(), lines: [] };

function TouchUpRow({ id, amount, isOff, note, thumbRef, waiting, children, onChange, onNotice }: Readonly<{
  id: TouchUpId; amount: number; isOff: boolean; note: string; thumbRef?: Ref<HTMLSpanElement>; waiting: string; children?: ReactNode;
  onChange: (amount: number) => void; onNotice: (notice: HeldClampNotice | null) => void;
}>) {
  const label = COPY.names[id], change = (next: number) => { onNotice(null); onChange(Math.round(next)); };
  return <div className="flex flex-col gap-1.5" data-touch-up-row={id}>
    <div className="flex items-center justify-between gap-2">
      <span className="text-[12px] leading-4 text-primary">{label}</span>
      <DraftNumberInput aria-label={`${label} value`} disabled={isOff} flush label="" math max={100} min={0} onClamp={(typed, kept) => onNotice(heldClampNotice(label, typed, kept, '%'))}
        onCommit={change} step={1} unit="%" value={amount} variant="inline" />
    </div>
    <Slider defaultValue={START[id]} disabled={isOff} disabledTooltip={waiting} label={label} max={100} min={0} onChange={change} thumbRef={thumbRef} value={amount} valueText={`${amount.toString()}%`} />
    {note ? <div className="flex h-4 items-center justify-between gap-2 text-[12px] leading-4 text-secondary"><p aria-live="polite" role="status">{note}</p>{children}</div> : null}
  </div>;
}

function TouchUpPortraitSheet() {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions(), surfaceStyle = usePhotoSheetOverPanels(true), firstRef = useRef<HTMLSpanElement>(null), layers = useRef<TouchUpLayers | null>(null);
  const [portrait, setPortrait] = useState<Portrait | null>(null);
  const [past, setPast] = useState<readonly Marks[]>([NO_MARKS]);
  const [amounts, setAmounts] = useState(START);
  const [showsBefore, setShowsBefore] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [notice, setNotice] = useState<HeldClampNotice | null>(null);
  /** Grows with every picture that is ready to be shown; the ones still being made. */
  const [laid, setLaid] = useState(0), [making, setMaking] = useState(0);
  const { leftOut, lines, spots } = past.at(-1)!;

  useEffect(() => {
    const stop = new AbortController();
    void readPortrait(stop.signal).then((read) => {
      const { resourceBridge } = useEditorStore.getState();
      if (stop.signal.aborted) return;
      if (typeof read === 'string' || !actions || !resourceBridge) { setTrouble(typeof read === 'string' ? read : COPY.unread); return; }
      layers.current = createTouchUpLayers(actions, read.photo, resourceBridge, setTrouble);
      setPortrait(read);
      setPast([{ ...NO_MARKS, spots: read.spots }]);
    });
    return () => { stop.abort(); layers.current?.letGo(); layers.current = null; };
    // The photo is read once, when the window opens.
  }, [actions]);

  /** Makes a picture and lays it down; the function it returns gives it up. */
  const lay = useCallback((id: TouchUpId, make: (signal: AbortSignal) => TouchUpPicture | null | Promise<TouchUpPicture | null>) => {
    const stop = new AbortController(), { signal } = stop;
    const work = async () => {
      const picture = await make(signal);
      if (!signal.aborted && await layers.current?.lay(id, picture, signal)) setLaid((count) => count + 1);
    };
    setMaking((count) => count + 1);
    void work().catch(() => { if (!signal.aborted) setTrouble(COPY.failed); }).finally(() => setMaking((count) => count - 1));
    return () => stop.abort();
  }, []);
  useEffect(() => (portrait ? lay('shine', () => portrait.shine && pictureOfTones(portrait.shine)) : undefined), [lay, portrait]);
  useEffect(() => (portrait ? lay('spots', (signal) => healSpots(portrait.pixels, spots.filter(({ id }) => !leftOut.has(id)), signal)) : undefined), [lay, leftOut, portrait, spots]);
  useEffect(() => (portrait ? lay('eyes', () => { const shade = tiredEyes(portrait.marks.look, lines); return shade && pictureOfTones(shade); }) : undefined), [lay, lines, portrait]);

  useEffect(() => {
    if (!laid) return undefined;
    const frame = requestAnimationFrame(() => layers.current?.show(showsBefore ? null : amounts));
    return () => cancelAnimationFrame(frame);
  }, [amounts, laid, showsBefore]);

  const mark = (next: Partial<Marks>) => { setShowsBefore(false); setPast([...past, { leftOut, lines, spots, ...next }]); };
  const press = (at: Point, spot: Spot | null) => {
    if (!portrait) return;
    if (!spot) { mark({ spots: [...spots, spotAt(portrait.marks, at)] }); return; }
    const next = new Set(leftOut);
    if (!next.delete(spot.id)) next.add(spot.id);
    mark({ leftOut: next });
  };
  useEffect(() => addCanvasKeyListener(window, 'keydown', (event) => {
    const isTyping = event.target instanceof HTMLInputElement;
    if (isTyping || event.key.toLowerCase() !== 'z' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    setPast((marks) => (marks.length > 1 ? marks.slice(0, -1) : marks));
  }, { capture: true }), []);

  const keep = () => {
    const reason = layers.current ? layers.current.keep(amounts) : COPY.changed;
    if (reason) setTrouble(reason); else closeTouchUpPortrait();
  };
  const isReady = portrait !== null && trouble === null, canKeep = isReady && making === 0 && Boolean(layers.current?.has(amounts)), waiting = trouble ?? COPY.looking;
  const beforePress = useBeforePress({ showing: showsBefore, onChange: setShowsBefore });
  // The same lines from the start, so that the window keeps its height when the photo has been read.
  const notes: Record<TouchUpId, string> = { spots: portrait ? COPY.spots(spots.length - leftOut.size) : COPY.looking, shine: !portrait || portrait.shine ? '' : COPY.noShine, eyes: COPY.lines(lines.length) };

  return <>
    {isReady ? <PortraitCanvasOverlay leftOut={leftOut} lineReach={LINE_REACH * portrait.marks.look.face * portrait.marks.look.step} onLine={(line) => mark({ lines: [...lines, line] })} onPress={press} spots={spots} /> : null}
    <Dialog
      footer={<>
        <Tooltip content={showsBefore ? BEFORE_COPY.backTip : BEFORE_COPY.tip} side="top">
          <button aria-disabled={!canKeep || undefined} aria-pressed={showsBefore} className={`${BUTTON_TOGGLE} mr-auto select-none`} type="button" {...(canKeep ? beforePress : {})}>
            <Eye aria-hidden="true" className="h-3.5 w-3.5" />{BEFORE_COPY.before}
          </button>
        </Tooltip>
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={closeTouchUpPortrait} type="button">{COPY.cancel}</button>
        <button className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}`} type="button" {...busyRefusal(!canKeep, keep)}>{COPY.keep}</button>
      </>}
      icon={UserRound} initialFocusRef={firstRef} onOpenChange={(next) => { if (!next) closeTouchUpPortrait(); }} open overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceClassName="!z-[51]" surfaceStyle={surfaceStyle} surfaceWidthClass="w-[min(372px,calc(100vw-24px))]" title={COPY.title} tone="tool">
      <div aria-busy={!isReady && !trouble} className="flex flex-col gap-4">
        {TOUCH_UPS.map((id) => <TouchUpRow amount={amounts[id]} id={id} isOff={!isReady || (id === 'shine' && !portrait.shine)} key={id} note={trouble ? '' : notes[id]}
          onChange={(amount) => { setShowsBefore(false); setAmounts({ ...amounts, [id]: amount }); }} onNotice={setNotice} thumbRef={id === 'spots' ? firstRef : undefined}
          waiting={isReady ? COPY.noShine : waiting}>
          {id === 'eyes' && lines.length ? <button className={BUTTON_GHOST} onClick={() => mark({ lines: [] })} type="button">{COPY.clear}</button> : null}
        </TouchUpRow>)}
        <ClampNotice text={heldClampText(notice, Object.fromEntries(TOUCH_UPS.map((id) => [COPY.names[id], amounts[id]])))} />
        {trouble ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-4 text-primary">
          <p role="alert">{trouble}</p>
          {trouble === COPY.occupied ? <button className={BUTTON_SECONDARY} type="button"
            onClick={() => { useEditorStore.getState().setCompareEffectsEnabled(false); setTrouble(null); setLaid((count) => count + 1); }}>{COPY.turnOffCompare}</button> : null}
        </div> : null}
      </div>
    </Dialog>
  </>;
}

export function TouchUpPortraitDialog() {
  return useTouchUpPortraitDialog((state) => state.open) ? <TouchUpPortraitSheet /> : null;
}
