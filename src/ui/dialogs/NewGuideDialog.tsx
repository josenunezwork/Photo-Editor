import { useEffect, useRef, useState } from 'react';

import { DialogButtons, Dialog, DraftNumberInput, Select } from '@/ui/primitives';
import type { GuideOrientation } from '@/model/Guide';

import { NEW_GUIDE_DIALOG_COPY, axisClampedNoticeText } from './newGuideDialogCopy';
import { ClampNotice, clampNoticeText } from './SizeOnlyDialog';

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

  return (
    <Dialog initialFocusRef={positionInputRef} open={open} onOpenChange={handleOpenChange} title="New Guide">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (maximum === null) return;
          submit(position);
        }}
      >
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Orientation</span>
          <Select
            label="Guide orientation"
            onChange={(value) => {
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
            options={[
              { value: 'vertical', label: 'Vertical' },
              { value: 'horizontal', label: 'Horizontal' },
            ]}
            value={orientation}
          />
        </div>
        <DraftNumberInput
          inputRef={positionInputRef}
          label={axisLabel}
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
        <ClampNotice text={notice} />
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">Canvas guide</div>
          <div className="numeric text-primary">
            {orientation === 'vertical' ? 'Vertical at x = ' : 'Horizontal at y = '}
            {Math.round(position).toString()} px
          </div>
        </div>
        {error ? (
          <div className="rounded border border-danger bg-danger-surface px-3 py-2 text-[11px] leading-5 text-primary" role="alert">
            {error}
          </div>
        ) : null}
        <DialogButtons actionLabel="Add Guide" disabled={maximum === null} disabledReason={NEW_GUIDE_DIALOG_COPY.noDocumentReason} onCancel={() => handleOpenChange(false)} />
      </form>
    </Dialog>
  );
}
