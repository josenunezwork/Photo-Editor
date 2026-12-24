import { forwardRef, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { MoreHorizontal } from 'lucide-react';

import type { RectShape } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { lockedCropRatioName, useCropSession } from '@/tools/cropSession';
import { Checkbox, Slider, Tooltip } from '@/ui/primitives';
import { BUTTON_GHOST, BUTTON_ICON, BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { clampNoticeText } from '@/ui/primitives/clampNotice';
import { leaveGhost } from '@/ui/primitives/motion';
import { CropGeometryInput } from './CropGeometryInput';
import { rotationAngleText } from '@/ui/canvas/photoReadoutText';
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
  constrain?: boolean;
  drawing?: boolean;
  onAngleChange?: (angle: number) => void;
  onConstrainChange?: (constrain: boolean) => void;
  /** The straighten slider was picked up or let go. */
  onTurning?: (turning: boolean) => void;
  onDrawHorizon?: () => void;
  onAuto?: () => Promise<boolean | null>;
  /** The tool is picked and there is no box yet: nothing shows, and the completion handle refuses. */
  idle?: boolean;
}

const DIVIDER = <span aria-hidden="true" className="h-4 w-px shrink-0 bg-hairline" />;
/** Shorter than one frame: development StrictMode runs every cleanup once at mount, before the bar was ever drawn. */
const DRAWN_MS = 16;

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
  angle = 0, constrain = true, drawing = false, onAngleChange, onConstrainChange, onTurning, onDrawHorizon, onAuto, idle = false,
}, forwardedCompletionRef) {
  const stripRef = useRef<HTMLDivElement>(null);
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
  // The Auto line describes one proposal for one crop: anything that replaces
  // the angle or ends the crop drops it, and a result still in flight then lands nowhere.
  const autoRunRef = useRef(0);
  const clearAutoMessage = () => {
    autoRunRef.current += 1;
    setAutoMessage('');
  };
  /** The next step replaces what the strip last said, or an old maximum would hide the horizon hint and Auto's answer. */
  const startStep = () => {
    clearAutoMessage();
    setClampNote('');
    setFrameSet(false);
  };
  const [wasIdle, setWasIdle] = useState(idle);
  if (idle !== wasIdle) {
    setWasIdle(idle);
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
  const angleText = rotationAngleText(angle);
  const straightened = angleText !== rotationAngleText(0);
  const resetAngle = () => {
    if (!straightened) return;
    clearAutoMessage();
    onAngleChange?.(0);
  };

  // Applying the whole, unturned photo would change nothing.
  const untouched = rect.x === 0 && rect.y === 0 && rect.w === documentSize.width && rect.h === documentSize.height && angle === 0;

  const problem = finishFields ? cropActionStripCopy.finishFields : refusal;
  // What happened, or the step under way, shows beside the bar. The standing hint is only spoken: the status bar shows one.
  const note = idle ? '' : problem || clampNote || (drawing ? cropActionStripCopy.drawing : analysing ? cropActionStripCopy.analysing : autoMessage || (frameSet ? cropActionStripCopy.frameSet : ''));
  const status = idle ? cropActionStripCopy.idle
    : note || (lockedRatio ? cropActionStripCopy.locked(lockedRatio) + ' · ' : '') + cropActionStripCopy.liveHint;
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
        <div className={'pointer-events-none absolute right-2 flex max-w-[calc(100%-1rem)] animate-slide-up-fade flex-col items-start gap-1 motion-reduce:animate-none ' + (showRulers ? 'top-9' : 'top-2')}>
          <div
            className="floating-material pointer-events-auto flex max-w-full flex-wrap items-center justify-end gap-2 p-1 pl-2.5 text-[12px] shadow-xl shadow-black/25 ring-1 ring-inset ring-border"
            data-crop-bar="true"
          >
            <div className="flex shrink-0 items-center gap-2">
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
            {onAngleChange ? <div className="flex shrink-0 items-center gap-2">
              <span className="text-secondary">{cropActionStripCopy.straighten}</span>
              <div
                className="w-[140px]"
                onLostPointerCapture={() => onTurning?.(false)}
                onPointerCancelCapture={() => onTurning?.(false)}
                onPointerDownCapture={() => { startStep(); onTurning?.(true); }}
                onPointerUpCapture={() => onTurning?.(false)}
              >
                <Slider label={cropActionStripCopy.straighten} max={45} min={-45} onChange={value => { clearAutoMessage(); onAngleChange(value * Math.PI / 180); }} onThumbDoubleClick={resetAngle} origin={0} step={0.1} value={angle * 180 / Math.PI} valueText={angleText} />
              </div>
              <Tooltip content={straightened ? cropActionStripCopy.resetAngle : cropActionStripCopy.resetAngleIdle} side="bottom">
                {/* One button in both states, so resetting with the keyboard keeps focus here. */}
                <button aria-disabled={!straightened || undefined} aria-label={cropActionStripCopy.resetAngleLabel(angleText)} className="btn btn-ghost focus-ring mo-press h-7 w-12 shrink-0 rounded px-1 text-right text-[12px] tabular-nums text-primary transition-colors duration-150 ease-pro hover:bg-button-fill" onClick={resetAngle} type="button">{angleText}</button>
              </Tooltip>
              <Tooltip content={cropActionStripCopy.autoHint} side="bottom">
                {/* aria-disabled, not disabled: a disabled button never opens its tooltip. */}
                <button aria-busy={analysing || undefined} aria-disabled={analysing || undefined} className={BUTTON_SECONDARY} onClick={() => {
                  if (!onAuto || analysing) return;
                  startStep();
                  setAnalysing(true);
                  const run = ++autoRunRef.current;
                  const report = (message: string) => { if (run === autoRunRef.current) setAutoMessage(message); };
                  void onAuto().then(result => report(result === null ? '' : result ? cropActionStripCopy.autoProposed : cropActionStripCopy.autoNone)).catch(() => report(cropActionStripCopy.autoFailed)).finally(() => setAnalysing(false));
                }} type="button">{cropActionStripCopy.auto}</button>
              </Tooltip>
            </div> : null}
            <div className="flex shrink-0 items-center gap-1">
              <Tooltip content={moreOpen ? null : cropActionStripCopy.moreHint} side="bottom">
                <Popover.Trigger asChild>
                  <button aria-label={cropActionStripCopy.more} className={BUTTON_ICON} type="button">
                    <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
                  </button>
                </Popover.Trigger>
              </Tooltip>
              {DIVIDER}
              <Tooltip content={cropActionStripCopy.cancelHint} side="bottom">
                <button aria-label={cropActionStripCopy.cancel} className={BUTTON_GHOST} onClick={cancelPreview} type="button">
                  {cropActionStripCopy.cancelText}
                </button>
              </Tooltip>
              <Tooltip content={untouched ? cropActionStripCopy.applyIdle : cropActionStripCopy.applyHint} side="bottom">
                <button aria-disabled={untouched || undefined} aria-label={cropActionStripCopy.apply} className={BUTTON_PRIMARY} onClick={() => { if (!untouched) applyPreview(true); }} type="button">
                  {cropActionStripCopy.applyText}
                </button>
              </Tooltip>
            </div>
          </div>
          {note && !moreOpen ? <p aria-hidden="true" className={'floating-material max-w-[min(100%,440px)] animate-slide-up-fade px-2.5 py-1.5 text-[11px] leading-4 ring-1 ring-inset ring-border motion-reduce:animate-none ' + noteTone} data-crop-bar="note">{note}</p> : null}
        </div>
        {/* Not portalled: Crop's Enter and Escape, and the rules that keep the box open, look for the strip around the focus. */}
        <Popover.Content
          align="end"
          aria-label={cropActionStripCopy.more}
          className="z-dialog flex w-[212px] flex-col gap-2 rounded-floating border border-hairline bg-elevated p-2.5 text-[12px] text-primary shadow-floating data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
          collisionPadding={8}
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
          {onAngleChange ? <>
            <button aria-pressed={drawing} className={`${BUTTON_SECONDARY} aria-pressed:bg-accent-surface-strong`} onClick={() => {
              startStep();
              setMoreOpen(false);
              onDrawHorizon?.();
            }} type="button">{cropActionStripCopy.draw}</button>
            <Checkbox checked={constrain} label={cropActionStripCopy.constrain} onChange={event => onConstrainChange?.(event.target.checked)} rowClassName="min-h-6" />
          </> : null}
          {/* Only what a field here just did; Auto's answer and the horizon hint belong beside the bar. */}
          {problem || clampNote ? <p aria-hidden="true" className={'text-[11px] leading-4 ' + noteTone}>{problem || clampNote}</p> : null}
        </Popover.Content>
      </Popover.Root>}
    </div>
  );
});
