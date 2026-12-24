import { useCallback, useRef, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from 'react';

import { Search, X } from 'lucide-react';

import { BUTTON_ICON_SMALL } from '@/ui/primitives/buttonStyles';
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
 * Styled on `bg-control-fill` (no border at rest, `hover:bg-control-fill-hover`
 * when enabled) to match the kit inputs and opt out of the legacy dark-theme
 * `bg-input` / `border-control` well override in `src/index.css`.
 */
const searchInputFrameBaseClassName =
  'group/search control-field focus-ring-within [@media(prefers-contrast:no-preference)]:focus-within:!outline-1 [@media(prefers-contrast:no-preference)]:focus-within:!-outline-offset-1 focus-within:bg-control-fill-hover flex h-7 items-center gap-1 rounded bg-control-fill pl-2 text-secondary transition-[background-color,box-shadow] duration-150 ease-pro [@media(pointer:coarse)]:h-11';

const searchInputCountClassName = 'numeric min-w-10 shrink-0 pl-1 text-right text-[11px] text-muted';

export function SearchInput({
  'aria-activedescendant': activeDescendant,
  'aria-autocomplete': autoComplete,
  'aria-controls': controls,
  'aria-describedby': describedBy,
  'aria-expanded': expanded,
  className,
  clearLabel = 'Clear Search',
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
  const enabledFrameClassName = className
    ? searchInputFrameBaseClassName + ' hover:bg-control-fill-hover ' + className
    : searchInputFrameBaseClassName + ' hover:bg-control-fill-hover';
  const disabledFrameClassName = className
    ? searchInputFrameBaseClassName + ' focus-ring cursor-not-allowed opacity-dim ' + className
    : searchInputFrameBaseClassName + ' focus-ring cursor-not-allowed opacity-dim';
  // The clear button exists only while there is text, so clearing unmounts the
  // focused button and focus would fall to <body>. Seat focus on the field first,
  // for every caller, before `onClear` empties it.
  const ownInputRef = useRef<HTMLInputElement | null>(null);
  const setInputRef = useCallback((node: HTMLInputElement | null) => {
    ownInputRef.current = node;
    if (typeof inputRef === 'function') inputRef(node);
    else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = node;
  }, [inputRef]);
  const empty = useCallback(() => { if (onClear) onClear(); else onChange(''); }, [onChange, onClear]);
  const clear = useCallback(() => {
    try { ownInputRef.current?.focus({ preventScroll: true }); } catch { /* Clearing still runs if focus is refused. */ }
    empty();
  }, [empty]);

  // Escape clears first and blurs on the second press, like a pro editor's filter field. A caller that
  // already claimed the key (`preventDefault` or `stopPropagation`) keeps it, and an IME candidate
  // window's Escape belongs to the IME.
  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.key !== 'Escape' || event.defaultPrevented || event.isPropagationStopped()
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.currentTarget.value) {
      event.preventDefault();
      event.stopPropagation();
      empty();
    } else {
      event.currentTarget.blur();
    }
  }, [empty, onKeyDown]);

  if (disabled && disabledTooltip) {
    return (
      <Tooltip content={disabledTooltip} side={tooltipSide}>
        <div
          aria-disabled="true"
          aria-label={disabledLabel ?? label}
          className={disabledFrameClassName}
          role="searchbox"
          tabIndex={0}
        >
          <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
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
    <label className={enabledFrameClassName}>
      <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted group-focus-within/search:text-primary" />
      <input
        aria-activedescendant={activeDescendant}
        aria-autocomplete={autoComplete}
        aria-controls={controls}
        aria-describedby={describedBy}
        aria-expanded={expanded}
        aria-label={label}
        className="h-full min-w-0 flex-1 rounded bg-transparent px-1 text-[12px] text-primary outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-cancel-button]:appearance-none"
        onChange={(event) => onChange(event.currentTarget.value)}
        onCompositionEnd={onCompositionEnd}
        onCompositionStart={onCompositionStart}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        ref={setInputRef}
        role={role}
        type="search"
        value={value}
      />
      {countLabel && countTooltip ? (
        <Tooltip content={countTooltip} side={tooltipSide}>
          <span className={searchInputCountClassName + ' rounded'}>
            {countLabel}
          </span>
        </Tooltip>
      ) : countLabel ? (
        <span className={searchInputCountClassName}>{countLabel}</span>
      ) : null}
      {/* Last, so it is always in the same place, whatever the count beside it says. */}
      {value ? (
        <Tooltip content={clearLabel} side={tooltipSide}>
          <button
            aria-label={clearLabel}
            className={BUTTON_ICON_SMALL + ' mr-0.5'}
            onClick={clear}
            type="button"
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </Tooltip>
      ) : <span aria-hidden="true" className="w-1 shrink-0" />}
    </label>
  );
}
