import { forwardRef, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { MoreHorizontal } from 'lucide-react';

import type { RectShape } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { lockedCropRatioName, useCropSession } from '@/tools/cropSession';
import { Checkbox, Slider, Tooltip } from '@/ui/primitives';
import { BUTTON_CHIP, BUTTON_GHOST, BUTTON_ICON, BUTTON_ICON_TOGGLE, BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { clampNoticeText } from '@/ui/primitives/clampNotice';
import { leaveGhost } from '@/ui/primitives/motion';
import { CropGeometryInput } from './CropGeometryInput';
import { rotationAngleText } from '@/ui/canvas/photoReadoutText';
import { DrawHorizon } from '@/ui/icons/glyphs';
import { CropAngleInput } from './CropAngleInput';
import { cropActionStripCopy } from './cropActionStripCopy';

export interface CropPreviewCompletion {
  apply: () => boolean;
  focusGeometry?: () => boolean;
}

interface CropActionStripProps {
  /** React 18 reserves ref on the lazy wrapper, so the completion handle travels as a prop. */
  completionRef?: MutableRefObject<CropPreviewCompletion | null>;
  rect: RectShape;
  documentSize: { width: number; height: number };
  canvasFocusRef: MutableRefObject<HTMLElement | null>;
  onRectChange: (rect: RectShape, edge?: 'width' | 'height') => void;
  onApply: (rect: RectShape) => boolean;
  onCancel: () => boolean;
  angle?: number;
  tip?: number;
  constrain?: boolean;
  drawing?: boolean;
  onAngleChange?: (angle: number) => void;
  onTipChange?: (tip: number) => void;
  /** Clears both Straighten angle and any vertical perspective (`tip`). */
  onResetAngles?: () => void;
  onConstrainChange?: (constrain: boolean) => void;
  /** The straighten slider was picked up or let go. */
  onTurning?: (turning: boolean) => void;
  onDrawHorizon?: () => void;
  /** Brings back pixels cropped outside the canvas; omitted when nothing lies outside. */
  onRevealAll?: () => void;
  /**
   * `framed`: the box now lies round a scanned print. `upright`: vertical perspective was also set. `unsure`: the
   * photo's lines do not settle it, and the angle was left alone. Null: the crop changed meanwhile.
   */
  onAuto?: () => Promise<'framed' | 'turned' | 'upright' | 'level' | 'unsure' | null>;
  /** The box goes round the whole photo again; the angle stays. */
  onWholePhoto?: () => void;
  /** The tool is picked and there is no box yet: nothing shows, and the completion handle refuses. */
  idle?: boolean;
}

const DIVIDER = <span aria-hidden="true" className="h-4 w-px shrink-0 bg-hairline" />;
/** Below 45.5rem the full bar wraps (710 px plain, 723 px with Reveal All), so the slider and Reveal All move into More. */
const IN_WIDE_BAR = 'hidden [@container(min-width:45.5rem)]:inline-flex';
const IN_NARROW_MORE = '[@container(min-width:45.5rem)]:hidden';
/** Below 33rem the narrow bar with Horizon wraps (524 px), so Horizon moves into More too. */
const IN_MEDIUM_BAR = 'hidden [@container(min-width:33rem)]:inline-flex';
const IN_TINY_MORE = '[@container(min-width:33rem)]:hidden';
/** Shorter than one frame: development StrictMode runs every cleanup once at mount, before the bar was ever drawn. */
const DRAWN_MS = 16;

function StraightenSlider({ angle, className, onAngle, onReset, onStartStep, onTurning }: {
  angle: number;
  className: string;
  onAngle: (angle: number) => void;
  onReset: () => void;
  onStartStep: () => void;
  onTurning?: (turning: boolean) => void;
}) {
  return (
    <div
      className={className}
      onLostPointerCapture={() => onTurning?.(false)}
      onPointerCancelCapture={() => onTurning?.(false)}
      onPointerDownCapture={() => { onStartStep(); onTurning?.(true); }}
      onPointerUpCapture={() => onTurning?.(false)}
    >
      <Slider label={cropActionStripCopy.straighten} max={45} min={-45} onChange={value => onAngle(value * Math.PI / 180)} onThumbDoubleClick={onReset} origin={0} step={0.1} value={angle * 180 / Math.PI} valueText={rotationAngleText(angle)} />
    </div>
  );
}

function HorizonButton({ className, drawing, onClick }: { className: string; drawing: boolean; onClick: () => void }) {
  return (
    <Tooltip content={cropActionStripCopy.drawHint} side="bottom">
      <button
        aria-label={cropActionStripCopy.draw}
        aria-pressed={drawing}
        className={(drawing ? BUTTON_ICON_TOGGLE + ' px-2 text-[12px] font-medium' : BUTTON_SECONDARY + ' !px-2') + ' ' + className}
        onClick={onClick}
        type="button"
      >
        {cropActionStripCopy.drawShort}
      </button>
    </Tooltip>
  );
}

function RevealAllButton({ className, onClick }: { className: string; onClick: () => void }) {
  return (
    <Tooltip content={cropActionStripCopy.revealAllHint} side="bottom">
      <button className={BUTTON_SECONDARY + ' ' + className} onClick={onClick} type="button">{cropActionStripCopy.revealAll}</button>
    </Tooltip>
  );
}

/**
 * Rendered inside the bar, so its cleanup runs when the box ends or the tool changes, before React removes the bar.
 * The copy is of the strip's root: that root can be on its way out too, and a copy put inside it would go with it.
 */
function LeaveWithTheBox({ strip }: { strip: RefObject<HTMLDivElement> }) {
  useLayoutEffect(() => {
    const root = strip.current;
    const since = performance.now();
    return () => {
      if (!root?.isConnected || performance.now() - since < DRAWN_MS) return;
      // Motion must never break the removal: a failure only means no fade.
      try { leaveGhost(root); } catch { /* no fade */ }
    };
  }, [strip]);
  return null;
}

export const CropActionStrip = forwardRef<CropPreviewCompletion, CropActionStripProps>(function CropActionStrip({
  rect,
  documentSize,
  canvasFocusRef,
  completionRef,
  onRectChange,
  onApply,
  onCancel,
  angle = 0, tip = 0, constrain = true, drawing = false, onAngleChange, onTipChange, onResetAngles, onConstrainChange, onTurning, onDrawHorizon, onRevealAll, onAuto, onWholePhoto, idle = false,
}, forwardedCompletionRef) {
  const stripRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const focusedInPopoverRef = useRef<HTMLElement | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const showRulers = useEditorStore(state => state.showRulers);
  const [finishFields, setFinishFields] = useState(false);
  // Why a typed number became a different one; the next change replaces it.
  const [clampNote, setClampNote] = useState('');
  // Why a typed number was not taken at all; the field still shows it, and the next change replaces this.
  const [refusal, setRefusal] = useState('');
  const [refusedField, setRefusedField] = useState('');
  // A number typed since the last Enter: that Enter shows its frame, and the next one crops.
  const typedRef = useRef(false);
  const [frameSet, setFrameSet] = useState(false);
  const statusId = useId();
  const [analysing, setAnalysing] = useState(false);
  const [autoMessage, setAutoMessage] = useState('');
  // The button Auto's line ends in: the surer way where it left the angle alone, or the way back where it framed a print or tipped verticals.
  const [autoOffer, setAutoOffer] = useState<'horizon' | 'whole' | 'upright' | null>(null);
  // The Auto line describes one proposal for one crop: anything that replaces
  // the angle or ends the crop drops it, and a result still in flight then lands nowhere.
  const autoRunRef = useRef(0);
  const clearAutoMessage = () => {
    autoRunRef.current += 1;
    setAutoMessage('');
    setAutoOffer(null);
  };
  /** The next step replaces what the strip last said, or an old maximum would hide the horizon hint and Auto's answer. */
  const startStep = () => {
    clearAutoMessage();
    setClampNote('');
    setFrameSet(false);
  };
  // The standing hint is spoken once: a box that ends, or a photo that has just been cropped, does not repeat it.
  const [hintDue, setHintDue] = useState(true);
  const photoSize = [documentSize.width, documentSize.height].join();
  const [hintedSize, setHintedSize] = useState(photoSize);
  if (photoSize !== hintedSize) {
    setHintedSize(photoSize);
    setHintDue(false);
  }
  const [wasIdle, setWasIdle] = useState(idle);
  if (idle !== wasIdle) {
    setWasIdle(idle);
    if (idle) setHintDue(false);
    if (idle) {
      clearAutoMessage();
      setClampNote('');
      setRefusal('');
      setFrameSet(false);
      setMoreOpen(false);
    }
  }

  /** Enter in a number field just typed in: the frame is shown and the field stays in hand. False when it should crop. */
  const showTypedFrame = (field: HTMLElement) => {
    if (!typedRef.current || !(field instanceof HTMLInputElement) || field.type !== 'number'
      || !Number.isFinite(field.valueAsNumber) || field.valueAsNumber < Number(field.min)) return false;
    typedRef.current = false;
    setFrameSet(true);
    field.select();
    return true;
  };

  const applyPreview = (returnFocus: boolean) => {
    const strip = stripRef.current;
    if (!strip?.isConnected || idle) return false;
    const fields = Array.from(strip.querySelectorAll<HTMLInputElement>('input[type="number"]'));
    // X and Y are in More: closed, they hold no draft and the box has their values.
    const complete = fields.length >= 2 && fields.every((field) => (
      field.value.trim() !== '' && !field.validity.badInput && Number.isFinite(field.valueAsNumber)
    ));
    // A refused number is still in its field with its reason showing: Apply must not crop to the old box under it.
    if (fields.some((field) => field.valueAsNumber < Number(field.min))) return false;
    if (!complete) {
      setRefusal('');
      setFinishFields(true);
      return false;
    }
    const exited = onApply(rect);
    if (exited && returnFocus && canvasFocusRef.current?.isConnected) {
      canvasFocusRef.current.focus({ preventScroll: true });
    }
    return exited;
  };
  const cancelPreview = () => {
    if (!stripRef.current?.isConnected || idle) return;
    if (onCancel() && canvasFocusRef.current?.isConnected) {
      canvasFocusRef.current.focus({ preventScroll: true });
    }
  };
  useImperativeHandle(completionRef ?? forwardedCompletionRef, () => ({
    apply: () => applyPreview(false),
    focusGeometry: () => {
      const field = stripRef.current?.querySelector<HTMLInputElement>('input[type="number"]');
      if (!field?.isConnected) return false;
      field.focus({ preventScroll: true });
      return globalThis.document.activeElement === field;
    },
  }));

  const noteClamp = (field: string, typed: number, kept: number) => {
    setClampNote(clampNoticeText(field, typed, kept, cropActionStripCopy.unit));
  };

  const refuse = (field: string, minimum: number) => {
    setRefusedField(field);
    setRefusal(cropActionStripCopy.belowMinimum(field, minimum));
  };
  /** The id of the line that says why, while this field holds a refused number. */
  const reasonFor = (field: string) => (refusal !== '' && refusedField === field ? statusId : undefined);

  const lockedRatio = lockedCropRatioName(useCropSession(), useEditorStore(state => state.toolOptions.cropAspectRatio));
  // What Auto said is about the angle it left, or the frame it drew. A hand on the photo changes those too.
  const proposed = autoOffer === 'whole' ? [angle, tip, rect.x, rect.y, rect.w, rect.h].join() : `${angle}:${tip}`;
  const spokenOf = useRef<string | null>(null);
  useEffect(() => {
    if (!autoMessage || spokenOf.current === null) spokenOf.current = autoMessage ? proposed : null;
    else if (spokenOf.current !== proposed) clearAutoMessage();
  }, [proposed, autoMessage]);
  const changeAngle = (next: number) => {
    clearAutoMessage();
    onAngleChange?.(next);
  };
  const changeTip = (next: number) => {
    clearAutoMessage();
    onTipChange?.(next);
  };
  const resetAngle = () => {
    if (angle !== 0 || tip !== 0) {
      clearAutoMessage();
      if (onResetAngles) onResetAngles();
      else onAngleChange?.(0);
    }
  };
  const drawHorizon = () => {
    setMoreOpen(false);
    startStep();
    onDrawHorizon?.();
  };
  const revealAll = () => {
    setMoreOpen(false);
    startStep();
    onRevealAll?.();
  };

  // Resizing wider hides overflow controls inside More via CSS; keep keyboard focus in the open popover instead of body.
  useEffect(() => {
    if (!moreOpen) { focusedInPopoverRef.current = null; return; }
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const popover = popoverRef.current;
      const last = focusedInPopoverRef.current;
      if (!popover || !last || !popover.contains(last) || last.getClientRects().length > 0) return;
      if (document.activeElement === document.body || document.activeElement === last) {
        popover.querySelector<HTMLInputElement>('input[type="number"]')?.focus({ preventScroll: true });
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [moreOpen]);

  // Applying the whole, unturned photo would change nothing.
  const untouched = rect.x === 0 && rect.y === 0 && rect.w === documentSize.width && rect.h === documentSize.height && angle === 0 && tip === 0;

  const problem = finishFields ? cropActionStripCopy.finishFields : refusal;
  // What happened, or the step under way, shows beside the bar. The standing hint is only spoken: the status bar shows one.
  const note = idle ? '' : problem || clampNote || (drawing ? cropActionStripCopy.drawing : analysing ? cropActionStripCopy.analysing : autoMessage || (frameSet ? cropActionStripCopy.frameSet : ''));
  const offering = note !== '' && note === autoMessage ? autoOffer : null;
  const standing = idle ? cropActionStripCopy.idle : (lockedRatio ? cropActionStripCopy.locked(lockedRatio) + ' · ' : '') + cropActionStripCopy.liveHint;
  const status = note ? note + (offering ? ' ' + cropActionStripCopy.autoOffer[offering] : '') : hintDue ? standing : '';
  const noteTone = problem ? 'text-ai-error-raised' : 'text-secondary';

  return (
    <div
      aria-label={idle ? cropActionStripCopy.idleLabel : cropActionStripCopy.preview}
      // No height: the bar hangs over the canvas below, so picking or leaving Crop never resizes the photo's room.
      className="relative z-20 h-0 w-full min-w-0 shrink-0"
      data-crop-preview={idle ? undefined : 'true'}
      // A refused or blank field shows the box value again on blur, so its reason no longer describes anything.
      onBlurCapture={(event) => {
        setRefusal('');
        setFinishFields(false);
        setFrameSet(false);
        if (!event.currentTarget.contains(event.relatedTarget)) typedRef.current = false;
      }}
      onChangeCapture={(event) => {
        typedRef.current = event.target instanceof HTMLInputElement && event.target.type === 'number';
        setFrameSet(false);
        setFinishFields(false);
        setClampNote('');
        setRefusal('');
      }}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.defaultPrevented) return;
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.closest('button') && (event.key === 'Enter' || event.key === ' ')) {
          event.stopPropagation();
          return;
        }
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
          || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== 'Escape' && (event.key !== 'Enter' || !((target instanceof HTMLInputElement && target.type === 'number') || target.getAttribute('role') === 'slider'))) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (event.key === 'Escape') cancelPreview();
        else if (!showTypedFrame(target)) applyPreview(true);
      }}
      ref={stripRef}
      role="group"
    >
      {/* The one live region stays mounted through every state; the note a person sees is a silent twin. */}
      <p className="sr-only" id={statusId} role="status">{status}</p>
      {idle ? null : <Popover.Root onOpenChange={setMoreOpen} open={moreOpen}>
        <LeaveWithTheBox strip={stripRef} />
        {/* Container queries measure the actual room beside the floating panel-restore button (--open-panels-w). */}
        <div className="relative h-0 w-[calc(100%-var(--open-panels-w,0px))] [container-type:inline-size]" ref={containerRef}>
          <div className={'pointer-events-none absolute right-2 flex max-w-[calc(100%-1rem)] animate-slide-up-fade flex-col items-start gap-1 motion-reduce:animate-none ' + (showRulers ? 'top-9' : 'top-2')}>
            <div
              className={'floating-material pointer-events-auto flex max-w-full flex-wrap items-center justify-end gap-1 p-1 pl-1.5 text-[12px] shadow-xl shadow-black/25 ring-1 ring-inset ring-border' + (onRevealAll ? '' : ' [@container(min-width:45.5rem)]:pl-2')}
              data-crop-bar="true"
            >
              <div className={'flex shrink-0 items-center gap-1' + (onRevealAll ? '' : ' [@container(min-width:45.5rem)]:gap-1.5')}>
                <CropGeometryInput
                  accessibleLabel={cropActionStripCopy.width}
                  invalidReasonId={reasonFor(cropActionStripCopy.widthField)}
                  label="W"
                  max={documentSize.width}
                  min={1}
                  onClamp={(typed, kept) => noteClamp(cropActionStripCopy.widthField, typed, kept)}
                  onRefuse={() => refuse(cropActionStripCopy.widthField, 1)}
                  onValue={(w) => onRectChange({ ...rect, w }, 'width')}
                  value={Math.round(rect.w)}
                />
                <CropGeometryInput
                  accessibleLabel={cropActionStripCopy.height}
                  invalidReasonId={reasonFor(cropActionStripCopy.heightField)}
                  label="H"
                  max={documentSize.height}
                  min={1}
                  onClamp={(typed, kept) => noteClamp(cropActionStripCopy.heightField, typed, kept)}
                  onRefuse={() => refuse(cropActionStripCopy.heightField, 1)}
                  onValue={(h) => onRectChange({ ...rect, h }, 'height')}
                  value={Math.round(rect.h)}
                />
                <span aria-hidden="true" className="text-[11px] text-secondary">{cropActionStripCopy.unit}</span>
              </div>
              {DIVIDER}
              {onAngleChange ? <div className={'flex shrink-0 items-center gap-1 [&_[data-scrub-label]]:hidden [@container(min-width:45.5rem)]:[&_[data-scrub-label]]:inline ' + (onRevealAll ? '[&>label]:gap-1' : '[@container(min-width:45.5rem)]:gap-1.5')}>
                <CropAngleInput
                  angle={angle}
                  hasTip={tip !== 0}
                  onAngle={changeAngle}
                  onClamp={(typed, kept) => setClampNote(clampNoticeText(cropActionStripCopy.straighten, typed, kept, '°'))}
                  onEnter={(settled) => { if (settled) applyPreview(true); else setFrameSet(true); }}
                  onReset={resetAngle}
                />
                {/* With this width the bar keeps to one row beside Ask and the panels on a 1440 px screen; with Reveal All
                    in it the slider is short there, and full where the canvas is wide enough for both. */}
                <StraightenSlider
                  angle={angle}
                  className={'hidden [@container(min-width:45.5rem)]:block ' + (onRevealAll ? 'w-[58px] [@container(min-width:53rem)]:w-[96px]' : 'w-[96px]')}
                  onAngle={changeAngle}
                  onReset={resetAngle}
                  onStartStep={startStep}
                  onTurning={onTurning}
                />
                <Tooltip content={cropActionStripCopy.autoHint} side="bottom">
                  {/* aria-disabled, not disabled: a disabled button never opens its tooltip. */}
                  <button aria-busy={analysing || undefined} aria-disabled={analysing || undefined} className={BUTTON_SECONDARY + ' !px-2'} onClick={(event) => {
                    if (!onAuto || analysing) return;
                    // After a click Enter applies the frame instead of pressing Auto again.
                    if (!event.currentTarget.matches(':focus-visible')) canvasFocusRef.current?.focus({ preventScroll: true });
                    startStep();
                    setAnalysing(true);
                    const run = ++autoRunRef.current;
                    const report = (message: string, ending: typeof autoOffer = null) => {
                      if (run !== autoRunRef.current) return;
                      setAutoMessage(message);
                      setAutoOffer(ending);
                    };
                    void onAuto().then(result => {
                      if (result === 'unsure') report(cropActionStripCopy.autoUnsure, 'horizon');
                      else if (result === 'framed') report(cropActionStripCopy.autoFramed, 'whole');
                      else if (result === 'upright') report(cropActionStripCopy.autoUpright, 'upright');
                      else report(result === 'turned' ? cropActionStripCopy.autoProposed : result === 'level' ? cropActionStripCopy.autoLevel : '');
                    }).catch(() => report(pixelFailureReason(cropActionStripCopy.autoFailed, 'other'), 'horizon')).finally(() => setAnalysing(false));
                  }} type="button">{cropActionStripCopy.auto}</button>
                </Tooltip>
                <div className={IN_MEDIUM_BAR}>
                  <HorizonButton className="!w-auto" drawing={drawing} onClick={drawHorizon} />
                </div>
                {onRevealAll ? (
                  <div className={IN_WIDE_BAR}>
                    <RevealAllButton className="!px-2" onClick={revealAll} />
                  </div>
                ) : null}
              </div> : null}
              <div className="flex shrink-0 items-center gap-1">
                <Tooltip content={moreOpen ? null : tip !== 0 ? `${cropActionStripCopy.more} (${cropActionStripCopy.vertical} ${rotationAngleText(tip)})` : cropActionStripCopy.more} side="bottom">
                  <Popover.Trigger asChild>
                    <button aria-label={cropActionStripCopy.more} className={BUTTON_ICON + (tip !== 0 && !moreOpen ? ' bg-accent-surface-strong text-primary' : '')} type="button">
                      <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
                    </button>
                  </Popover.Trigger>
                </Tooltip>
                {DIVIDER}
                <Tooltip content={cropActionStripCopy.cancelHint} side="bottom">
                  <button aria-label={cropActionStripCopy.cancel} className={BUTTON_GHOST + ' !px-2' + (onRevealAll ? '' : ' [@container(min-width:45.5rem)]:!px-3')} onClick={cancelPreview} type="button">
                    {cropActionStripCopy.cancelText}
                  </button>
                </Tooltip>
                <Tooltip content={untouched ? cropActionStripCopy.applyIdle : cropActionStripCopy.applyHint} side="bottom">
                  <button aria-disabled={untouched || undefined} aria-label={cropActionStripCopy.apply} className={BUTTON_PRIMARY + ' !px-2.5' + (onRevealAll ? '' : ' [@container(min-width:45.5rem)]:!px-3')} onClick={() => { if (!untouched) applyPreview(true); }} type="button">
                    {cropActionStripCopy.applyText}
                  </button>
                </Tooltip>
              </div>
            </div>
            {note && !moreOpen ? <div className={'floating-material flex max-w-[min(100%,480px)] animate-slide-up-fade items-center gap-2 px-2.5 py-1.5 text-[11px] leading-4 ring-1 ring-inset ring-border motion-reduce:animate-none ' + (offering ? 'pointer-events-auto !py-1 !pr-1 ' : '') + noteTone} data-crop-bar="note">
              <p aria-hidden="true">{note}</p>
              {offering === 'horizon' ? <button className={BUTTON_CHIP} onClick={drawHorizon} type="button"><DrawHorizon size={14} />{cropActionStripCopy.draw}</button> : null}
              {offering === 'whole' ? <button className={BUTTON_CHIP} onClick={onWholePhoto} type="button">{cropActionStripCopy.wholePhoto}</button> : null}
              {offering === 'upright' ? <button className={BUTTON_CHIP} onClick={() => changeTip(0)} type="button">{cropActionStripCopy.resetUpright}</button> : null}
            </div> : null}
          </div>
          {/* Not portalled: Crop's Enter and Escape, and the rules that keep the box open, look for the strip around the focus. */}
          <Popover.Content
            align="end"
            aria-label={cropActionStripCopy.more}
            className="z-dialog flex max-h-[var(--radix-popover-content-available-height)] w-[212px] max-w-[calc(100vw-16px)] flex-col gap-2 overflow-y-auto overscroll-contain rounded-floating border border-hairline bg-elevated p-2.5 text-[12px] text-primary shadow-floating data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
            collisionPadding={8}
            onBlurCapture={(event) => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) focusedInPopoverRef.current = null;
            }}
            onFocusCapture={(event) => {
              focusedInPopoverRef.current = event.target instanceof HTMLElement ? event.target : null;
            }}
            ref={popoverRef}
            sideOffset={8}
          >
            <div className="flex items-center gap-2">
              <CropGeometryInput
                accessibleLabel={cropActionStripCopy.x}
                invalidReasonId={reasonFor(cropActionStripCopy.xField)}
                label="X"
                max={Math.max(0, documentSize.width - rect.w)}
                onClamp={(typed, kept) => noteClamp(cropActionStripCopy.xField, typed, kept)}
                onRefuse={() => refuse(cropActionStripCopy.xField, 0)}
                onValue={(x) => onRectChange({ ...rect, x })}
                value={Math.round(rect.x)}
              />
              <CropGeometryInput
                accessibleLabel={cropActionStripCopy.y}
                invalidReasonId={reasonFor(cropActionStripCopy.yField)}
                label="Y"
                max={Math.max(0, documentSize.height - rect.h)}
                onClamp={(typed, kept) => noteClamp(cropActionStripCopy.yField, typed, kept)}
                onRefuse={() => refuse(cropActionStripCopy.yField, 0)}
                onValue={(y) => onRectChange({ ...rect, y })}
                value={Math.round(rect.y)}
              />
              <span aria-hidden="true" className="text-[11px] text-secondary">{cropActionStripCopy.unit}</span>
            </div>
            {onAngleChange ? (
              <div className={'flex flex-col gap-1 ' + IN_NARROW_MORE}>
                <span aria-hidden="true" className="text-[11px] text-secondary">{cropActionStripCopy.straighten}</span>
                <StraightenSlider angle={angle} className="w-full" onAngle={changeAngle} onReset={resetAngle} onStartStep={startStep} onTurning={onTurning} />
              </div>
            ) : null}
            {onTipChange ? (
              <div className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between text-[11px] text-secondary">
                  <span aria-hidden="true">{cropActionStripCopy.vertical}</span>
                  <span aria-hidden="true" className="tabular-nums text-primary">{rotationAngleText(tip)}</span>
                </div>
                <div
                  onLostPointerCapture={() => onTurning?.(false)}
                  onPointerCancelCapture={() => onTurning?.(false)}
                  onPointerDownCapture={() => { startStep(); onTurning?.(true); }}
                  onPointerUpCapture={() => onTurning?.(false)}
                >
                  <Slider defaultValue={0} label={cropActionStripCopy.vertical} max={24} min={-24} onChange={value => changeTip(value * Math.PI / 180)} onThumbDoubleClick={() => { if (tip !== 0) changeTip(0); }} origin={0} step={0.1} tooltip={cropActionStripCopy.verticalHint} value={tip * 180 / Math.PI} valueText={rotationAngleText(tip)} />
                </div>
              </div>
            ) : null}
            {onAngleChange ? <div className={IN_TINY_MORE}><HorizonButton className="!w-full" drawing={drawing} onClick={drawHorizon} /></div> : null}
            {onRevealAll ? <div className={IN_NARROW_MORE}><RevealAllButton className="w-full" onClick={revealAll} /></div> : null}
            {onAngleChange ? (
              <Checkbox checked={constrain} label={cropActionStripCopy.constrain} onChange={event => onConstrainChange?.(event.target.checked)} rowClassName="min-h-6" />
            ) : null}
            {/* Only what a field here just did; Auto's answer and the horizon hint belong beside the bar. */}
            {problem || clampNote ? <p aria-hidden="true" className={'text-[11px] leading-4 ' + noteTone}>{problem || clampNote}</p> : null}
          </Popover.Content>
        </div>
      </Popover.Root>}
    </div>
  );
});
