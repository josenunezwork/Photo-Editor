import { forwardRef, useCallback, useRef, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';

import { clsx } from 'clsx';

import { useLabelScrub } from './labelScrub';
import { numberInputDisabledLabel, numberInputDisplayValue } from './numberInputMeta';
import { Tooltip } from './Tooltip';

export interface NumberInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /**
   * Set by {@link DraftNumberInput} while an uncommitted draft is held, so a
   * dialog can let that draft own the first Escape instead of dismissing.
   * Declared here because `data-*` is not part of `InputHTMLAttributes`.
   */
  'data-draft-active'?: 'true';
  disabledTooltip?: ReactNode;
  /**
   * Lands on the `<input>` itself.
   *
   * The component's own `forwardRef` targets the `<label>`, which layout callers
   * depend on — but a label is not focusable, so handing that ref to a dialog's
   * `initialFocusRef` calls `.focus()` on nothing and lets focus escape the
   * dialog entirely. A dialog that wants to open on this field uses this ref.
   */
  inputRef?: Ref<HTMLInputElement>;
  label: string;
  /**
   * Dragging the visible label scrubs the value (`useLabelScrub`). Only for a
   * field that commits once when it loses focus; `DraftNumberInput` opts in.
   */
  scrub?: boolean;
  tooltip?: ReactNode;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
  /**
   * `field` (default) is the filled 28px field. `inline` is the value printed on an adjustment's label row: no fill
   * until hovered or focused, so the row reads as a label and a figure, and a click types into it.
   */
  variant?: 'field' | 'inline';
}

// dialog-language.md "Controls": filled (`control-fill`), no border, 8px radius, right-aligned figures; hover lifts the
// fill, focus draws the accent ring and keeps the fill.
const FIELD_CLASS = 'h-7 w-full rounded bg-control-fill px-2 hover:bg-control-fill-hover disabled:hover:bg-control-fill';
const INLINE_CLASS = 'h-6 w-[7ch] min-w-[3ch] max-w-[9ch] supports-[field-sizing:content]:w-auto [field-sizing:content] rounded bg-transparent px-1 text-secondary hover:bg-control-fill-hover focus:bg-control-fill focus:text-primary disabled:hover:bg-transparent';

export const NumberInput = forwardRef<HTMLLabelElement, NumberInputProps>(function NumberInput({
  disabledTooltip,
  inputRef,
  label,
  className,
  scrub = false,
  tooltip,
  tooltipSide = 'bottom',
  variant = 'field',
  ...props
}, ref) {
  const disabled = Boolean(props.disabled);
  const fieldRef = useRef<HTMLInputElement | null>(null);
  const setFieldRef = useCallback((node: HTMLInputElement | null) => {
    fieldRef.current = node;
    if (typeof inputRef === 'function') inputRef(node);
    else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = node;
  }, [inputRef]);
  const labelScrub = useLabelScrub(fieldRef, scrub && !disabled && label !== '');
  const inputClassName = clsx(
    'control-field focus-ring numeric min-w-0 text-right text-[12px] tabular-nums text-primary transition-colors duration-150 ease-pro disabled:cursor-not-allowed disabled:opacity-40',
    variant === 'inline' ? INLINE_CLASS : FIELD_CLASS,
    disabled && 'cursor-not-allowed opacity-40',
    className,
  );
  const disabledTooltipContent = disabledTooltip ?? tooltip;
  // Two Inspector cells pass `label=""` because the row above already prints
  // the label. An empty span plus its gap still spent 40px of a 56px or 68px
  // grid track, which is what truncated the value the field exists to state.
  // A present label now sizes to its own text above a 24px floor instead of a
  // hard 32px: "R" stops spending 39% of an 82px Color cell, and "Width %"
  // stops wrapping onto a second line in the Inspector. The floor keeps
  // single-character labels in a column across a mixed X / Y / Deg row.
  const labelSpan = label ? (
    <span
      className={clsx('min-w-[24px] shrink-0 whitespace-nowrap text-secondary', labelScrub && 'cursor-ew-resize touch-none select-none')}
      data-scrub-label={labelScrub ? '' : undefined}
      {...labelScrub}
    >
      {label}
    </span>
  ) : null;

  if (disabled && disabledTooltipContent) {
    const displayValue = numberInputDisplayValue(props.value, props.placeholder);

    return (
      <Tooltip content={disabledTooltipContent} side={tooltipSide}>
        <label
          aria-disabled="true"
          aria-label={numberInputDisabledLabel(label, props['aria-label'], displayValue)}
          aria-valuetext={displayValue || undefined}
          className="focus-ring flex min-w-0 items-center gap-2 text-[11px] text-secondary"
          ref={ref}
          role="spinbutton"
          tabIndex={0}
        >
          {labelSpan}
          {/*
            The refusal pattern swaps the disabled control for a focusable span carrying the same
            class. `h-7 w-full` are inert on an inline box, so the stand-in collapsed to
            shrink-wrapped text where the live field is a 28px box: it has to declare its own box.
            The utilities go here rather than into `inputClassName`, which the live <input> at the
            bottom of this file shares — `display: flex` on an <input> is not a no-op in Chromium.
          */}
          <span className={clsx(inputClassName, 'flex items-center justify-end')}>{displayValue}</span>
        </label>
      </Tooltip>
    );
  }

  const control = (
    <label className="flex min-w-0 items-center gap-2 text-[11px] text-secondary" ref={ref}>
      {labelSpan}
      <input
        className={inputClassName}
        ref={setFieldRef}
        type="number"
        {...props}
      />
    </label>
  );

  return tooltip ? <Tooltip content={tooltip} side={tooltipSide}>{control}</Tooltip> : control;
});
