import { useId, useEffect, useRef, useState } from 'react';
import { Ruler, SeparatorHorizontal, SeparatorVertical, TriangleAlert } from 'lucide-react';

import { dimensionText, percentText } from '@/lib/shell/copyFormat';
import { DialogButtons, Dialog, DraftNumberInput, ToggleGroup } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import type { GuideOrientation } from '@/model/Guide';

import { NEW_GUIDE_DIALOG_COPY, axisClampedNoticeText } from './newGuideDialogCopy';

const PREVIEW_BOX_W = 56;
const PREVIEW_BOX_H = 40;
const PREVIEW_PAD = 3;

function GuidePreviewSchematic({
  documentHeight,
  documentWidth,
  orientation,
  position,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  orientation: GuideOrientation;
  position: number;
}) {
  const safeW = documentWidth && documentWidth > 0 ? documentWidth : 4;
  const safeH = documentHeight && documentHeight > 0 ? documentHeight : 3;
  const maxW = PREVIEW_BOX_W - PREVIEW_PAD * 2;
  const maxH = PREVIEW_BOX_H - PREVIEW_PAD * 2;
  const scale = Math.min(maxW / safeW, maxH / safeH);
  const w = Math.max(12, Math.round(safeW * scale));
  const h = Math.max(12, Math.round(safeH * scale));
  const x = Math.round((PREVIEW_BOX_W - w) / 2);
  const y = Math.round((PREVIEW_BOX_H - h) / 2);
  const maxAxis = orientation === 'vertical' ? documentWidth : documentHeight;
  const ratio = maxAxis && maxAxis > 0 ? Math.min(1, Math.max(0, position / maxAxis)) : 0.5;
  const guideX = x + ratio * w;
  const guideY = y + ratio * h;

  return (
    <svg
      aria-hidden="true"
      className="h-10 w-14 shrink-0"
      data-new-guide-preview="true"
      viewBox={`0 0 ${PREVIEW_BOX_W.toString()} ${PREVIEW_BOX_H.toString()}`}
    >
      <rect
        fill="var(--bg-elevated)"
        height={h}
        rx={2}
        stroke="var(--hairline)"
        strokeWidth={1}
        width={w}
        x={x}
        y={y}
      />
      {orientation === 'vertical' ? (
        <line
          stroke="var(--accent)"
          strokeWidth={1.5}
          x1={guideX}
          x2={guideX}
          y1={y}
          y2={y + h}
        />
      ) : (
        <line
          stroke="var(--accent)"
          strokeWidth={1.5}
          x1={x}
          x2={x + w}
          y1={guideY}
          y2={guideY}
        />
      )}
    </svg>
  );
}

export function NewGuideDialog({
  documentHeight,
  documentWidth,
  onOpenChange,
  onOrientationChange,
  onPositionChange,
  onSubmit,
  open,
  orientation,
  position,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  onOpenChange: (open: boolean) => void;
  onOrientationChange: (orientation: GuideOrientation) => void;
  onPositionChange: (position: number) => void;
  onSubmit: (position: number) => string | void;
  open: boolean;
  orientation: GuideOrientation;
  position: number;
}) {
  const positionId = useId();
  const maximum = orientation === 'vertical' ? documentWidth : documentHeight;
  const axisLabel = orientation === 'vertical' ? 'X position' : 'Y position';
  const positionInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const clampedByEnterRef = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setError(null);
      setNotice(null);
    }
  }, [open]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setError(null);
      setNotice(null);
    }
    onOpenChange(nextOpen);
  };
  const submit = (coordinate: number) => {
    const result = onSubmit(coordinate);
    setError(typeof result === 'string' ? result : null);
  };

  const subtitle = documentWidth !== null && documentHeight !== null
    ? dimensionText(documentWidth, documentHeight)
    : undefined;
  const roundedPosition = Math.round(position);
  const ratio = maximum !== null && maximum > 0 ? Math.min(1, Math.max(0, position / maximum)) : null;

  return (
    <Dialog
      icon={Ruler}
      initialFocusRef={positionInputRef}
      onOpenChange={handleOpenChange}
      open={open}
      subtitle={subtitle}
      title="New Guide"
      tone="tool"
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (maximum === null) return;
          submit(position);
        }}
      >
        <div className="grid grid-cols-[84px_1fr] items-center gap-2" data-new-guide-row="orientation">
          <span className="text-[12px] text-secondary">Orientation</span>
          <div className="flex items-center">
            <ToggleGroup
              coarse="floor"
              items={[
                {
                  icon: <SeparatorVertical aria-hidden="true" className="h-3.5 w-3.5" />,
                  label: 'Vertical',
                  value: 'vertical',
                },
                {
                  icon: <SeparatorHorizontal aria-hidden="true" className="h-3.5 w-3.5" />,
                  label: 'Horizontal',
                  value: 'horizontal',
                },
              ]}
              label="Guide orientation"
              onValueChange={(value) => {
                setError(null);
                const next = value === 'horizontal' ? 'horizontal' : 'vertical';
                const nextMaximum = next === 'vertical' ? documentWidth : documentHeight;
                // A tall document switched to the short axis used to strand a
                // position the dialog would then refuse to submit.
                // The clamp says why, like a typed value that clamps.
                if (nextMaximum !== null && position > nextMaximum) {
                  onPositionChange(nextMaximum);
                  setNotice(axisClampedNoticeText(
                    next === 'vertical' ? 'X position' : 'Y position',
                    position,
                    nextMaximum,
                    next === 'vertical' ? 'width' : 'height',
                  ));
                } else {
                  setNotice(null);
                }
                onOrientationChange(next);
              }}
              value={orientation}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="grid grid-cols-[84px_1fr] items-center gap-2" data-new-guide-row="position">
            <label className="text-[12px] text-secondary" htmlFor={positionId}>{axisLabel}</label>
            <div className="flex min-w-0 items-center gap-2">
              <div className="min-w-0 flex-1">
                <DraftNumberInput
                  aria-label={axisLabel}
                  className="h-8 px-2.5 text-[13px]"
                  id={positionId}
                  inputRef={positionInputRef}
                  label=""
                  max={maximum ?? 16384}
                  min={0}
                  onClamp={(typed, committed) => {
                    // Read by onEnterCommit in the same keystroke, then dropped, so a clamp on blur never holds a later Enter.
                    clampedByEnterRef.current = true;
                    queueMicrotask(() => { clampedByEnterRef.current = false; });
                    setNotice(clampNoticeText(axisLabel, typed, committed, 'px'));
                  }}
                  onCommit={(value) => {
                    setError(null);
                    setNotice(null);
                    onPositionChange(value);
                  }}
                  // The first Enter on an out-of-range entry only shows the reason; the next one adds the guide.
                  onEnterCommit={maximum === null ? undefined : (value) => {
                    const held = clampedByEnterRef.current;
                    clampedByEnterRef.current = false;
                    if (!held) submit(value);
                  }}
                  onInput={() => setError(null)}
                  value={position}
                />
              </div>
              <span aria-hidden="true" className="shrink-0 text-[12px] text-muted">px</span>
            </div>
          </div>
          {notice ? (
            <div className="pl-[92px]">
              <ClampNotice text={notice} />
            </div>
          ) : null}
        </div>
        <div className="flex items-center gap-3 rounded-floating bg-control-fill px-3 py-2.5">
          <GuidePreviewSchematic
            documentHeight={documentHeight}
            documentWidth={documentWidth}
            orientation={orientation}
            position={position}
          />
          <div className="min-w-0 flex-1">
            <div className="numeric text-[12px] font-medium tabular-nums text-primary">
              {orientation === 'vertical' ? 'Vertical at x = ' : 'Horizontal at y = '}
              {roundedPosition.toString()} px
            </div>
            {ratio !== null && maximum !== null ? (
              <div className="numeric text-[11px] leading-4 tabular-nums text-muted">
                {percentText(ratio)} of {maximum.toLocaleString('en-US')} px {orientation === 'vertical' ? 'width' : 'height'}
              </div>
            ) : null}
          </div>
        </div>
        {error ? (
          <div className="flex items-start gap-2 rounded-floating bg-danger-surface px-3 py-2 text-[12px] leading-5 text-primary" role="alert">
            <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" strokeWidth={2} />
            <span className="min-w-0 flex-1">{error}</span>
          </div>
        ) : null}
        <DialogButtons
          actionLabel="Add Guide"
          disabled={maximum === null}
          disabledReason={NEW_GUIDE_DIALOG_COPY.noDocumentReason}
          onCancel={() => handleOpenChange(false)}
        />
      </form>
    </Dialog>
  );
}
