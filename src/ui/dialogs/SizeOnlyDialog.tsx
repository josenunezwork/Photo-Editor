import { useRef, useState, type Ref } from 'react';
import { Link2, Unlink2 } from 'lucide-react';

import { DialogButtons, Dialog, DraftNumberInput, Tooltip, TooltipIconButton } from '@/ui/primitives';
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
  /**
   * The change the dialog would make. Null while nothing changes: no line shows
   * and the action is off. Absent (no document): no line, action unchanged.
   */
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
  // MenuBar passes null exactly when the fields hold the document's own size;
  // applying then only added an empty history row. Undefined (no document)
  // leaves the action as it was.
  const unchanged = sizeHint === null;

  return (
    <Dialog initialFocusRef={widthInputRef} open={open} onOpenChange={onOpenChange} title={title}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (unchanged) return;
          onSubmit();
        }}
      >
        <SizeFields
          aspectLink={
            aspectLocked !== undefined && onAspectLockedChange
              ? { locked: aspectLocked, onLockedChange: onAspectLockedChange }
              : undefined
          }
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
        {sizeHint ? (
          <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
            <div className="text-muted">{summaryLabel}</div>
            <div className="numeric break-words text-primary">{sizeHint}</div>
          </div>
        ) : null}
        <DialogButtons
          actionLabel={actionLabel}
          disabled={unchanged}
          disabledReason="Change the width or height first."
          onCancel={() => onOpenChange(false)}
        />
      </form>
    </Dialog>
  );
}

/** Pixel bounds of the W and H fields. */
const SIZE_MIN_PX = 1;
const SIZE_MAX_PX = 16384;

/**
 * Why a typed number became a different one: "Width set to the 16,384 px
 * maximum." `unit` is appended to the bound when given.
 */
export function clampNoticeText(field: string, typed: number, committed: number, unit = ''): string {
  const bound = committed.toLocaleString('en-US') + (unit ? ' ' + unit : '');
  return field + ' set to the ' + bound + (typed > committed ? ' maximum.' : ' minimum.');
}

/** The one-line reason under a field that clamped a typed value. */
export function ClampNotice({ text }: { text: string | null }) {
  return text ? (
    <p aria-atomic="true" className="numeric text-[11px] leading-4 text-secondary" role="status">
      {text}
    </p>
  ) : null;
}

export function SizeFields({
  aspectLink,
  height,
  notice: controlledNotice,
  onHeightChange,
  onNoticeChange,
  onWidthChange,
  width,
  widthInputRef,
}: {
  /**
   * A chain-link toggle between W and H that keeps the two in proportion. Absent
   * (New Document) the fields render exactly as a plain two-column pair.
   */
  aspectLink?: { locked: boolean; onLockedChange: (locked: boolean) => void };
  height: number;
  /**
   * The clamp reason shown under the pair, when the parent owns it (New
   * Document clears it from its presets). Absent, the fields keep their own.
   */
  notice?: string | null;
  onHeightChange: (height: number) => void;
  onNoticeChange?: (notice: string | null) => void;
  onWidthChange: (width: number) => void;
  width: number;
  /** Lands on the W input so a dialog can open ready to retype the width. */
  widthInputRef?: Ref<HTMLInputElement>;
}) {
  // Draft-then-commit, not per-keystroke: Backspace used to resolve to
  // Number('') === 0 and snap the field to 1, dragging the linked dimension with
  // it under the proportions link, and nothing clamped an over-large entry, so
  // the Result guide could describe a size the dialog would then refuse.
  // The clamp itself is said out loud: typing 20000 used to show 16384 with no
  // reason, and 99999 over 16384 looked like ignored keystrokes.
  const [ownNotice, setOwnNotice] = useState<string | null>(null);
  const notice = onNoticeChange ? (controlledNotice ?? null) : ownNotice;
  const setNotice = onNoticeChange ?? setOwnNotice;
  const commitWidth = (next: number) => {
    setNotice(null);
    onWidthChange(next);
  };
  const commitHeight = (next: number) => {
    setNotice(null);
    onHeightChange(next);
  };
  const widthField = (
    <div className="flex min-w-0 items-center gap-2">
      <div className="min-w-0 flex-1">
        <DraftNumberInput
          aria-label="Width in pixels"
          inputRef={widthInputRef}
          label="Width"
          min={SIZE_MIN_PX}
          max={SIZE_MAX_PX}
          onClamp={(typed, committed) => setNotice(clampNoticeText('Width', typed, committed, 'px'))}
          onCommit={commitWidth}
          value={width}
        />
      </div>
      <span className="text-[11px] text-secondary">px</span>
    </div>
  );
  const heightField = (
    <div className="flex min-w-0 items-center gap-2">
      <div className="min-w-0 flex-1">
        <DraftNumberInput
          aria-label="Height in pixels"
          label="Height"
          min={SIZE_MIN_PX}
          max={SIZE_MAX_PX}
          onClamp={(typed, committed) => setNotice(clampNoticeText('Height', typed, committed, 'px'))}
          onCommit={commitHeight}
          value={height}
        />
      </div>
      <span className="text-[11px] text-secondary">px</span>
    </div>
  );
  if (!aspectLink) {
    return (
      <>
        <div className="grid grid-cols-2 gap-3">
          {widthField}
          {heightField}
        </div>
        <ClampNotice text={notice} />
      </>
    );
  }
  const { locked, onLockedChange } = aspectLink;
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
        {widthField}
        {/* The name stays "Keep proportions" in both states; aria-pressed carries on/off. */}
        <TooltipIconButton
          active={locked}
          className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          label="Keep proportions"
          onClick={() => onLockedChange(!locked)}
          side="bottom"
          size="sm"
          tooltip={locked ? 'Keep proportions' : 'Proportions unlinked'}
        >
          {locked ? <Link2 aria-hidden size={14} /> : <Unlink2 aria-hidden size={14} />}
        </TooltipIconButton>
        {heightField}
      </div>
      <ClampNotice text={notice} />
    </>
  );
}
