import { forwardRef, useCallback, useEffect, useRef, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';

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
  /** Set beside it: the typed number is not in the app yet (`useDraftSubmitGuard`). */
  'data-unsettled-number'?: 'true';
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
  /**
   * Types as text (`inputMode="decimal"`, still `role="spinbutton"`) so the field can hold arithmetic such as
   * "120+15" or "*2"; a native number input refuses those characters. Set by {@link DraftNumberInput} `math`.
   */
  expression?: boolean;
  label: string;
  /**
   * Dragging the visible label scrubs the value (`useLabelScrub`). Only for a
   * field that commits once when it loses focus; `DraftNumberInput` opts in.
   */
  scrub?: boolean;
  /**
   * Double-clicking the visible label resets the field, like an adjustment row's name. The label then rests muted and
   * reads brighter while `edited`, so a glance shows which figures are off their default.
   */
  labelReset?: { readonly edited: boolean; readonly help: string; readonly onReset: () => void };
  tooltip?: ReactNode;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
  /** A quiet unit ("px", "%", "deg") printed inside the field's right edge. Not part of the value; never selected. */
  unit?: string;
  /**
   * `field` (default) is the filled 28px field. `inline` is the value printed on an adjustment's label row: no fill
   * until hovered or focused, so the row reads as a label and a figure, and a click types into it.
   */
  variant?: 'field' | 'inline';
}

// dialog-language.md "Controls": filled (`control-fill`), no border, 8px radius, right-aligned figures; hover lifts the
// fill, focus draws the accent ring and keeps the fill.
const FIELD_CLASS = 'h-7 w-full min-w-0 rounded bg-control-fill px-2 hover:bg-control-fill-hover disabled:hover:bg-control-fill';
const INLINE_CLASS = 'h-6 w-[7ch] min-w-[4.5ch] max-w-[9ch] supports-[field-sizing:content]:w-auto [field-sizing:content] rounded bg-transparent px-1.5 text-secondary hover:bg-control-fill-hover focus:bg-control-fill focus:text-primary disabled:hover:bg-transparent';

// Keys that step a number field; refused on an aria-disabled field so the value cannot move.
const STEP_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown']);

function swallowEdit(event: { preventDefault: () => void }): void {
  event.preventDefault();
}

export const NumberInput = forwardRef<HTMLLabelElement, NumberInputProps>(function NumberInput({
  disabledTooltip,
  expression = false,
  inputRef,
  label,
  labelReset,
  className,
  scrub = false,
  tooltip,
  tooltipSide = 'bottom',
  unit,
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
  // A browser steps a focused number input under the wheel, so scrolling a panel changed the figure. React's own wheel
  // listener is passive and cannot refuse that.
  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return undefined;
    const refuseWheelStep = (event: WheelEvent) => {
      if (field.type === 'number' && field.ownerDocument.activeElement === field) event.preventDefault();
    };
    field.addEventListener('wheel', refuseWheelStep, { passive: false });
    return () => { field.removeEventListener('wheel', refuseWheelStep); };
  }, []);
  const labelScrub = useLabelScrub(fieldRef, scrub && !disabled && label !== '');
  const inputClassName = clsx(
    'control-field focus-ring numeric text-right text-[12px] tabular-nums text-primary transition-colors duration-150 ease-pro disabled:cursor-default disabled:bg-[var(--button-disabled-fill)] disabled:text-[var(--button-disabled-text)] disabled:opacity-100',
    // Refused text keeps its colour (danger red is under the text contrast floor); the ring carries the state.
    'aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-inset aria-[invalid=true]:ring-danger',
    variant === 'inline' ? INLINE_CLASS : FIELD_CLASS,
    // A scrub in progress tints the field (`labelScrub` sets the attribute) and keeps the resize cursor over it.
    'data-[scrubbing]:cursor-ew-resize data-[scrubbing]:bg-accent-surface data-[scrubbing]:text-primary',
    disabled && 'cursor-default bg-[var(--button-disabled-fill)] text-[var(--button-disabled-text)] opacity-100',
    className,
  );
  const disabledTooltipContent = disabledTooltip ?? tooltip;
  const resets = disabled ? undefined : labelReset;
  // Two Inspector cells pass `label=""` because the row above already prints
  // the label. An empty span plus its gap still spent 40px of a 56px or 68px
  // grid track, which is what truncated the value the field exists to state.
  // A present label now sizes to its own text above a 24px floor instead of a
  // hard 32px: "R" stops spending 39% of an 82px Color cell, and "Width %"
  // stops wrapping onto a second line in the Inspector. The floor keeps
  // single-character labels in a column across a mixed X / Y / Deg row.
  const labelSpan = label ? (
    <span
      className={clsx('min-w-[24px] shrink-0 whitespace-nowrap text-secondary', labelScrub && 'cursor-ew-resize touch-none select-none',
        resets && (resets.edited ? '!text-primary' : '!text-muted'))}
      data-edited={resets?.edited ? '' : undefined}
      data-scrub-label={labelScrub ? '' : undefined}
      onDoubleClick={resets?.onReset}
      title={resets?.help}
      {...labelScrub}
    >
      {label}
    </span>
  ) : null;

  // A field disabled with tooltip content stays the same mounted <input>, marked
  // aria-disabled and read-only instead of natively disabled, so a focused field that
  // turns disabled keeps focus and `inputRef` (a dialog's `initialFocusRef`) stays
  // attached. Edits are swallowed here; Tab still reaches the caller. A field disabled
  // without tooltip content keeps native `disabled`.
  const ariaDisabled = disabled && Boolean(disabledTooltipContent);
  const { disabled: nativeDisabled, onBeforeInput, onChange, onKeyDown, onWheel, readOnly, ...inputProps } = props;
  const displayValue = ariaDisabled ? numberInputDisplayValue(props.value, props.placeholder) : '';

  const input = (
    <input
      className={inputClassName}
      ref={setFieldRef}
      type="number"
      {...(expression ? { inputMode: 'decimal' as const, role: 'spinbutton', type: 'text' } : null)}
      {...inputProps}
      aria-disabled={ariaDisabled ? 'true' : props['aria-disabled']}
      aria-label={ariaDisabled ? numberInputDisabledLabel(label, props['aria-label'], displayValue) : props['aria-label']}
      aria-valuetext={ariaDisabled ? displayValue || undefined : props['aria-valuetext']}
      disabled={ariaDisabled ? undefined : nativeDisabled}
      onBeforeInput={ariaDisabled ? swallowEdit : onBeforeInput}
      onChange={ariaDisabled ? undefined : onChange}
      onKeyDown={ariaDisabled ? (event) => {
        if (event.key === 'Tab') onKeyDown?.(event);
        else if (STEP_KEYS.has(event.key)) event.preventDefault();
      } : onKeyDown}
      onWheel={ariaDisabled ? undefined : onWheel}
      readOnly={ariaDisabled || readOnly}
      // Room for the unit printed over the right edge: 8px inset + its own width + 6px gap.
      style={unit ? { paddingRight: `calc(${unit.length}ch + 14px)`, ...props.style } : props.style}
    />
  );
  // The tooltip is anchored on the <input>, the element that takes focus, so the focused
  // field is the one described by it. The wrapper stays whenever either tooltip exists,
  // so turning disabled never re-parents (and so remounts) the field; a state with no
  // tooltip text keeps it shut.
  const fieldTooltip = disabled ? disabledTooltipContent : tooltip;

  const field = tooltip || disabledTooltip ? (
    <Tooltip content={fieldTooltip} open={fieldTooltip ? undefined : false} side={tooltipSide}>{input}</Tooltip>
  ) : input;

  return (
    <label className="flex min-w-0 items-center gap-2 text-[11px] text-secondary" ref={ref}>
      {labelSpan}
      {unit ? (
        <span className={clsx('relative flex min-w-0 items-center', variant === 'inline' ? 'shrink-0' : 'flex-1')}>
          {field}
          <span aria-hidden="true" className="pointer-events-none absolute right-2 select-none text-[11px] text-muted" data-number-unit="">{unit}</span>
        </span>
      ) : field}
    </label>
  );
});
