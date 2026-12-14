import { useId, type ReactNode } from 'react';

import { clsx } from 'clsx';

import { Tooltip } from './Tooltip';

interface ColorSwatchProps {
  /** `#rrggbb`. */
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
}

/**
 * A 22px colour swatch (dialog-language.md "Controls"). The app has no colour-picker popover of its own yet, so the
 * swatch is the native colour input, drawn by the control baseline: the OS well's bezel is gone, a hairline ring and a
 * 3px gap frame the colour, and a click opens the platform picker. When an in-app picker lands, only this file changes.
 */
export function ColorSwatch({ className, description, disabled = false, disabledReason, hideLabel = false, label, onChange, value }: ColorSwatchProps) {
  const descriptionId = useId();
  const reasonId = useId();
  const reason = disabled ? disabledReason?.trim() || null : null;
  const describedBy = clsx(description ? descriptionId : null, reason ? reasonId : null) || undefined;
  const row = (
    <label className={clsx('inline-flex min-h-7 items-center gap-2 text-[12px] text-primary', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}>
      <input
        aria-describedby={describedBy}
        aria-disabled={reason ? 'true' : undefined}
        aria-label={hideLabel ? label : undefined}
        disabled={disabled && !reason}
        onChange={(event) => { if (!reason) onChange(event.target.value); }}
        // The native picker opens on click; a refused swatch must not open it.
        onClick={(event) => { if (reason) event.preventDefault(); }}
        type="color"
        value={value}
      />
      {hideLabel ? null : <span className={clsx('min-w-0', disabled && 'opacity-40')}>{label}</span>}
    </label>
  );
  // Description and reason sit outside the <label> so they describe the swatch instead of joining its name.
  return (
    <div className={clsx('inline-flex flex-col', className)}>
      {reason ? <Tooltip content={reason} side="top">{row}</Tooltip> : row}
      {description ? <span className={hideLabel ? 'sr-only' : 'pl-8 text-[11px] text-secondary'} id={descriptionId}>{description}</span> : null}
      {reason ? <span className="sr-only" id={reasonId}>{reason}</span> : null}
    </div>
  );
}
