import { useCallback, useRef, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';

import { Search, X } from 'lucide-react';

import { Tooltip } from './Tooltip';

interface SearchInputProps extends Pick<InputHTMLAttributes<HTMLInputElement>,
  'aria-activedescendant' | 'aria-autocomplete' | 'aria-controls' | 'aria-describedby' | 'aria-expanded'
  | 'onCompositionEnd' | 'onCompositionStart' | 'onKeyDown' | 'role'> {
  className?: string;
  clearLabel?: string;
  countLabel?: string;
  countTooltip?: ReactNode;
  disabled?: boolean;
  disabledLabel?: string;
  disabledTooltip?: ReactNode;
  /**
   * Lands on the `<input>` itself, so a dialog can open on this field: the
   * frame is a `<label>`, and a label is not focusable, so handing a dialog's
   * `initialFocusRef` anything else calls `.focus()` on nothing.
   */
  inputRef?: Ref<HTMLInputElement>;
  label: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  placeholder: string;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
  value: string;
}

/**
 * The frame owns the coarse-pointer floor, so no caller passes a height through
 * `className`: a 28px frame is below the 44px touch target the rest of the
 * product meets, and the field inside it fills the frame at both pointers.
 */
const searchInputFrameClassName =
  'control-field focus-ring-within flex h-7 items-center gap-2 rounded border border-control bg-input px-2 text-secondary hover:bg-hover transition-[background,border,box-shadow] duration-150 ease-pro [@media(pointer:coarse)]:h-11';

export function SearchInput({
  'aria-activedescendant': activeDescendant,
  'aria-autocomplete': autoComplete,
  'aria-controls': controls,
  'aria-describedby': describedBy,
  'aria-expanded': expanded,
  className,
  clearLabel = 'Clear search',
  countLabel,
  countTooltip,
  disabled = false,
  disabledLabel,
  disabledTooltip,
  inputRef,
  label,
  onChange,
  onClear,
  onCompositionEnd,
  onCompositionStart,
  onKeyDown,
  placeholder,
  role,
  tooltipSide = 'bottom',
  value,
}: SearchInputProps) {
  const frameClassName = className ? searchInputFrameClassName + ' ' + className : searchInputFrameClassName;
  // The clear button exists only while there is text, so clearing unmounts the
  // focused button and focus would fall to <body>. Seat focus on the field first,
  // for every caller, before `onClear` empties it.
  const ownInputRef = useRef<HTMLInputElement | null>(null);
  const setInputRef = useCallback((node: HTMLInputElement | null) => {
    ownInputRef.current = node;
    if (typeof inputRef === 'function') inputRef(node);
    else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = node;
  }, [inputRef]);
  const clear = useCallback(() => {
    try { ownInputRef.current?.focus({ preventScroll: true }); } catch { /* Clearing still runs if focus is refused. */ }
    onClear?.();
  }, [onClear]);

  if (disabled && disabledTooltip) {
    return (
      <Tooltip content={disabledTooltip} side={tooltipSide}>
        <div
          aria-disabled="true"
          aria-label={disabledLabel ?? label}
          className={frameClassName + ' focus-ring cursor-not-allowed opacity-60'}
          role="searchbox"
          tabIndex={0}
        >
          <Search aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
          <span className="min-w-0 flex-1 truncate px-1 text-[12px] text-muted">{placeholder}</span>
        </div>
      </Tooltip>
    );
  }

  // A <label> rather than a <div>: the frame's padding and its magnifier are
  // 4px and 14px of the control that focused nothing, on every pointer. The
  // `aria-label` below still names the field, so the count span inside this
  // frame can never become its accessible name. The disabled branch above stays
  // a <div role="searchbox"> — there is no control for a label to point at.
  return (
    <label className={frameClassName}>
      <Search aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
      <input
        aria-activedescendant={activeDescendant}
        aria-autocomplete={autoComplete}
        aria-controls={controls}
        aria-describedby={describedBy}
        aria-expanded={expanded}
        aria-label={label}
        className="h-full min-w-0 flex-1 rounded bg-transparent px-1 text-[12px] text-primary outline-none placeholder:text-muted"
        onChange={(event) => onChange(event.currentTarget.value)}
        onCompositionEnd={onCompositionEnd}
        onCompositionStart={onCompositionStart}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        ref={setInputRef}
        role={role}
        type="search"
        value={value}
      />
      {value && onClear ? (
        <button
          aria-label={clearLabel}
          className="focus-ring grid h-6 w-6 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={clear}
          type="button"
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      ) : null}
      {countLabel && countTooltip ? (
        <Tooltip content={countTooltip} side={tooltipSide}>
          <span className="numeric min-w-10 rounded text-right text-[10px] text-muted">
            {countLabel}
          </span>
        </Tooltip>
      ) : countLabel ? (
        <span className="numeric min-w-10 text-right text-[10px] text-muted">{countLabel}</span>
      ) : null}
    </label>
  );
}
