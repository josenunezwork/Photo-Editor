import { useId, useRef, useState, type ReactNode, type RefObject } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { clsx } from 'clsx';

import { ColorPickerPanel, normalizeHex, useColorPickVisit } from './ColorPickerPopover';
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
  /** The picker opens beside the panel the swatch lies in, for a panel whose own words and buttons are needed while picking. */
  besidePanel?: boolean;
  /** Whether a settled pick joins Recent Colors immediately; defaults to false inside dialogs so Cancel leaves recent colors unchanged. */
  rememberRecent?: boolean;
}

const SWATCH_COPY = {
  current: (hex: string) => `Current color ${hex}`,
  mixed: 'Mixed colors',
  picker: (label: string) => `${label} picker`,
} as const;

/**
 * A 22px colour swatch (dialog-language.md "Controls"): a hairline ring and a 3px gap frame the colour. A click opens
 * the app's own picker popover (ColorPickerPopover.tsx). A click outside, or Enter, keeps the new
 * colour; Esc puts the old one back (an Esc while a field holds a draft only reverts that draft). A colour typed and
 * entered while the picker stays open is a yes: Esc then goes back no further than that one. Focus returns to the swatch.
 */
export function ColorSwatch({ alpha = false, besidePanel = false, className, fill = false, description, disabled = false, disabledReason, hideLabel = false, label, mixed = false, onCancel, onChange, onClose, onOpenChange: onOpenChanged, rememberRecent, tooltip, value }: ColorSwatchProps) {
  const descriptionId = useId();
  const reasonId = useId();
  const valueId = useId();
  const reason = disabled ? disabledReason?.trim() || null : null;
  const describedBy = clsx(description ? descriptionId : null, reason ? reasonId : null) || undefined;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<Element | null>(null);
  const visit = useColorPickVisit({
    mixed,
    onCancel,
    onChange,
    onClose,
    rememberRecent: () => rememberRecent ?? trigger.current?.closest('[role="dialog"], [role="alertdialog"]') === null,
    value,
  });

  const onOpenChange = (next: boolean) => {
    if (next && (disabled || reason)) return;
    if (next) {
      if (besidePanel) panel.current = trigger.current?.closest('[role="dialog"]') ?? trigger.current;
      visit.begin();
    } else {
      visit.end();
    }
    setOpen(next);
    onOpenChanged?.(next);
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
          ref={trigger}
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
      {besidePanel && open ? <Popover.Anchor virtualRef={panel as RefObject<Element>} /> : null}
      <Popover.Portal>
        <Popover.Content
          align="start"
          aria-label={SWATCH_COPY.picker(label)}
          className="z-dialog max-h-[var(--radix-popover-content-available-height)] origin-[var(--radix-popover-content-transform-origin)] overflow-y-auto overscroll-contain rounded-floating border border-hairline bg-elevated p-3 text-primary shadow-floating data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
          collisionPadding={12}
          {...visit.contentProps}
          side={besidePanel ? 'left' : 'bottom'}
          sideOffset={6}
        >
          <ColorPickerPanel
            alpha={alpha}
            mixed={mixed}
            {...visit.panelProps}
            onDone={() => onOpenChange(false)}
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
