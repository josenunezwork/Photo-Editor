import { useId, type ReactNode } from 'react';

import { clsx } from 'clsx';

import { ChoiceControl } from './Checkbox';

export interface RadioGroupOption {
  value: string;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  /** Why this option is off; it stays focusable and says so (see `ChoiceControl`). */
  disabledReason?: string;
}

interface RadioGroupProps {
  /** The group's accessible name, and its visible legend unless `hideLabel`. */
  label: string;
  hideLabel?: boolean;
  /** Shared `name` for the native inputs; one is generated when omitted. */
  name?: string;
  value: string;
  options: readonly RadioGroupOption[];
  onValueChange: (value: string) => void;
  orientation?: 'vertical' | 'horizontal';
  disabled?: boolean;
  className?: string;
  /** Size classes for each option row; see `ChoiceControl`. */
  rowClassName?: string;
}

/**
 * Native radios in a `radiogroup`: the browser already roves focus with the arrow keys and keeps one tab stop. Drawn by
 * the control baseline (16px circle; checked = accent with a 6px on-accent dot). For 2-4 visual choices prefer choice
 * cards or a `ToggleGroup`.
 */
export function RadioGroup({ className, disabled = false, hideLabel = false, label, name, onValueChange, options, orientation = 'vertical', rowClassName, value }: RadioGroupProps) {
  const ownName = useId();
  const labelId = useId();
  return (
    <div aria-labelledby={labelId} className={clsx('flex', orientation === 'vertical' ? 'flex-col gap-0.5' : 'flex-wrap gap-x-4 gap-y-1', className)} role="radiogroup">
      <span className={hideLabel ? 'sr-only' : 'w-full text-[11px] text-secondary'} id={labelId}>{label}</span>
      {options.map((option) => (
        <ChoiceControl
          checked={option.value === value}
          description={option.description}
          disabled={disabled || option.disabled}
          disabledReason={option.disabledReason}
          key={option.value}
          label={option.label}
          rowClassName={rowClassName}
          name={name ?? ownName}
          onChange={(event) => { if (event.target.checked) onValueChange(option.value); }}
          type="radio"
          value={option.value}
        />
      ))}
    </div>
  );
}
