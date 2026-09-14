import { useRef } from 'react';

import { DialogButtons, Dialog, NumberInput } from '@/ui/primitives';
import { selectionAdjustSummary, type SelectionAdjustKind } from '@/lib/selection/selectionAdjust';

const selectionAdjustLabels: Record<SelectionAdjustKind, string> = {
  feather: 'Feather Selection',
  grow: 'Grow Selection',
  shrink: 'Shrink Selection',
  border: 'Border Selection',
};

export function SelectionAdjustDialog({
  documentHeight,
  documentWidth,
  kind,
  onOpenChange,
  onRadiusChange,
  onSubmit,
  open,
  radius,
  selectionBounds,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  kind: SelectionAdjustKind;
  onOpenChange: (open: boolean) => void;
  onRadiusChange: (radius: number) => void;
  onSubmit: () => void;
  open: boolean;
  radius: number;
  selectionBounds: { x: number; y: number; w: number; h: number } | null;
}) {
  const radiusInputRef = useRef<HTMLInputElement>(null);
  const title = selectionAdjustLabels[kind];
  const summary = selectionAdjustSummary({
    documentHeight,
    documentWidth,
    kind,
    radius,
    selectionBounds,
  });

  return (
    <Dialog initialFocusRef={radiusInputRef} open={open} onOpenChange={onOpenChange} title={title}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <NumberInput
          inputRef={radiusInputRef}
          label="Radius"
          max={1024}
          min={0}
          onChange={(event) => onRadiusChange(Math.max(0, Number(event.currentTarget.value)))}
          value={radius}
        />
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">Selection result guide</div>
          <div className="numeric break-words text-primary">{summary}</div>
        </div>
        <DialogButtons actionLabel="Apply" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
