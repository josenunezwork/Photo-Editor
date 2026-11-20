import { useSyncExternalStore } from 'react';
import { readGeneralImageCandidateCount, setGeneralImageCandidateCount, subscribeGeneralImageCandidateCount } from '@/lib/automation/generalImage/candidateOptions';
import { GENERAL_IMAGE_CANDIDATE_COPY as COPY } from './generalImageCandidateCopy';

export function useGeneralImageCandidateCount() {
  return useSyncExternalStore(subscribeGeneralImageCandidateCount, readGeneralImageCandidateCount, () => 1 as const);
}

export function GeneralImageCandidateOptions({ ceiling, disabled = false }: Readonly<{ ceiling?: number | null; disabled?: boolean }>) {
  const count = useGeneralImageCandidateCount();
  return <div data-general-image-candidate-options="true" className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-4 text-secondary">
    <div role="group" aria-label={COPY.optionsLabel} className="flex items-center gap-1">
      <span>{COPY.options}</span>
      {([1, 3] as const).map(value => <button key={value} type="button" className={`focus-ring min-h-8 min-w-8 rounded border px-1 ${value === count ? 'border-action-border bg-accent-surface font-medium text-primary' : 'border-transparent hover:bg-hover'}`} disabled={disabled} aria-pressed={value === count} onClick={() => setGeneralImageCandidateCount(value)}>{String(value)}</button>)}
    </div>
    {count === 3 ? <span role="status" className="leading-4">{ceiling ? COPY.cost(ceiling) : COPY.unknownCost}</span> : null}
  </div>;
}
