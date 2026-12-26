import { useCallback, useId, useLayoutEffect, useRef, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';

import { clsx } from 'clsx';

import { DotMark, KnobMark, TickMark } from './controlMarks';
import { Tooltip } from './Tooltip';

export interface ChoiceControlProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'children'> {
  /** The visible label; the whole row is the hit target. */
  label: ReactNode;
  /** A quieter second line under the label, tied to the input with `aria-describedby`. */
  description?: ReactNode;
  /**
   * Why the control is off (the `DialogButtons` pattern). With a reason, the input stays focusable
   * (`aria-disabled`, not native `disabled`), refuses the change, shows the reason as a tooltip and describes itself
   * with it. Without one, `disabled` is the native attribute, as before.
   */
  disabledReason?: string;
  inputRef?: Ref<HTMLInputElement>;
  /** Extra classes for the outer wrapper. */
  className?: string;
  /** Size classes for the row (the hit target). Defaults to 32 px, 44 px on a coarse pointer. */
  rowClassName?: string;
}

/**
 * The shared row behind Checkbox, Switch and a RadioGroup option: a real `<input>` (so forms, `event.target.checked`
 * and native keyboard behaviour keep working) whose box is drawn by the control baseline in index.css and whose mark by
 * `controlMarks`, with its label, an
 * optional description and an optional disabled reason.
 */
export function ChoiceControl({
  className,
  description,
  disabled,
  disabledReason,
  inputClassName,
  inputRef,
  label,
  onChange,
  onClick,
  role,
  rowClassName = DEFAULT_ROW_CLASS,
  type,
  ...props
}: ChoiceControlProps & { inputClassName?: string; type: 'checkbox' | 'radio' }) {
  const descriptionId = useId();
  const reasonId = useId();
  const reason = disabled ? disabledReason?.trim() || null : null;
  const describedBy = clsx(props['aria-describedby'], description ? descriptionId : null, reason ? reasonId : null) || undefined;
  const row = (
    <label
      className={clsx('inline-flex items-center gap-2 text-[12px] text-primary', disabled ? 'cursor-not-allowed' : ['cursor-pointer', ROW_HOVER_CLASS], rowClassName)}
      data-disabled={disabled ? '' : undefined}
    >
      <span className="control-mark">
        <input
          {...props}
          aria-describedby={describedBy}
          aria-disabled={reason ? 'true' : props['aria-disabled']}
          className={inputClassName}
          disabled={disabled && !reason}
          // Refused: a no-op handler keeps the input controlled, so React puts the box back after the cancelled click.
          onChange={reason ? refuseChange : onChange}
          onClick={(event) => {
            // A click (or Space) on a refused control would still flip the native box. Controlled, React puts it back
            // from `checked`; uncontrolled, cancelling the click does. (Doing both double-reverts in jsdom.)
            if (reason && props.checked === undefined) event.preventDefault();
            onClick?.(event);
          }}
          ref={inputRef}
          role={role}
          type={type}
        />
        {role === 'switch' ? <KnobMark /> : type === 'radio' ? <DotMark /> : <TickMark />}
      </span>
      <span className={clsx('min-w-0 leading-tight', disabled && 'opacity-dim')}>{label}</span>
    </label>
  );
  // The description and the reason sit outside the <label>, so they describe the input instead of joining its name.
  // A switch track is 30px (index.css) plus the 0.5rem (gap-2) row gap; checkboxes and radios keep pl-6 (16px + 8px).
  const descriptionIndent = role === 'switch' ? 'pl-[calc(30px+0.5rem)]' : 'pl-6';
  return (
    <div className={clsx('inline-flex flex-col', className)}>
      {reason ? <Tooltip content={reason} side="top">{row}</Tooltip> : row}
      {description ? <span className={clsx('-mt-1 pb-1 text-[11px] leading-snug text-secondary', descriptionIndent, disabled && 'opacity-dim')} id={descriptionId}>{description}</span> : null}
      {reason ? <span className="sr-only" id={reasonId}>{reason}</span> : null}
    </div>
  );
}

function refuseChange(): void {}

/** The whole row is the hit target: 32 px on a fine pointer, 44 px on a coarse one. */
export const DEFAULT_ROW_CLASS = 'min-h-8 [@media(pointer:coarse)]:min-h-11';
/** Hover tint on the row; the padding is cancelled by the negative margin so the box does not move. */
export const ROW_HOVER_CLASS = '-mx-1.5 rounded-[6px] px-1.5 transition-colors duration-[var(--motion-fast)] hover:bg-[var(--control-fill-hover)] active:bg-[var(--control-track)]';

export interface CheckboxProps extends ChoiceControlProps {
  /**
   * The mixed state ("some of the selection"). A DOM property, not an attribute, so it is set on the element after
   * each render; `TickMark` draws a dash from `:indeterminate` and assistive tech reads "mixed" from it natively.
   */
  indeterminate?: boolean;
}

export function Checkbox({ indeterminate = false, inputRef, ...props }: CheckboxProps) {
  const own = useRef<HTMLInputElement | null>(null);
  const setRef = useCallback((node: HTMLInputElement | null) => {
    own.current = node;
    if (typeof inputRef === 'function') inputRef(node);
    else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = node;
  }, [inputRef]);
  useLayoutEffect(() => {
    if (own.current) own.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return <ChoiceControl {...props} inputRef={setRef} type="checkbox" />;
}
