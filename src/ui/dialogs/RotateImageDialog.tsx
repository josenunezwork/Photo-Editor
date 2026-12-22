import { useEffect, useId, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';

import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { turnedCanvasSize } from '@/lib/document/pastEdgesFrame';
import { arrowText, dimensionText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { ScopeSourceData } from '@/state/layerResourceBridge';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, DraftNumberInput, Slider, ToggleGroup } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';

import { FrameDialogFooter } from './FrameDialogFooter';
import { usePhotoThumbnail } from './FrameMiniature';
import { useDialogVisit } from './useDialogVisit';

export const ROTATE_IMAGE_COPY = {
  action: 'Rotate',
  corners: 'The new corners are see-through. To level a photo and cut the corners off, use Straighten in the Crop tool.',
  exact: 'Every pixel is kept exactly.',
  none: 'Choose an angle first.',
  title: 'Rotate Image',
} as const;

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
  const thumbnail = usePhotoThumbnail(open);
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

  return (
    <Dialog
      footer={(
        <FrameDialogFooter
          actionLabel={ROTATE_IMAGE_COPY.action}
          atStart={angle === 0 && direction === 'right'}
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
          <TurnedMiniature degrees={degrees} photo={document} size={size} thumbnail={thumbnail} />
          <div aria-live="polite" className="min-h-4 text-center text-[12px] leading-4">
            <span className={'numeric font-medium ' + (tooLarge ? 'text-warn' : 'text-primary')}>
              {tooLarge ? refusal : shown === 0 ? dimensionText(document.width, document.height)
                : arrowText(dimensionText(document.width, document.height, ''), dimensionText(size.width, size.height))}
            </span>
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex items-center gap-3">
            <div className="w-28 shrink-0">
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
  );
}

const MINIATURE = { height: 190, width: 360 };

/** The turned photo on the canvas that will hold it, both to one scale. */
function TurnedMiniature({ degrees, photo, size, thumbnail }: {
  degrees: number;
  photo: Document;
  size: { height: number; width: number };
  thumbnail: ScopeSourceData | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !thumbnail) return;
    canvas.width = thumbnail.width;
    canvas.height = thumbnail.height;
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(thumbnail.data), thumbnail.width, thumbnail.height), 0, 0);
  }, [thumbnail]);
  // One scale for every angle, so the photo turns in place instead of growing and shrinking.
  const diagonal = Math.hypot(photo.width, photo.height);
  const scale = Math.min(MINIATURE.height / diagonal, MINIATURE.width / diagonal);
  return (
    <div aria-hidden="true" className="relative mx-auto" data-turned-miniature style={MINIATURE}>
      <div
        className="checkerboard absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden"
        style={{ boxShadow: '0 0 0 1.5px var(--accent)', height: size.height * scale, width: size.width * scale }}
      >
        <canvas
          className={'absolute left-1/2 top-1/2 ' + (thumbnail ? '' : 'bg-control-fill-hover')}
          ref={canvasRef}
          style={{ height: photo.height * scale, transform: `translate(-50%, -50%) rotate(${degrees}deg)`, width: photo.width * scale }}
        />
      </div>
    </div>
  );
}
