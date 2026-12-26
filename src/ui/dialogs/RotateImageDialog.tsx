import { useId, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';

import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { turnedCanvasSize } from '@/lib/document/pastEdgesFrame';
import { arrowText, dimensionText, numberText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { ScopeSourceData } from '@/state/layerResourceBridge';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, DraftNumberInput, ToggleGroup } from '@/ui/primitives';
import { ClampNotice, clampNoticeText, draftProblemText } from '@/ui/primitives/clampNotice';
import { Dial } from '@/ui/primitives/Dial';

import { FrameDialogFooter } from './FrameDialogFooter';
import { FRAME_SHEET_WIDTH_CLASS, PhotoSample, usePhotoThumbnail } from './SizeMiniature';
import { TurnOnPhoto } from './PhotoFramePreview';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from './photoSheet';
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
  const sheetStyle = usePhotoSheetOverPanels(open);
  const [angle, setAngle] = useState(0);
  const [direction, setDirection] = useState<Direction>('right');
  /** The angle as typed so far, shown on the photo before it is committed. */
  const [typed, setTyped] = useState<number | null>(null);
  const [draftProblem, setDraftProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resets, setResets] = useState(0);

  const shown = draftProblem ? angle : (typed ?? angle);
  const degrees = direction === 'right' ? shown : -shown;
  const size = turnedCanvasSize(document, degrees);
  const tooLarge = Math.max(size.width, size.height) > maxPx;
  const tooLargeMessage = tooLarge ? `Too large: this device allows ${maxPx.toLocaleString('en-US')} px per side.` : null;
  const refusal = draftProblem ?? (shown === 0 ? ROTATE_IMAGE_COPY.none : tooLargeMessage);
  const choose = (next: number) => { setTyped(null); setDraftProblem(null); setNotice(null); setAngle(next); };

  const turnTo = (next: number) => {
    choose(Math.abs(next));
    if (next !== 0) setDirection(next < 0 ? 'left' : 'right');
  };

  return (
    <>
    {open && thumbnail && shown !== 0 ? <TurnOnPhoto degrees={degrees} photo={document} sample={thumbnail} size={size} /> : null}
    <Dialog
      dismissable={false}
      escapeDismissable
      footer={(
        <FrameDialogFooter
          actionLabel={refusal ? ROTATE_IMAGE_COPY.action : `Rotate ${numberText(shown)}°${shown === 180 ? '' : ` ${direction}`}`}
          atStart={!draftProblem && shown === 0 && direction === 'right'}
          disabledReason={refusal}
          formId={formId}
          onCancel={() => onOpenChange(false)}
          onReset={() => { choose(0); setDirection('right'); setResets((count) => count + 1); }}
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
            <span className={'numeric font-medium ' + (tooLarge ? 'text-ai-error-raised' : 'text-primary')}>
              {tooLargeMessage ?? (shown === 0 ? dimensionText(document.width, document.height)
                : arrowText(dimensionText(document.width, document.height, ''), dimensionText(size.width, size.height)))}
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
          <div className="flex items-center justify-between gap-3">
            <div className="w-24 shrink-0">
              <DraftNumberInput
                aria-label="Angle in degrees"
                inputRef={angleField}
                key={resets}
                label="Angle"
                math
                max={180}
                min={0}
                onClamp={(from, kept) => setNotice(clampNoticeText('Angle', from, kept, '°'))}
                onCommit={choose}
                onDraftProblem={(problem) => {
                  setNotice(null);
                  setDraftProblem(problem ? draftProblemText('Angle', problem, '°') : null);
                }}
                onDraftValue={(value) => { setNotice(null); setTyped(value === null ? null : Math.min(180, Math.max(0, value))); }}
                unit="°"
                value={Math.round(angle * 100) / 100}
              />
            </div>
            <ToggleGroup items={DIRECTION_ITEMS} label="Direction" onValueChange={(next) => setDirection(next as Direction)} value={direction} />
          </div>
          <ClampNotice text={draftProblem ?? notice} tone={draftProblem ? 'error' : 'info'} />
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

/** The width the turned photo may span inside the dial, corner to corner. */
const PHOTO_SPAN = 148;

/**
 * The turned photo on the canvas that will hold it, inside the dial: a drag anywhere on it turns the photo by as much
 * as the pointer goes round.
 */
function TurnDial({ degrees, onTurn, photo, size, thumbnail }: {
  degrees: number;
  onTurn: (degrees: number) => void;
  photo: Document;
  size: { height: number; width: number };
  thumbnail: ScopeSourceData | null;
}) {
  // One scale for every angle, so the photo turns in place instead of growing and shrinking.
  const scale = PHOTO_SPAN / Math.hypot(photo.width, photo.height);
  return (
    <div className="flex justify-center" data-turned-miniature>
      <Dial
        amount
        createGesture={() => ({ preview: (next) => { onTurn(next); return true; }, commit: () => undefined, cancel: () => { onTurn(degrees); } })}
        defaultValue={0} grip="turn" label="Turn" max={180} min={-180} size="stage" turns="clockwise" value={degrees} zero="up"
      >
        <div
          aria-hidden="true"
          className="checkerboard pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden"
          style={{ boxShadow: '0 0 0 1.5px var(--accent)', height: size.height * scale, width: size.width * scale }}
        >
          <div
            className="absolute left-1/2 top-1/2"
            style={{ height: photo.height * scale, transform: `translate(-50%, -50%) rotate(${String(degrees)}deg)`, width: photo.width * scale }}
          >
            <PhotoSample sample={thumbnail} />
          </div>
        </div>
      </Dial>
    </div>
  );
}
