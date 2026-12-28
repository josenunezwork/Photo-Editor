import { useEffect, useRef, useState, type RefObject } from 'react';
import { History } from 'lucide-react';

import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { transferableRgbaBuffer } from '@/lib/pixelOps/rgbaImage';
import { REPAIR_AMOUNT } from '@/lib/repairChoices';
import { RESTORE_NAMES, hasRepairFor, isRepaired, usualSettings, type OldPhoto, type RestoreFault, type RestoreFaultId, type RestoreImage, type RestoreSettings } from '@/lib/restoreOldPhoto/restoreTypes';
import { closeRestoreOldPhoto, useRestoreOldPhotoDialog } from '@/lib/shell/restoreOldPhotoState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { graphicsCaughtUp } from '@/ui/canvas/hooks/graphicsCaughtUp';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { Dialog, Slider } from '@/ui/primitives';
import { BUSY_REFUSED_CLASS, busyRefusal } from '@/ui/primitives/busyRefusal';
import { CompareStageDivider } from '@/ui/primitives/compareSplitControls';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { SwitchFace } from '@/ui/primitives/Switch';
import { WaitBlock } from '@/ui/primitives/Waiting';

import { keepRestoredPhoto } from './keepRestoredPhoto';
import { cropMovesOnlyLayers, photoAsSeen, readSmall, readWhole, type SeenPhoto } from './photoAsSeen';
import { RestoreMarksOverlay } from './RestoreMarksOverlay';
import { RESTORE_OLD_PHOTO_COPY as COPY } from './restoreOldPhotoCopy';
import { createRestorePreview, type RestorePreview } from './restorePreview';
import { readOldPhotoInWorker } from './restoreWorkerHost';

/** The most room the photo takes in the window, and the long edge it is first shown with. */
const STAGE = { width: 636, height: 476 } as const;
const FIRST_LOOK_EDGE = 1280;
/** A photo whose tab has just come to the front cannot be read at once. */
const TRIES = 40, AGAIN_MS = 250;
const GONE_MS = 600;

type Reading =
  | { readonly kind: 'reading'; readonly share: number }
  | { readonly kind: 'read'; readonly photo: SeenPhoto; readonly old: OldPhoto }
  | { readonly kind: 'refused'; readonly reason: string };

/** Reads the open photo once, while the window is open. `onFirstLook` gets it small, long before the damage is known. */
function useReading(open: boolean, onFirstLook: (photo: RestoreImage) => void): Reading {
  const [reading, setReading] = useState<Reading>({ kind: 'reading', share: 0 });
  const show = useRef(onFirstLook);
  useEffect(() => {
    if (!open) return undefined;
    const stop = new AbortController(), { signal } = stop;
    const read = async (): Promise<Reading | null> => {
      const opened = useEditorStore.getState().document;
      if (!opened) return { kind: 'refused', reason: COPY.noPhoto };
      await awaitPendingFullResolutionUpgrade(opened.id);
      for (let tries = 0; tries < TRIES && !signal.aborted; tries += 1) {
        const { document } = useEditorStore.getState(), compositor = shopReadyPort()?.renderer(), photo = document && photoAsSeen(document);
        if (document && !photo) return { kind: 'refused', reason: COPY.noPhoto };
        if (photo && compositor) {
          await graphicsCaughtUp(compositor, signal);
          const small = await readSmall(compositor, photo, FIRST_LOOK_EDGE, signal);
          if (small && !signal.aborted) show.current(small);
          const pixels = small && await readWhole(compositor, photo, signal);
          if (signal.aborted) return null;
          if (pixels) {
            const buffer = transferableRgbaBuffer(pixels.data);
            const old = await readOldPhotoInWorker({ width: pixels.width, height: pixels.height, pixels: buffer, mayStraighten: cropMovesOnlyLayers(photo.document) }, signal,
              (share) => setReading({ kind: 'reading', share }));
            return old && { kind: 'read', photo, old };
          }
        }
        await new Promise((again) => { window.setTimeout(again, AGAIN_MS); });
      }
      return { kind: 'refused', reason: COPY.unread };
    };
    void read().catch((): Reading => ({ kind: 'refused', reason: COPY.unread })).then((done) => { if (done && !signal.aborted) setReading(done); });
    return () => stop.abort();
  }, [open]);
  return reading;
}

function paint(canvas: HTMLCanvasElement | null, { width, height, data }: RestoreImage): void {
  if (!canvas) return;
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
}

function FaultRow({ fault, canFill, settings, isBusy, onPoint, onChange }: Readonly<{
  fault: RestoreFault; canFill: boolean; settings: RestoreSettings; isBusy: boolean; onPoint: (id: RestoreFaultId | null) => void; onChange: (next: RestoreSettings) => void;
}>) {
  const { id } = fault, name = RESTORE_NAMES[id], isOn = settings.on[id], percent = Math.round(settings.strength[id] * 100);
  const detail = canFill ? COPY.details[id]?.(fault.count ?? 1) : COPY.tornUnfilled;
  return <li className="rounded-floating px-3 py-2 hover:bg-control-fill focus-within:bg-control-fill" data-restore-row={id}
    onBlur={() => onPoint(null)} onFocus={() => onPoint(id)} onPointerEnter={() => onPoint(id)} onPointerLeave={() => onPoint(null)}>
    {canFill ? <>
      <button aria-checked={isOn} className="focus-ring flex w-full items-center gap-3 rounded text-left aria-disabled:opacity-45" role="switch" type="button"
        {...busyRefusal(isBusy, () => onChange({ ...settings, on: { ...settings.on, [id]: !isOn } }))}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium leading-5 text-primary">{name}</span>
          {detail ? <span className="block truncate text-[12px] leading-4 text-secondary">{detail}</span> : null}
        </span>
        <SwitchFace on={isOn} />
      </button>
      {id === 'angle' || id === 'torn' ? null : <div className="mt-1 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <Slider ariaLabel={COPY.strength(name)} defaultValue={100} disabled={!isOn || isBusy} label={COPY.strength(name)} {...REPAIR_AMOUNT} step={1} value={percent} valueText={`${String(percent)}%`}
            onChange={(value) => onChange({ ...settings, strength: { ...settings.strength, [id]: value / 100 } })} />
        </div>
        <span className="numeric w-9 text-right text-[12px] text-secondary">{percent}%</span>
      </div>}
    </> : <div className="min-w-0">
      <span className="block truncate text-[13px] font-medium leading-5 text-primary">{name}</span>
      {detail ? <span className="block truncate text-[12px] leading-4 text-secondary">{detail}</span> : null}
    </div>}
  </li>;
}

function RestoreWindow({ open }: Readonly<{ open: boolean }>) {
  const beforeRef = useRef<HTMLCanvasElement>(null), afterRef = useRef<HTMLCanvasElement>(null), mainRef = useRef<HTMLButtonElement>(null), preview = useRef<RestorePreview | null>(null);
  const [shape, setShape] = useState<{ readonly width: number; readonly height: number } | null>(null);
  const reading = useReading(open, (photo) => { paint(beforeRef.current, photo); setShape(photo); });
  const [changed, setChanged] = useState<RestoreSettings | null>(null);
  const [pointed, setPointed] = useState<RestoreFaultId | null>(null);
  const [percent, setPercent] = useState(50);
  const [problem, setProblem] = useState<string | null>(null);
  const [keeping, setKeeping] = useState<{ readonly stop: AbortController; readonly share: number } | null>(null);
  const old = reading.kind === 'read' ? reading.old : null, faults = old?.faults ?? [], settings = changed ?? usualSettings(faults);
  const isClean = old !== null && !faults.some(({ isSure }) => isSure);
  const hasAnyRepair = old !== null && faults.some(({ id }) => hasRepairFor(old, id));
  const canKeep = keeping === null && old !== null && faults.some(({ id }) => isRepaired(settings, id) && hasRepairFor(old, id));
  const isOver = reading.kind === 'refused' || (old !== null && !hasAnyRepair);

  useEffect(() => {
    if (!open || !old?.faults.length) return undefined;
    try { preview.current = createRestorePreview(old); } catch { setProblem(COPY.unread); }
    return () => { preview.current?.dispose(); preview.current = null; };
  }, [old, open]);
  useEffect(() => {
    if (!open || !old?.faults.length) return undefined;
    const frame = requestAnimationFrame(() => {
      const drawn = preview.current?.draw(changed ?? usualSettings(old.faults));
      if (!drawn) return;
      paint(beforeRef.current, drawn.before);
      paint(afterRef.current, drawn.after);
      setShape(drawn.after);
    });
    return () => cancelAnimationFrame(frame);
  }, [changed, old, open]);

  const leave = () => { keeping?.stop.abort(); closeRestoreOldPhoto(); };
  const paintOver = () => { leave(); useEditorStore.getState().setActiveTool('heal'); };
  const keep = async (): Promise<boolean> => {
    if (reading.kind !== 'read') return false;
    if (shopReadyPort()?.editIsActive() || hasPendingRasterCommit()) { setProblem(COPY.busy); return false; }
    const stop = new AbortController();
    setProblem(null);
    setKeeping({ stop, share: 0 });
    const reason = await keepRestoredPhoto(reading.photo, reading.old, settings, stop.signal, (share) => setKeeping({ stop, share })).catch(() => COPY.failed);
    if (stop.signal.aborted) return false;
    setKeeping(null);
    if (reason) { setProblem(reason); return false; }
    closeRestoreOldPhoto();
    return true;
  };
  const keepAndHeal = () => { if (!canKeep) return; void keep().then((ok) => { if (ok) useEditorStore.getState().setActiveTool('heal'); }); };

  const scale = shape ? Math.min(STAGE.width / shape.width, STAGE.height / shape.height) : 0, size = shape && { width: Math.round(shape.width * scale), height: Math.round(shape.height * scale) };
  const sureFaults = faults.filter(({ isSure }) => isSure);
  const optionalFaults = faults.filter(({ isSure }) => !isSure);
  const readPercent = reading.kind === 'reading' && reading.share > 0 ? Math.min(99, Math.round(reading.share * 100)) : null;
  const renderRow = (fault: RestoreFault) => <FaultRow canFill={old !== null && hasRepairFor(old, fault.id)} fault={fault} isBusy={keeping !== null} key={fault.id} onChange={(next) => { setProblem(null); setChanged(next); }} onPoint={setPointed} settings={settings} />;
  const shown = old && size ? faults.find(({ id }) => id === pointed) : undefined;
  const share = keeping ? keeping.share : reading.kind === 'reading' ? reading.share : null;
  return <Dialog
    footer={<>
      <span aria-live="polite" className="mr-auto self-center text-[12px] leading-4 text-secondary">{problem ? <span className="text-danger" role="alert">{problem}</span> : keeping ? COPY.keeping : null}</span>
      {isOver ? null : <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={leave} type="button">{COPY.cancel}</button>}
      <button className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${BUSY_REFUSED_CLASS}`} key="main" ref={mainRef} type="button"
        {...busyRefusal(!isOver && !canKeep, () => { if (isOver) leave(); else void keep(); })}>{isOver ? COPY.close : COPY.keep}</button>
    </>}
    icon={History} initialFocusRef={mainRef as RefObject<HTMLElement>} onOpenChange={(next) => { if (!next) leave(); }} open={open} surfaceWidthClass={DIALOG_WIDTH_XL} title={COPY.title} tone="tool">
    <div className="flex flex-col gap-5 md:flex-row">
      <div className="grid shrink-0 place-items-center" style={{ width: STAGE.width, maxWidth: '100%', minHeight: STAGE.height }}>
        <div className="relative overflow-hidden rounded-[4px]" data-restore-stage="" style={size ?? { width: 0, height: 0 }}>
          <canvas className="absolute inset-0 h-full w-full" data-restore-canvas="before" ref={beforeRef} />
          <canvas className="absolute inset-0 h-full w-full" data-restore-canvas="after" ref={afterRef} style={{ clipPath: `inset(0 0 0 ${percent.toFixed(2)}%)`, visibility: faults.length ? 'visible' : 'hidden' }} />
          {shown && old && size ? <RestoreMarksOverlay fault={shown} height={size.height} isStraight={settings.on.angle} old={old} width={size.width} /> : null}
          {faults.length ? <CompareStageDivider after={COPY.after} before={COPY.before} label={COPY.divider} onChange={setPercent} percent={percent} /> : null}
        </div>
      </div>
      <div className="min-w-0 flex-1">
        {share !== null ? <span className={`mx-3 mb-3 block h-1 overflow-hidden rounded-full bg-control-track ${keeping || share > 0 ? '' : 'wait-quiet'}`}><ProgressFill percent={share * 100} /></span> : null}
        {reading.kind === 'reading' ? <div className="space-y-3 px-3">
          <p className="numeric text-[13px] leading-5 text-secondary">
            <span role="status">{COPY.looking}</span>
            {readPercent !== null ? <span aria-hidden="true">{` ${String(readPercent)}%`}</span> : null}
          </p>
          {[0, 1, 2].map((index) => <WaitBlock className="h-12" index={index} key={index} />)}
        </div> : null}
        {reading.kind === 'refused' ? <p className="px-3 text-[13px] leading-5 text-primary" role="alert">{reading.reason}</p> : null}
        {isClean ? <p className="px-3 text-[13px] font-medium leading-5 text-primary" role="status">{old.isDoubtful ? COPY.noneSure : COPY.noneNeeded}</p> : null}
        {isClean && old.isDoubtful ? <button className={`${DIALOG_CANCEL_BUTTON_CLASS} mx-3 mt-3 bg-button-fill`} disabled={keeping !== null} onClick={paintOver} type="button">{COPY.paintOver}</button> : null}
        {sureFaults.length ? <ul className="space-y-1">{sureFaults.map(renderRow)}</ul> : null}
        {!isClean && old?.hasManualFoldHint && isRepaired(settings, 'lines') ? <div className="mt-3 px-3">
          <p className="text-[12px] leading-4 text-secondary" role="status">{COPY.foldOnFace}</p>
          <button className={`${DIALOG_CANCEL_BUTTON_CLASS} mt-2 bg-button-fill`} disabled={!canKeep} onClick={keepAndHeal} type="button">{COPY.paintOver}</button>
        </div> : null}
        {optionalFaults.length ? <>
          <p className="mb-2 mt-3 px-3 text-[12px] leading-4 text-secondary">{COPY.tryAnyway}</p>
          <ul className="space-y-1">{optionalFaults.map(renderRow)}</ul>
        </> : null}
      </div>
    </div>
  </Dialog>;
}

export function RestoreOldPhotoDialog() {
  const open = useRestoreOldPhotoDialog((state) => state.open);
  const visit = useDialogVisit(open);
  const [gone, setGone] = useState(0);
  // A closed window lets go of the photo, once it has faded out.
  useEffect(() => {
    if (open) return undefined;
    const timer = window.setTimeout(() => setGone(visit), GONE_MS);
    return () => window.clearTimeout(timer);
  }, [open, visit]);
  return open || visit > gone ? <RestoreWindow key={visit} open={open} /> : null;
}
