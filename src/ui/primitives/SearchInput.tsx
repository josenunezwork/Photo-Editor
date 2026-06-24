import type { ReactNode } from 'react';

import { Search, X } from 'lucide-react';

import { Tooltip } from './Tooltip';

interface SearchInputProps {
  className?: string;
  clearLabel?: string;
  countLabel?: string;
  disabled?: boolean;
  disabledLabel?: string;
  disabledTooltip?: ReactNode;
  label: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  placeholder: string;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
  value: string;
}

const searchInputFrameClassName = 'flex h-8 items-center gap-2 rounded border border-border bg-input px-2 text-secondary';

export function SearchInput({
  className,
  clearLabel = 'Clear search',
  countLabel,
  disabled = false,
  disabledLabel,
  disabledTooltip,
  label,
  onChange,
  onClear,
  placeholder,
  tooltipSide = 'bottom',
  value,
}: SearchInputProps) {
  const frameClassName = className ? searchInputFrameClassName + ' ' + className : searchInputFrameClassName;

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

  return (
    <div className={frameClassName}>
      <Search aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
      <input
        aria-label={label}
        className="focus-ring h-6 min-w-0 flex-1 rounded bg-transparent px-1 text-[12px] text-primary placeholder:text-muted"
        onChange={(event) => onChange(event.currentTarget.value)}
        placeholder={placeholder}
        type="search"
        value={value}
      />
      {value && onClear ? (
        <button
          aria-label={clearLabel}
          className="focus-ring grid h-6 w-6 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={onClear}
          type="button"
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      ) : null}
      {countLabel ? (
        <span className="numeric min-w-10 text-right text-[10px] text-muted">
          {countLabel}
        </span>
      ) : null}
    </div>
  );
}
