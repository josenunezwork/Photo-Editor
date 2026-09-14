import { useRef } from 'react';

import { DialogButtons, Dialog, DraftNumberInput, Select } from '@/ui/primitives';
import type { GuideOrientation } from '@/model/Guide';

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
  onSubmit: () => void;
  open: boolean;
  orientation: GuideOrientation;
  position: number;
}) {
  const maximum = orientation === 'vertical' ? documentWidth : documentHeight;
  const axisLabel = orientation === 'vertical' ? 'X position' : 'Y position';
  const positionInputRef = useRef<HTMLInputElement>(null);

  return (
    <Dialog initialFocusRef={positionInputRef} open={open} onOpenChange={onOpenChange} title="New Guide">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Orientation</span>
          <Select
            label="Guide orientation"
            onChange={(value) => {
              const next = value === 'horizontal' ? 'horizontal' : 'vertical';
              const nextMaximum = next === 'vertical' ? documentWidth : documentHeight;
              // A tall document switched to the short axis used to strand a
              // position the dialog would then refuse to submit.
              if (nextMaximum !== null && position > nextMaximum) {
                onPositionChange(nextMaximum);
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
          onCommit={onPositionChange}
          value={position}
        />
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">Canvas guide</div>
          <div className="numeric text-primary">
            {orientation === 'vertical' ? 'Vertical at x = ' : 'Horizontal at y = '}
            {Math.round(position).toString()} px
          </div>
        </div>
        <DialogButtons actionLabel="Add Guide" disabled={maximum === null} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
