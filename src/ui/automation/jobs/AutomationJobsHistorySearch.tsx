import { useRef } from 'react';

import {
  AUTOMATION_JOBS_HISTORY_SEARCH_COPY,
  automationJobsHistorySearchCount,
} from './automationJobsCopy';

export function AutomationJobsHistorySearch({
  disabled,
  onQueryChange,
  query,
  total,
  visible,
}: {
  readonly disabled: boolean;
  readonly onQueryChange: (query: string) => void;
  readonly query: string;
  readonly total: number;
  readonly visible: number;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  return (
    <div className="mb-3 rounded border border-border bg-input p-3">
      <label
        className="text-[11px] font-medium text-primary"
        htmlFor="automation-jobs-history-search"
      >
        {AUTOMATION_JOBS_HISTORY_SEARCH_COPY.label}
      </label>
      <div className="mt-1 flex flex-wrap gap-2">
        <input
          aria-controls="automation-jobs-history-results"
          className="control-field focus-ring h-7 min-w-0 flex-1 rounded bg-control-fill px-3 text-[12px] text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:opacity-45 [@media(pointer:coarse)]:h-11"
          disabled={disabled}
          id="automation-jobs-history-search"
          maxLength={100}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={AUTOMATION_JOBS_HISTORY_SEARCH_COPY.placeholder}
          ref={inputRef}
          type="search"
          value={disabled ? '' : query}
        />
        {query && !disabled ? (
          <button
            className="btn btn-quiet focus-ring mo-press min-h-7 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            onClick={() => {
              onQueryChange('');
              inputRef.current?.focus({ preventScroll: true });
            }}
            type="button"
          >
            {AUTOMATION_JOBS_HISTORY_SEARCH_COPY.clear}
          </button>
        ) : null}
      </div>
      {query.trim() && !disabled ? (
        <p className="mt-2 text-[11px] text-secondary" role="status">
          {automationJobsHistorySearchCount(visible, total)}
        </p>
      ) : null}
    </div>
  );
}
