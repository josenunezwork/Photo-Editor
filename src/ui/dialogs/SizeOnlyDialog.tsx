import { useRef, type Ref } from 'react';

import { DialogButtons, Dialog, DraftNumberInput, Tooltip } from '@/ui/primitives';
import type { CanvasAnchor } from '@/model/EditorValueTypes';

const canvasAnchorOptions: Array<{ value: CanvasAnchor; label: string }> = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top', label: 'Top' },
  { value: 'top-right', label: 'Top right' },
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom', label: 'Bottom' },
  { value: 'bottom-right', label: 'Bottom right' },
];

interface SizeOnlyDialogProps {
  actionLabel: string;
  anchor?: CanvasAnchor;
  aspectLocked?: boolean;
  height: number;
  onAnchorChange?: (anchor: CanvasAnchor) => void;
  onAspectLockedChange?: (locked: boolean) => void;
  onHeightChange: (height: number) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  onWidthChange: (width: number) => void;
  open: boolean;
  /** The change the dialog would make; null or absent while nothing changes, and then no line shows. */
  sizeHint?: string | null;
  summaryLabel?: string;
  title: string;
  width: number;
}

export function SizeOnlyDialog({
  actionLabel,
  anchor,
  aspectLocked,
  height,
  onAnchorChange,
  onAspectLockedChange,
  onHeightChange,
  onOpenChange,
  onSubmit,
  onWidthChange,
  open,
  sizeHint,
  summaryLabel = 'Result',
  title,
  width,
}: SizeOnlyDialogProps) {
  const widthInputRef = useRef<HTMLInputElement>(null);

  return (
    <Dialog initialFocusRef={widthInputRef} open={open} onOpenChange={onOpenChange} title={title}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <SizeFields
          height={height}
          onHeightChange={onHeightChange}
          onWidthChange={onWidthChange}
          width={width}
          widthInputRef={widthInputRef}
        />
        {anchor && onAnchorChange ? (
          <div className="grid grid-cols-[72px_1fr] items-center gap-2">
            <span className="text-[11px] text-muted">Anchor</span>
            {/*
              * The pad sizes to its own cells: 3 buttons + 2 gaps + 2 paddings.
              * At 82px it could not hold them — 24px buttons in 22px of cell —
              * so the declared 4px gutter was eaten by the overflow.
              *   fine:   3x24 + 2x4 + 2x4 =  88
              *   coarse: 3x36 + 2x4 + 2x4 = 124
              */}
            <div className="grid h-[88px] w-[88px] grid-cols-3 grid-rows-3 gap-1 rounded border border-border bg-input p-1 [@media(pointer:coarse)]:h-[124px] [@media(pointer:coarse)]:w-[124px]">
              {canvasAnchorOptions.map((option) => (
                <Tooltip content={option.label} key={option.value} side="bottom">
                  <button
                    aria-label={'Anchor ' + option.label}
                    aria-pressed={option.value === anchor}
                    className={[
                      'focus-ring grid h-6 w-6 place-items-center rounded border transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9',
                      option.value === anchor
                        ? 'border-accent-muted bg-accent-muted text-accent-hover'
                        : 'border-border bg-panel text-muted hover:bg-hover hover:text-primary',
                    ].join(' ')}
                    onClick={() => onAnchorChange(option.value)}
                    type="button"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  </button>
                </Tooltip>
              ))}
            </div>
          </div>
        ) : null}
        {aspectLocked !== undefined && onAspectLockedChange ? (
          <label className="focus-ring-within flex min-h-8 cursor-pointer items-center gap-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:min-h-11">
            <input
              checked={aspectLocked}
              className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
              onChange={(event) => onAspectLockedChange(event.currentTarget.checked)}
              type="checkbox"
            />
            <span>Constrain proportions</span>
          </label>
        ) : null}
        {sizeHint ? (
          <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
            <div className="text-muted">{summaryLabel}</div>
            <div className="numeric break-words text-primary">{sizeHint}</div>
          </div>
        ) : null}
        <DialogButtons actionLabel={actionLabel} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

export function SizeFields({
  height,
  onHeightChange,
  onWidthChange,
  width,
  widthInputRef,
}: {
  height: number;
  onHeightChange: (height: number) => void;
  onWidthChange: (width: number) => void;
  width: number;
  /** Lands on the W input so a dialog can open ready to retype the width. */
  widthInputRef?: Ref<HTMLInputElement>;
}) {
  // Draft-then-commit, not per-keystroke: Backspace used to resolve to
  // Number('') === 0 and snap the field to 1, dragging the linked dimension with
  // it under Constrain proportions, and nothing clamped an over-large entry, so
  // the Result guide could describe a size the dialog would then refuse.
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1">
          <DraftNumberInput aria-label="Width in pixels" inputRef={widthInputRef} label="Width" min={1} max={16384} onCommit={onWidthChange} value={width} />
        </div>
        <span className="text-[11px] text-secondary">px</span>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1">
          <DraftNumberInput aria-label="Height in pixels" label="Height" min={1} max={16384} onCommit={onHeightChange} value={height} />
        </div>
        <span className="text-[11px] text-secondary">px</span>
      </div>
    </div>
  );
}
