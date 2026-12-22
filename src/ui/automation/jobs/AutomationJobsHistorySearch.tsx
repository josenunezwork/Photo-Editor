import { SearchInput } from '@/ui/primitives/SearchInput';

import {
  AUTOMATION_JOBS_HISTORY_SEARCH_COPY,
  automationJobsHistorySearchCount
} from './automationJobsDialogCopy';

const QUERY_LIMIT = 100;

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
  return (
    <div className="mb-2">
      <SearchInput
        aria-controls="automation-jobs-history-results"
        disabled={disabled}
        disabledTooltip={AUTOMATION_JOBS_HISTORY_SEARCH_COPY.waiting}
        label={AUTOMATION_JOBS_HISTORY_SEARCH_COPY.label}
        onChange={(value) => onQueryChange(value.slice(0, QUERY_LIMIT))}
        onClear={() => onQueryChange('')}
        placeholder={AUTOMATION_JOBS_HISTORY_SEARCH_COPY.placeholder}
        value={query}
      />
      {query.trim() && !disabled ? (
        <p className="mt-1.5 text-[11px] text-secondary" role="status">
          {automationJobsHistorySearchCount(visible, total)}
        </p>
      ) : null}
    </div>
  );
}
