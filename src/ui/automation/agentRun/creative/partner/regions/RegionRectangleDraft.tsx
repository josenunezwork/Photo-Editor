import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import type { RegionReviewControllerV1, RegionReviewViewV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import { REGION_REVIEW_COPY as COPY } from './regionCopy';

const CONTROL = 'btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium leading-4 text-primary hover:bg-button-fill-hover';
const FIELDS = ['x', 'y', 'w', 'h'] as const;
const LABELS = { x: 'x', y: 'y', w: 'width', h: 'height' } as const;

export interface RegionRectangleDraftHandle {
  restore(): boolean;
}

/** Text stays local until Preview; the controller alone owns recoverable mask planes. */
export const RegionRectangleDraft = forwardRef<RegionRectangleDraftHandle, {
  readonly controller: RegionReviewControllerV1;
  readonly view: RegionReviewViewV1;
  readonly onCancelMark?: () => boolean;
  readonly dirty: boolean;
  readonly onDirtyChange: (dirty: boolean) => void;
}>(function RegionRectangleDraft({ controller, view, onCancelMark, dirty, onDirtyChange }, ref) {
  const [rect, setRect] = useState({ x: '0', y: '0', w: String(Math.max(1, Math.floor(view.width / 2))), h: String(Math.max(1, Math.floor(view.height / 2))) });
  const settled = useRef(rect);
  const composing = useRef(false);
  const previewButton = useRef<HTMLButtonElement>(null);
  const editable = view.phase === 'marking' || view.phase === 'reviewing';
  const retirePointer = () => onCancelMark?.() ?? true;
  const restore = () => {
    if (!retirePointer()) return false;
    const phase = controller.getView().phase;
    if (phase === 'marking') {
      if (!controller.cancelMark()) return false;
    } else if (!dirty || phase !== 'reviewing') return false;
    setRect(settled.current); onDirtyChange(false); return true;
  };
  useImperativeHandle(ref, () => ({ restore }));
  return <fieldset disabled={!editable} className={`${editable ? 'grid' : 'hidden'} grid-cols-2 gap-2`} onKeyDown={event => {
    if (event.nativeEvent.isComposing || composing.current || event.nativeEvent.keyCode === 229) {
      event.stopPropagation(); return;
    }
    if (event.key === 'Escape' && (dirty || view.canRestoreBoundary || view.invalidGeometry)) {
      event.preventDefault(); event.stopPropagation(); restore();
    }
  }}>
    <legend className="mb-2 text-[12px] text-secondary">{COPY.rectangle}</legend>
    {FIELDS.map(key => <label className="grid gap-1 text-[12px] text-secondary" key={key}>
      {COPY[LABELS[key]]}
      <input type="number" min={key === 'x' || key === 'y' ? 0 : 1} step="1" value={rect[key]}
        max={key === 'x' || key === 'w' ? view.width : view.height}
        className="control-field focus-ring numeric h-7 [@media(pointer:coarse)]:h-11 min-w-0 rounded border border-transparent bg-control-fill px-2 text-[12px] text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(prefers-contrast:more)]:border-control"
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onChange={event => {
          const value = event.target.value;
          if (!retirePointer() || !controller.beginMark()) return;
          setRect(previous => ({ ...previous, [key]: value }));
          onDirtyChange(true);
        }} />
    </label>)}
    <button ref={previewButton} className={`${CONTROL} col-span-2`} type="button" onClick={() => {
      if (composing.current || !retirePointer()) return;
      const previewed = controller.stageRectangle({
        x: rect.x.trim() ? Number(rect.x) : NaN, y: rect.y.trim() ? Number(rect.y) : NaN,
        w: rect.w.trim() ? Number(rect.w) : NaN, h: rect.h.trim() ? Number(rect.h) : NaN,
      });
      if (previewed) { settled.current = rect; onDirtyChange(false); }
    }}>{COPY.previewRectangle}</button>
    {view.canRestoreBoundary ? <button className={`${CONTROL} col-span-2`} type="button" onClick={event => {
      const button = event.currentTarget, document = button.ownerDocument;
      const ownedFocus = document.activeElement === button;
      if (!restore() || !ownedFocus) return;
      const active = document.activeElement, target = previewButton.current;
      if (target?.isConnected && !target.disabled && (!active || active === button || active === document.body || !active.isConnected)) target.focus();
    }}>{COPY.usePreviousBoundary}</button> : null}
  </fieldset>;
});
