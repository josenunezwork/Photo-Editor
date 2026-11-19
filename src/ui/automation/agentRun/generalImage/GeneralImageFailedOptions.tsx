import type { GeneralImageHumanOptionFailure } from '@/lib/automation/generalImage/types';
import { generalImageCandidateCostFits } from '@/lib/automation/generalImage/candidateOptions';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_CANDIDATE_COPY as COPY } from './generalImageCandidateCopy';
import { GeneralImagePaidHoldDisclosure, pendingPaidActionSummary } from './generalImagePaidDisclosure';

export function GeneralImageFailedOptions({ failures, cost, remaining, busy, onRetry }: Readonly<{
  failures: readonly GeneralImageHumanOptionFailure[]; cost?: number | null; remaining: number; busy: boolean; onRetry: (option: number) => void;
}>) {
  const fits = generalImageCandidateCostFits(1, cost, remaining);
  const retryOptionSummary = pendingPaidActionSummary({
    entry: 'retry-option',
    allowImageServices: Boolean(cost && cost > 0),
    perImageMicros: cost,
  });
  return <div className="grid gap-2" data-general-image-failed-options="true">
    {failures.map(failure => <div key={failure.option} className="grid gap-1">
      <p className="text-[12px] text-primary">{COPY.failedOption(failure.option, failure.kind, failure.dispatch)}</p>
      <p className="text-[11px] text-secondary">{cost ? COPY.retryCost(cost) : COPY.retryCostUnknown}</p>
      <GeneralImagePaidHoldDisclosure entry="retry-option" summary={retryOptionSummary} />
      {cost && !fits ? <p className="text-[11px] text-secondary">{COPY.retryOverLimit}</p> : null}
      <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={busy || !fits} onClick={() => onRetry(failure.option)}>{COPY.retryOption(failure.option)}</button>
    </div>)}
  </div>;
}
