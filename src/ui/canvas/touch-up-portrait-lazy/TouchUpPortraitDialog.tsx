import { useCallback, useEffect, useRef, useState } from 'react';
import { UserRound } from 'lucide-react';

import { TOUCH_UPS } from '@/lib/repairChoices';
import { closeTouchUpPortrait, useTouchUpPortraitDialog } from '@/lib/shell/touchUpPortraitState';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { PhotoSheetFooter, PhotoSheetSlider, PhotoSheetTrouble, useFocusOnWhatWorks } from '@/ui/dialogs/PhotoSheetParts';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { Dialog } from '@/ui/primitives';
import { BUTTON_GHOST } from '@/ui/primitives/buttonStyles';
import { ClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';

import { PortraitCanvasOverlay } from './PortraitCanvasOverlay';
import { spotAt, type Spot } from './portraitSpots';
import { LINE_REACH } from './portraitTones';
import { readPortrait, type Portrait } from './readPortrait';
import { createTouchUpLayers, healSpots, pictureOfTones, type Amounts, type TouchUpId, type TouchUpLayers, type TouchUpPicture } from './touchUpLayers';
import { TOUCH_UP_PORTRAIT_COPY as COPY } from './touchUpPortraitCopy';

/** A spot is gone, shine and shade only half: without any a face looks flat. */
const START: Amounts = { spots: 100, shine: 50, eyes: 50 };

/** What was clicked and drawn on the photo so far. */
interface Marks { readonly spots: readonly Spot[]; readonly leftOut: ReadonlySet<string>; readonly lines: readonly (readonly Point[])[] }
const NO_MARKS: Marks = { spots: [], leftOut: new Set(), lines: [] };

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

  // The photo is read once, when the window opens.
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
  useEffect(() => (portrait ? lay('eyes', async () => { const shade = await portrait.eyes(lines); return shade && pictureOfTones(shade); }) : undefined), [lay, lines, portrait]);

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
  const isReady = portrait !== null && trouble === null, canKeep = isReady && making === 0 && Boolean(layers.current?.has(amounts));
  // The same lines from the start, so that the window keeps its height when the photo has been read.
  const notes: Record<TouchUpId, string> = { spots: portrait ? COPY.spots(spots.length - leftOut.size) : COPY.looking, shine: !portrait || portrait.shine ? '' : COPY.noShine, eyes: COPY.lines(lines.length) };

  /** Nothing for its slider to do. */
  const isIdle: Record<TouchUpId, boolean> = { spots: spots.length === leftOut.size, shine: !portrait?.shine, eyes: !lines.length };
  useFocusOnWhatWorks(portrait !== null || trouble !== null, firstRef);

  return <>
    {isReady ? <PortraitCanvasOverlay leftOut={leftOut} lines={lines} lineReach={LINE_REACH * portrait.marks.look.face * portrait.marks.look.step} onLine={(line) => mark({ lines: [...lines, line] })} onPress={press} spots={spots} /> : null}
    <Dialog
      footer={<PhotoSheetFooter canKeep={canKeep} copy={COPY} onBefore={setShowsBefore} onCancel={closeTouchUpPortrait} onKeep={keep} showsBefore={showsBefore} />}
      icon={UserRound} initialFocusRef={firstRef} onOpenChange={(next) => { if (!next) closeTouchUpPortrait(); }} open overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceClassName="!z-[51]" surfaceStyle={surfaceStyle} surfaceWidthClass="w-[min(372px,calc(100vw-24px))]" title={COPY.title} tone="tool">
      <div aria-busy={!isReady && !trouble} className="flex flex-col gap-4">
        {TOUCH_UPS.map((id) => <PhotoSheetSlider isBusy={!portrait && id === 'spots'} isOff={!isReady || isIdle[id]} key={id} label={COPY.names[id]} note={trouble ? '' : notes[id]}
          onChange={(amount) => { setShowsBefore(false); setAmounts({ ...amounts, [id]: amount }); }} onNotice={setNotice} start={START[id]} thumbRef={id === 'spots' ? firstRef : undefined}
          value={amounts[id]} waiting={isReady ? notes[id] || COPY.noShine : trouble ?? COPY.looking}>
          {id === 'eyes' && lines.length ? <button className={BUTTON_GHOST} onClick={() => mark({ lines: [] })} type="button">{COPY.clear}</button> : null}
        </PhotoSheetSlider>)}
        <ClampNotice text={heldClampText(notice, Object.fromEntries(TOUCH_UPS.map((id) => [COPY.names[id], amounts[id]])))} />
        <PhotoSheetTrouble copy={COPY} onCompareOff={() => { setTrouble(null); setLaid((count) => count + 1); }} trouble={trouble} />
      </div>
    </Dialog>
  </>;
}

export function TouchUpPortraitDialog() {
  return useTouchUpPortraitDialog((state) => state.open) ? <TouchUpPortraitSheet /> : null;
}
