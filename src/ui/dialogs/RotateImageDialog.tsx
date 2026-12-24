import { useId, useRef, useState, type PointerEvent } from 'react';
import { RotateCw } from 'lucide-react';

import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { turnedCanvasSize } from '@/lib/document/pastEdgesFrame';
import { arrowText, dimensionText, numberText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { ScopeSourceData } from '@/state/layerResourceBridge';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, DraftNumberInput, Slider, ToggleGroup } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';

import { FrameDialogFooter } from './FrameDialogFooter';
import { FRAME_SHEET_WIDTH_CLASS, PhotoSample, usePhotoThumbnail } from './FrameMiniature';
import { TurnOnPhoto } from './PhotoFramePreview';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetStyle } from './photoSheet';
import { useDialogVisit } from './useDialogVisit';

export const ROTATE_IMAGE_COPY = {
  action: 'Rotate',
  corners: 'The new corners are see-through. To level a photo and cut them off, use Straighten in the Crop tool.',
  exact: 'Every pixel is kept exactly.',
  none: 'Choose an angle first.',
  title: 'Rotate Image',
} as const;

/** The one copy serves the dial and the preview on the photo, so it is as sharp as a screen shows. */
const PREVIEW_EDGE = 1500;

const QUARTER_TURNS = [
  { degrees: -90, label: '90° left' }, { degrees: 180, label: '180°' }, { degrees: 90, label: '90° right' },
] as const;

type Direction = 'left' | 'right';
const DIRECTION_ITEMS: Array<{ label: string; value: Direction }> = [{ label: 'Left', value: 'left' }, { label: 'Right', value: 'right' }];

export function RotateImageDialog({ onOpenChange, open }: { onOpenChange: (open: boolean) => void; open: boolean }) {
  const document = useEditorStore((state) => state.document);
  const visit = useDialogVisit(open);
  if (!document) return null;
  return <RotateImageBody document={document} key={[visit, document.id].join(':')} onOpenChange={onOpenChange} open={open} />;
}

function RotateImageBody({ document, onOpenChange, open }: { document: Document; onOpenChange: (open: boolean) => void; open: boolean }) {
  const formId = useId();
  const angleField = useRef<HTMLInputElement>(null);
  const actions = useCanvasActions();
  const deviceMax = useEditorStore((state) => state.resourceBridge?.maxTextureSize);
  const maxPx = Math.min(MAX_PROJECT_DIMENSION, deviceMax ?? MAX_PROJECT_DIMENSION);
  const thumbnail = usePhotoThumbnail(open, Math.min(PREVIEW_EDGE, Math.max(document.width, document.height)));
  const sheetStyle = usePhotoSheetStyle(open);
  const [angle, setAngle] = useState(0);
  const [direction, setDirection] = useState<Direction>('right');
  /** The angle as typed so far, shown on the photo before it is committed. */
  const [typed, setTyped] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const shown = typed ?? angle;
  const degrees = direction === 'right' ? shown : -shown;
  const size = turnedCanvasSize(document, degrees);
  const tooLarge = Math.max(size.width, size.height) > maxPx;
  const refusal = shown === 0 ? ROTATE_IMAGE_COPY.none
    : tooLarge ? `Too large: this device allows ${maxPx.toLocaleString('en-US')} px per side.` : null;
  const choose = (next: number) => { setTyped(null); setNotice(null); setAngle(next); };

  const turnTo = (next: number) => {
    choose(Math.abs(next));
    if (next !== 0) setDirection(next < 0 ? 'left' : 'right');
  };

  return (
    <>
    {open && thumbnail && shown !== 0 ? <TurnOnPhoto degrees={degrees} photo={document} sample={thumbnail} size={size} /> : null}
    <Dialog
      footer={(
        <FrameDialogFooter
          actionLabel={refusal ? ROTATE_IMAGE_COPY.action : `Rotate ${numberText(shown)}°${shown === 180 ? '' : ` ${direction}`}`}
          atStart={shown === 0 && direction === 'right'}
          disabledReason={refusal}
          formId={formId}
          onCancel={() => onOpenChange(false)}
          onReset={() => { choose(0); setDirection('right'); }}
        />
      )}
      icon={RotateCw}
      initialFocusRef={angleField}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={`${document.name.trim() || 'Untitled'} · ${dimensionText(document.width, document.height)}`}
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceStyle={sheetStyle}
      surfaceWidthClass={FRAME_SHEET_WIDTH_CLASS}
      title={ROTATE_IMAGE_COPY.title}
      tone="tool"
    >
      <form
        className="space-y-4"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (refusal) return;
          actions?.turnCanvas?.(degrees);
          onOpenChange(false);
        }}
      >
        <div className="space-y-2">
          <TurnDial degrees={degrees} onTurn={turnTo} photo={document} size={size} thumbnail={thumbnail} />
          <div aria-live="polite" className="min-h-4 text-center text-[12px] leading-4">
            <span className={'numeric font-medium ' + (tooLarge ? 'text-warn' : 'text-primary')}>
              {tooLarge ? refusal : shown === 0 ? dimensionText(document.width, document.height)
                : arrowText(dimensionText(document.width, document.height, ''), dimensionText(size.width, size.height))}
            </span>
          </div>
        </div>
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-2">
            {QUARTER_TURNS.map((turn) => (
              <button
                aria-pressed={degrees === turn.degrees || (turn.degrees === 180 && degrees === -180)}
                className="btn btn-quiet focus-ring mo-press h-7 rounded bg-button-fill text-[12px] text-secondary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-button-fill-hover hover:text-primary aria-pressed:text-primary aria-pressed:shadow-[inset_0_0_0_1.5px_var(--accent)] [@media(pointer:coarse)]:h-11"
                key={turn.label}
                onClick={() => turnTo(turn.degrees)}
                type="button"
              >
                {turn.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <div className="w-24 shrink-0">
              <DraftNumberInput
                aria-label="Angle in degrees"
                inputRef={angleField}
                label="Angle"
                math
                max={180}
                min={0}
                onClamp={(from, kept) => setNotice(clampNoticeText('Angle', from, kept, '°'))}
                onCommit={choose}
                onDraftValue={(value) => { setNotice(null); setTyped(value === null ? null : Math.min(180, Math.max(0, value))); }}
                unit="°"
                value={Math.round(angle * 100) / 100}
              />
            </div>
            <div className="min-w-0 flex-1">
              <Slider label="Angle" max={180} min={0} onChange={choose} value={shown} />
            </div>
            <ToggleGroup items={DIRECTION_ITEMS} label="Direction" onValueChange={(next) => setDirection(next as Direction)} value={direction} />
          </div>
          <ClampNotice text={notice} />
        </div>
        <p className="min-h-8 text-[12px] leading-4 text-secondary">
          {shown === 0 ? null : shown % 90 === 0 ? ROTATE_IMAGE_COPY.exact : ROTATE_IMAGE_COPY.corners}
        </p>
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit tabIndex={-1} type="submit" />
      </form>
    </Dialog>
    </>
  );
}

const DIAL = 196;
const RING = 88;
/** A turn this close to a right angle lands on it, where every pixel is kept. */
const CATCH_DEGREES = 2;
const SHIFT_STEP = 15;

/** A turn as -180 to 180 whole degrees, with 180 never written as -180. */
function wholeTurn(degrees: number): number {
  const turn = ((Math.round(degrees) % 360) + 360) % 360;
  return turn > 180 ? turn - 360 : turn;
}

/**
 * The turned photo on the canvas that will hold it, inside a dial: a drag anywhere on it turns the photo by as much as
 * the pointer goes round. Shift steps by 15°. The Angle field and slider are the same value for the keyboard.
 */
function TurnDial({ degrees, onTurn, photo, size, thumbnail }: {
  degrees: number;
  onTurn: (degrees: number) => void;
  photo: Document;
  size: { height: number; width: number };
  thumbnail: ScopeSourceData | null;
}) {
  const drag = useRef<{ id: number; last: number; turned: number } | null>(null);
  const pointerAngle = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return (Math.atan2(event.clientX - box.left - box.width / 2, box.top + box.height / 2 - event.clientY) * 180) / Math.PI;
  };
  const release = () => { drag.current = null; };
  // One scale for every angle, so the photo turns in place instead of growing and shrinking.
  const scale = (2 * (RING - 14)) / Math.hypot(photo.width, photo.height);
  return (
    <div
      aria-hidden="true"
      className="relative mx-auto cursor-grab touch-none select-none active:cursor-grabbing"
      data-turned-miniature
      onLostPointerCapture={release}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, last: pointerAngle(event), turned: degrees };
      }}
      onPointerMove={(event) => {
        const held = drag.current;
        if (!held || held.id !== event.pointerId) return;
        const at = pointerAngle(event);
        let step = at - held.last;
        if (step > 180) step -= 360;
        else if (step < -180) step += 360;
        held.last = at;
        held.turned += step;
        const square = Math.round(held.turned / 90) * 90;
        onTurn(wholeTurn(event.shiftKey ? Math.round(held.turned / SHIFT_STEP) * SHIFT_STEP
          : Math.abs(held.turned - square) <= CATCH_DEGREES ? square : held.turned));
      }}
      onPointerUp={release}
      style={{ height: DIAL, width: DIAL }}
    >
      <svg className="absolute inset-0 text-muted" height={DIAL} viewBox={`${String(-DIAL / 2)} ${String(-DIAL / 2)} ${String(DIAL)} ${String(DIAL)}`} width={DIAL}>
        {Array.from({ length: 360 / SHIFT_STEP }, (_, index) => index * SHIFT_STEP).map((tick) => (
          <line
            key={tick} stroke="currentColor" strokeWidth={tick % 90 === 0 ? 2 : 1} transform={`rotate(${String(tick)})`}
            y1={-RING} y2={-RING + (tick % 90 === 0 ? 8 : 4)}
          />
        ))}
        <g transform={`rotate(${String(degrees)})`}>
          <circle cy={-RING} fill="var(--accent)" r={6} stroke="var(--bg-elevated)" strokeWidth={2} />
        </g>
      </svg>
      <div
        className="checkerboard absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden"
        style={{ boxShadow: '0 0 0 1.5px var(--accent)', height: size.height * scale, width: size.width * scale }}
      >
        <div
          className="absolute left-1/2 top-1/2"
          style={{ height: photo.height * scale, transform: `translate(-50%, -50%) rotate(${String(degrees)}deg)`, width: photo.width * scale }}
        >
          <PhotoSample sample={thumbnail} />
        </div>
      </div>
    </div>
  );
}
