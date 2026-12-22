import { forwardRef, useId, useImperativeHandle, useRef, useState, type MutableRefObject } from 'react';

import type { RectShape } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { lockedCropRatioName, useCropSession } from '@/tools/cropSession';
import { Checkbox, Slider, Tooltip } from '@/ui/primitives';
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { clampNoticeText } from '@/ui/primitives/clampNotice';
import { CropGeometryInput } from './CropGeometryInput';
import { rotationAngleText } from '@/ui/canvas/canvasHudText';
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
  /**
   * Seated with the Crop tool before any box exists. The row keeps its full
   * height so drawing the first box cannot resize the canvas under the pointer;
   * its controls are inert and it does not carry the live-preview marker.
   */
  idle?: boolean;
}

/** React 18 has no typed `inert` prop; the attribute form works in every supported browser. */
const INERT = { inert: '' } as Record<string, string>;
/** Before a crop exists the row is a preview of what is coming: its words stay readable and its buttons lose their fill, so only the photo asks to be pressed. */
const IDLE_CLASS = ' text-secondary [--button-disabled-fill:transparent] [--button-disabled-text:var(--text-secondary)] [--dim-opacity:0.75]';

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
  const geometryScrollRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; scrollLeft: number } | null>(null);
  const [finishFields, setFinishFields] = useState(false);
  // Why a typed number became a different one; the next change replaces it.
  const [clampNote, setClampNote] = useState('');
  // Why a typed number was not taken at all; the field still shows it, and the next change replaces this.
  const [refusal, setRefusal] = useState('');
  const [refusedField, setRefusedField] = useState('');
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
  const [wasIdle, setWasIdle] = useState(idle);
  if (idle !== wasIdle) {
    setWasIdle(idle);
    if (idle) {
      clearAutoMessage();
      setClampNote('');
      setRefusal('');
    }
  }

  const applyPreview = (returnFocus: boolean) => {
    const strip = stripRef.current;
    if (!strip?.isConnected || idle) return false;
    const fields = Array.from(strip.querySelectorAll<HTMLInputElement>('input[type="number"]'));
    const complete = fields.length === 4 && fields.every((field) => (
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

  const status = idle ? cropActionStripCopy.idle : finishFields ? cropActionStripCopy.finishFields
    : refusal ? refusal : clampNote ? clampNote
      : drawing ? cropActionStripCopy.drawing : analysing ? cropActionStripCopy.analysing
        : autoMessage || (lockedRatio ? cropActionStripCopy.locked(lockedRatio) + ' · ' : '') + cropActionStripCopy.liveHint;

  return (
    <div
      aria-label={idle ? cropActionStripCopy.idleLabel : cropActionStripCopy.preview}
      className="flex w-full min-w-0 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-panel px-2 pt-1"
      data-crop-preview={idle ? undefined : 'true'}
      data-crop-strip-idle={idle ? 'true' : undefined}
      // A refused or blank field shows the box value again on blur, so its reason no longer describes anything.
      onBlurCapture={() => { setRefusal(''); setFinishFields(false); }}
      onChangeCapture={() => {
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
        else applyPreview(true);
      }}
      ref={stripRef}
      role="group"
    >
      <div className={'flex min-w-0 flex-[1_1_460px] items-center gap-2' + (idle ? IDLE_CLASS : '')} {...(idle ? INERT : null)}>
        <div
          className="min-w-0 flex-1 overflow-x-auto"
          data-crop-geometry-scroll="true"
          onTouchCancel={() => { touchStartRef.current = null; }}
          onTouchEnd={() => { touchStartRef.current = null; }}
          onTouchMove={(event) => {
            const start = touchStartRef.current;
            const touch = event.touches[0];
            const scroller = geometryScrollRef.current;
            if (start && touch && scroller) {
              scroller.scrollLeft = start.scrollLeft + start.x - touch.clientX;
            }
          }}
          onTouchStart={(event) => {
            const touch = event.touches[0];
            const scroller = geometryScrollRef.current;
            if (touch && scroller) {
              touchStartRef.current = { x: touch.clientX, scrollLeft: scroller.scrollLeft };
            }
          }}
          ref={geometryScrollRef}
        >
          <div className="flex w-max items-center gap-2">
            <CropGeometryInput
              accessibleLabel={cropActionStripCopy.x}
              disabled={idle}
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
              disabled={idle}
              invalidReasonId={reasonFor(cropActionStripCopy.yField)}
              label="Y"
              max={Math.max(0, documentSize.height - rect.h)}
              onClamp={(typed, kept) => noteClamp(cropActionStripCopy.yField, typed, kept)}
              onRefuse={() => refuse(cropActionStripCopy.yField, 0)}
              onValue={(y) => onRectChange({ ...rect, y })}
              value={Math.round(rect.y)}
            />
            <CropGeometryInput
              accessibleLabel={cropActionStripCopy.width}
              disabled={idle}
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
              disabled={idle}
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
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Tooltip content={cropActionStripCopy.cancelHint} side="top">
            <button
              aria-label={cropActionStripCopy.cancel}
              aria-disabled={idle || undefined}
              className={BUTTON_GHOST}
              onClick={cancelPreview}
              type="button"
            >
              {cropActionStripCopy.cancelText}
            </button>
          </Tooltip>
          <Tooltip content={cropActionStripCopy.applyHint} side="top">
            <button
              aria-label={cropActionStripCopy.apply}
              aria-disabled={idle || undefined}
              className={BUTTON_PRIMARY}
              onClick={() => applyPreview(true)}
              type="button"
            >
              {cropActionStripCopy.applyText}
            </button>
          </Tooltip>
        </div>
      </div>
      {onAngleChange ? <div className={'flex min-w-0 flex-[1_1_420px] flex-wrap items-center gap-2 text-[11px]' + (idle ? IDLE_CLASS : '')} {...(idle ? INERT : null)}>
        <div className="flex min-w-40 flex-1 items-center gap-2">
          <span>{cropActionStripCopy.straighten}</span>
          <div
            className="min-w-12 flex-1"
            onLostPointerCapture={() => onTurning?.(false)}
            onPointerCancelCapture={() => onTurning?.(false)}
            onPointerDownCapture={() => { clearAutoMessage(); onTurning?.(true); }}
            onPointerUpCapture={() => onTurning?.(false)}
          >
            <Slider disabled={idle} label={cropActionStripCopy.straighten} max={45} min={-45} onChange={value => { clearAutoMessage(); onAngleChange(value * Math.PI / 180); }} onThumbDoubleClick={resetAngle} origin={0} step={0.1} value={angle * 180 / Math.PI} valueText={angleText} />
          </div>
          <Tooltip content={straightened ? cropActionStripCopy.resetAngle : cropActionStripCopy.resetAngleIdle} side="top">
            {/* One button in both states, so resetting with the keyboard keeps focus here. */}
            <button aria-disabled={idle || !straightened || undefined} aria-label={cropActionStripCopy.resetAngleLabel(angleText)} className="btn btn-ghost focus-ring mo-press h-7 w-12 shrink-0 rounded px-1 text-right text-[12px] tabular-nums text-primary transition-colors duration-150 ease-pro hover:bg-button-fill" onClick={resetAngle} type="button">{angleText}</button>
          </Tooltip>
        </div>
        <Tooltip content={cropActionStripCopy.autoHint} side="top">
          {/* aria-disabled, not disabled: a disabled button never opens its tooltip. */}
          <button aria-busy={analysing || undefined} aria-disabled={idle || analysing || undefined} className={BUTTON_SECONDARY} onClick={() => {
            if (!onAuto || analysing) return;
            setAnalysing(true);
            const run = ++autoRunRef.current;
            const report = (message: string) => { if (run === autoRunRef.current) setAutoMessage(message); };
            void onAuto().then(result => report(result === null ? '' : result ? cropActionStripCopy.autoProposed : cropActionStripCopy.autoNone)).catch(() => report(cropActionStripCopy.autoFailed)).finally(() => setAnalysing(false));
          }} type="button">{cropActionStripCopy.auto}</button>
        </Tooltip>
        <button aria-disabled={idle || undefined} aria-pressed={drawing} className={`${BUTTON_SECONDARY} aria-pressed:bg-accent-surface-strong`} onClick={() => { clearAutoMessage(); onDrawHorizon?.(); }} type="button">{cropActionStripCopy.draw}</button>
        <Checkbox checked={constrain} disabled={idle} label={cropActionStripCopy.constrain} onChange={event => onConstrainChange?.(event.target.checked)} rowClassName="min-h-6" />
      </div> : null}
      {/* Reserve prompt space so entering and finishing horizon mode leaves the photo under the pointer. */}
      <p className={'min-h-4 w-full text-[11px] leading-4 ' + (!idle && (finishFields || refusal) ? 'text-ai-error-raised' : 'text-secondary')} id={statusId} role="status">{status}</p>
    </div>
  );
});
