import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Aperture } from 'lucide-react';

import { useBackgroundBlurRequests } from '@/lib/shell/backgroundBlurState';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { PhotoSheetFooter, PhotoSheetSlider, PhotoSheetTrouble, useFocusOnWhatWorks } from '@/ui/dialogs/PhotoSheetParts';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { Dialog } from '@/ui/primitives';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { ClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';

import type { BlurSettings } from './backgroundBlur.worker';
import { BACKGROUND_BLUR_COPY as COPY } from './backgroundBlurCopy';
import { openBlurOnPhoto, type BlurOnPhoto } from './blurOnPhoto';
import { GroundLineOverlay } from './GroundLineOverlay';
import { findWhatStaysSharp, showWhatStaysSharp, type StaysSharp } from './whatStaysSharp';

/** 0 to 100, as the sliders have them. `ground` is how far the line lies above the lower edge, null while the person has not moved it. */
interface Values { readonly blur: number; readonly ground: number | null }
const START: Values = { blur: 50, ground: null };
/** Work that is over sooner is not spoken of, or the line would flicker under a moving slider. */
const SPOKEN_OF_MS = 250;

function BackgroundBlurSheet({ sharp, values, onChange, onClose, onSharp }: Readonly<{
  sharp: StaysSharp; values: Values; onChange: (values: Values) => void; onClose: () => void; /** Shows on the photo what stays sharp. */ onSharp: () => void;
}>) {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions(), surfaceStyle = usePhotoSheetOverPanels(true), firstRef = useRef<HTMLSpanElement>(null);
  const [photo, setPhoto] = useState<BlurOnPhoto | null>(null);
  /** The settings whose blur is there in the photo's own size. */
  const [ready, setReady] = useState<BlurSettings | null>(null);
  const [showsBefore, setShowsBefore] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [notice, setNotice] = useState<HeldClampNotice | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    if (actions) void openBlurOnPhoto(actions, sharp.selection, stop.signal, { onReady: setReady, onTrouble: setTrouble }).then((opened) => {
      if (stop.signal.aborted) return;
      if (typeof opened === 'string') setTrouble(opened); else setPhoto(opened);
    });
    return () => stop.abort();
  }, [actions, sharp]);

  const found = photo?.line == null ? 0 : (1 - photo.line) * 100, ground = values.ground ?? found, { blur } = values;
  const settings = useMemo((): BlurSettings => ({ amount: blur / 100, line: ground > 0 ? 1 - ground / 100 : null }), [blur, ground]);
  useEffect(() => photo?.draw(settings), [photo, settings]);
  useEffect(() => photo?.show(!showsBefore), [photo, showsBefore]);

  const isReady = photo !== null && trouble === null, canKeep = isReady && blur > 0 && ready === settings, isWorking = isReady && blur > 0 && ready !== settings;
  const [saysWorking, setSaysWorking] = useState(false);
  useEffect(() => {
    if (!isWorking) { setSaysWorking(false); return undefined; }
    const later = window.setTimeout(() => setSaysWorking(true), SPOKEN_OF_MS);
    return () => window.clearTimeout(later);
  }, [isWorking]);
  useFocusOnWhatWorks(photo !== null || trouble !== null, firstRef);
  const change = (next: Partial<Values>) => { setShowsBefore(false); onChange({ ...values, ...next }); };
  const keep = () => {
    const reason = photo ? photo.keep() : COPY.changed;
    if (reason) setTrouble(reason); else onClose();
  };
  const row = { isOff: !isReady, onNotice: setNotice, waiting: trouble ?? COPY.looking };

  return <>
    {isReady && ground > 0 && !showsBefore ? <GroundLineOverlay line={1 - ground / 100} middle={photo.middle} onChange={(line) => change({ ground: (1 - line) * 100 })} /> : null}
    <Dialog
      footer={<PhotoSheetFooter canKeep={canKeep} copy={COPY} onBefore={setShowsBefore} onCancel={onClose} onKeep={keep} showsBefore={showsBefore} />}
      icon={Aperture} initialFocusRef={firstRef} onOpenChange={(next) => { if (!next) onClose(); }} open overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceClassName="!z-[51]" surfaceStyle={surfaceStyle} surfaceWidthClass="w-[min(372px,calc(100vw-24px))]" title={COPY.title} tone="tool">
      <div aria-busy={(!photo && !trouble) || isWorking} className="flex flex-col gap-4">
        <PhotoSheetSlider {...row} label={COPY.blur} note="" onChange={(next) => change({ blur: next })} start={START.blur} thumbRef={firstRef} value={blur} />
        <PhotoSheetSlider {...row} isBusy={!photo || saysWorking} label={COPY.ground} note={trouble ? '' : !photo ? COPY.looking : saysWorking ? COPY.working : ground > 0 ? COPY.hasGround : COPY.noGround} onChange={(next) => change({ ground: next })}
          start={Math.round(found)} value={ground} />
        <div className="flex flex-col items-start gap-1.5">
          {sharp.doubt?.kind === 'unsure' ? <p className="text-[12px] leading-4 text-secondary">{COPY.unsure}</p> : null}
          <button className={BUTTON_SECONDARY} onClick={onSharp} type="button">{COPY.change}</button>
        </div>
        <ClampNotice text={heldClampText(notice, { [COPY.blur]: blur, [COPY.ground]: Math.round(ground) })} />
        <PhotoSheetTrouble copy={COPY} onCompareOff={() => { setTrouble(null); photo?.show(true); }} trouble={trouble} />
      </div>
    </Dialog>
  </>;
}

/** Filter ▸ Background Blur…: first what stays sharp is found, then its window opens beside the photo. */
export function BackgroundBlur() {
  const { requests } = useBackgroundBlurRequests();
  const [sharp, setSharp] = useState<StaysSharp | null>(null);
  const [values, setValues] = useState(START);
  const turn = useRef(0);
  /** Ends with the window, or once the person shows by hand what stays sharp: the question for the object finder goes with it. */
  const looking = useRef<AbortController | null>(null);

  /** Lets the window leave the photo first, then waits for an answer; one that comes after the next question counts for nothing. */
  const askFor = useCallback((answer: () => Promise<StaysSharp | null>) => {
    turn.current += 1;
    const mine = turn.current;
    setSharp(null);
    return window.setTimeout(() => { void answer().then((next) => {
      if (mine !== turn.current) return;
      if (!next) looking.current?.abort();
      setSharp(next);
    }); });
  }, []);
  const look = useCallback((): number => {
    looking.current?.abort();
    const { signal } = looking.current = new AbortController();
    setValues(START);
    return askFor(() => findWhatStaysSharp({ lookAgain: () => { if (!signal.aborted) look(); }, signal }));
  }, [askFor]);
  useEffect(() => {
    const start = look();
    return () => { window.clearTimeout(start); looking.current?.abort(); };
  }, [look, requests]);

  return sharp ? <BackgroundBlurSheet onChange={setValues} onClose={() => { looking.current?.abort(); setSharp(null); }} onSharp={() => { looking.current?.abort(); askFor(async () => await showWhatStaysSharp(sharp) ?? sharp); }} sharp={sharp} values={values} /> : null;
}
