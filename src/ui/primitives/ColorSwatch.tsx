import { useId, useRef, useState, type ReactNode } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { clsx } from 'clsx';

import { ColorPickerPanel, normalizeHex, rememberPickerColor } from './ColorPickerPopover';
import { escapeBelongsToActiveDraft } from './draftInput';
import { Tooltip } from './Tooltip';

interface ColorSwatchProps {
  /** `#rrggbb` (or `#rrggbbaa` with `alpha`). */
  value: string;
  onChange: (value: string) => void;
  /** Accessible name; shown beside the swatch unless `hideLabel`. */
  label: string;
  hideLabel?: boolean;
  description?: ReactNode;
  disabled?: boolean;
  /** Why the swatch is off; it stays focusable, refuses to open and says why (the `DialogButtons` pattern). */
  disabledReason?: string;
  className?: string;
  /**
   * The things this swatch colors differ: it shows "—" on no color, and picking any color sets them all. `value` stands
   * for only one of them, so hold ticks until `onClose` or pass `onCancel`: Escape could not put the others back.
   */
  mixed?: boolean;
  /** Show the opacity strip; `value` and `onChange` then carry `#rrggbbaa`. */
  alpha?: boolean;
  /** Called once when the picker closes after the colour was changed (the commit moment; `onChange` is every tick). Not after Escape. */
  onClose?: (value: string) => void;
  /**
   * Escape was pressed and no colour was confirmed with Enter: put back the colour the picker opened with. Runs before `onOpenChange(false)`. Without it the
   * starting colour goes through `onChange`; a control that writes History passes its own, so a cancelled pick leaves no step.
   */
  onCancel?: () => void;
  /** Called on every open and close, for controls that group a pick's ticks into one gesture. */
  onOpenChange?: (open: boolean) => void;
  /** The trigger is a plain colour fill that fills its parent (the parent sets size, border and radius). */
  fill?: boolean;
  /** Says what the swatch is, in place of its bare hex. A parent never wraps the swatch in a second tooltip. */
  tooltip?: { content: string; side: 'right' | 'top' };
}

const SWATCH_COPY = {
  current: (hex: string) => `Current color ${hex}`,
  mixed: 'Mixed colors',
  picker: (label: string) => `${label} picker`,
} as const;

/**
 * A 22px colour swatch (dialog-language.md "Controls"): a hairline ring and a 3px gap frame the colour. A click opens
 * the app's own picker popover (ColorPickerPopover.tsx). A click outside, or Enter in a value field, keeps the new
 * colour; Esc puts the old one back (an Esc while a field holds a draft only reverts that draft). A colour typed and
 * entered while the picker stays open is a yes: Esc then goes back no further than that one. Focus returns to the swatch.
 */
export function ColorSwatch({ alpha = false, className, fill = false, description, disabled = false, disabledReason, hideLabel = false, label, mixed = false, onCancel, onChange, onClose, onOpenChange: onOpenChanged, tooltip, value }: ColorSwatchProps) {
  const descriptionId = useId();
  const reasonId = useId();
  const valueId = useId();
  const reason = disabled ? disabledReason?.trim() || null : null;
  const describedBy = clsx(description ? descriptionId : null, reason ? reasonId : null) || undefined;
  const [open, setOpen] = useState(false);
  const openedWith = useRef(value);
  const latest = useRef(value);
  const eyedropping = useRef(false);
  const cancelled = useRef(false);
  // Over mixed colors a pick counts even when it is the first of them.
  const pickedOverMixed = useRef(false);
  /** The colour last confirmed with Enter in this visit, and whether another was tried after it. */
  const confirmed = useRef<string | null>(null);
  const triedSince = useRef(false);
  latest.current = value;

  const onOpenChange = (next: boolean) => {
    if (next && (disabled || reason)) return;
    if (next) {
      openedWith.current = value;
      cancelled.current = false;
      pickedOverMixed.current = false;
      confirmed.current = null;
      triedSince.current = false;
    } else {
      eyedropping.current = false;
      // Only a colour the user actually picked joins the recent row. Run onClose before
      // rememberPickerColor so callers with an owned recent-color workflow commit once cleanly.
      if (!cancelled.current && (latest.current !== openedWith.current || pickedOverMixed.current)) { onClose?.(latest.current); rememberPickerColor(latest.current); }
    }
    setOpen(next);
    onOpenChanged?.(next);
  };
  /** Radix closes the popover right after this. */
  const cancelPick = () => {
    if (confirmed.current !== null) {
      // Not a cancel: the close that follows settles the confirmed colour, before React has rendered it back into `value`.
      if (triedSince.current) {
        onChange(confirmed.current);
        latest.current = confirmed.current;
      }
      return;
    }
    cancelled.current = true;
    if (onCancel) onCancel();
    else if (latest.current !== openedWith.current) onChange(openedWith.current);
  };

  const shown = normalizeHex(value, alpha) ?? value;
  const labelText = hideLabel ? null : <span className={clsx('min-w-0', disabled && 'opacity-dim')}>{label}</span>;
  const appRow = (
    <label className={clsx('inline-flex items-center gap-2 text-[12px] text-primary', fill ? 'h-full w-full' : 'min-h-7', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}>
      <Popover.Trigger asChild>
        <button
          aria-describedby={clsx(valueId, describedBy)}
          aria-disabled={reason ? 'true' : undefined}
          aria-label={hideLabel ? label : undefined}
          className={clsx(
            fill ? 'focus-ring h-full w-full rounded-[inherit]' : 'focus-ring relative h-[22px] w-[22px] shrink-0 rounded-[7px] p-[3px] transition-shadow duration-[var(--motion-fast)]',
            disabled ? 'cursor-not-allowed opacity-dim' : 'cursor-pointer',
            // One ring at a time: accent while the picker is open, the control edge (stronger on hover) otherwise.
            fill ? ['relative', open && 'after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0_0_2px_var(--accent)]'] : open ? 'shadow-[inset_0_0_0_1.5px_var(--accent)]' : clsx('shadow-[inset_0_0_0_1px_var(--control-edge)]', !disabled && 'hover:shadow-[inset_0_0_0_1px_var(--border-control)]'),
          )}
          data-color-swatch=""
          disabled={disabled && !reason}
          type="button"
        >
          {mixed ? <span aria-hidden="true" className={clsx('grid h-full w-full place-items-center bg-control-fill text-[11px] leading-none text-secondary', fill ? 'rounded-[inherit]' : 'rounded-[4px]')}>—</span>
            : <span aria-hidden="true" className={clsx('block h-full w-full overflow-hidden', fill ? 'rounded-[inherit]' : 'rounded-[4px]', alpha && 'checkerboard')}><span className="block h-full w-full" style={{ backgroundColor: shown.slice(0, 7), opacity: alpha && shown.length === 9 ? parseInt(shown.slice(7), 16) / 255 : 1 }} /></span>}
        </button>
      </Popover.Trigger>
      {labelText}
    </label>
  );
  const row = (
    <Popover.Root onOpenChange={onOpenChange} open={open}>
      {/* One stable wrapper so opening the popover never remounts the trigger; the hex tip hides while it is open. */}
      <Tooltip content={reason ?? (mixed ? SWATCH_COPY.mixed : tooltip?.content ?? <span className="numeric font-mono uppercase">{shown}</span>)} open={!reason && (open || disabled) ? false : undefined} side={tooltip?.side ?? 'top'}>{appRow}</Tooltip>
      <Popover.Portal>
        <Popover.Content
          align="start"
          aria-label={SWATCH_COPY.picker(label)}
          className="z-dialog max-h-[var(--radix-popover-content-available-height)] origin-[var(--radix-popover-content-transform-origin)] overflow-y-auto overscroll-contain rounded-floating border border-hairline bg-elevated p-3 text-primary shadow-floating data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
          collisionPadding={12}
          // The first Escape reverts a half-typed value; the next one closes the picker and drops a colour that was only tried.
          onEscapeKeyDown={(event) => { if (eyedropping.current || escapeBelongsToActiveDraft(event.target)) event.preventDefault(); else cancelPick(); }}
          // OS screen picking blurs the window; keep the popover open until EyeDropper settles.
          onFocusOutside={(event) => { if (eyedropping.current) event.preventDefault(); }}
          onInteractOutside={(event) => { if (eyedropping.current) event.preventDefault(); }}
          sideOffset={6}
        >
          <ColorPickerPanel
            alpha={alpha}
            mixed={mixed}
            onChange={(next) => { pickedOverMixed.current ||= mixed; triedSince.current = true; onChange(next); }}
            onConfirm={(hex) => { confirmed.current = hex; triedSince.current = false; }}
            onDone={() => onOpenChange(false)}
            onEyedroppingChange={(active) => { eyedropping.current = active; }}
            value={value}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
  // Description and reason sit outside the <label> so they describe the swatch instead of joining its name.
  return (
    <div className={clsx('inline-flex flex-col', fill && 'h-full w-full', className)}>
      {row}
      {description ? <span className={hideLabel ? 'sr-only' : 'pl-8 text-[11px] text-secondary'} id={descriptionId}>{description}</span> : null}
      {reason ? <span className="sr-only" id={reasonId}>{reason}</span> : null}
      <span className="sr-only" id={valueId}>{mixed ? SWATCH_COPY.mixed : SWATCH_COPY.current(shown)}</span>
    </div>
  );
}
