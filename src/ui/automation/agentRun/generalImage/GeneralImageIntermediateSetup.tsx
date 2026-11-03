import { useId } from 'react';
import type { GeneralImageAsset, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_INTERMEDIATE_TASK_MAX_PIXELS } from '@/lib/automation/generalImage/intermediateTaskTypes';
import { isGeneralImageWorkerFeatureReady } from '@/lib/automation/generalImage/featureCapabilities';
import { GENERAL_IMAGE_INTERMEDIATE_SETUP_COPY as COPY, generalImageModelMoney } from './generalImageSetupCopy';

export interface GeneralImageIntermediateSetupEligibility {
  readonly worker: GeneralImageWorkerStatus | null;
  readonly source: GeneralImageAsset | null;
  readonly sharePreviews: boolean;
  readonly allowImageServices: boolean;
  readonly maxImageCostMicros: number;
  readonly maxModelCostMicros: number;
  readonly incompatible: boolean;
}

/** Readiness controls intake only; the worker independently admits the initial task grant. */
export function generalImageIntermediateSetupReason(input: GeneralImageIntermediateSetupEligibility): string | null {
  const { worker, source } = input;
  if (!isGeneralImageWorkerFeatureReady(worker, 'intermediate-task') || !worker?.intermediateTask || !worker.imageService) return COPY.unavailable;
  if (!source) return COPY.sourceRequired;
  if (source.width * source.height > Math.min(GENERAL_IMAGE_INTERMEDIATE_TASK_MAX_PIXELS, worker.intermediateTask.maxSourcePixels)) return COPY.sourceTooLarge(GENERAL_IMAGE_INTERMEDIATE_TASK_MAX_PIXELS);
  if (input.incompatible) return COPY.incompatible;
  if (!input.sharePreviews || !input.allowImageServices) return COPY.sharingRequired;
  if (input.maxImageCostMicros < worker.imageService.maxCostMicrosPerCall
    || input.maxModelCostMicros < worker.intermediateTask.reviewCeilingMicros + worker.modelRouting['expert-critic'].maxCostMicrosPerCall) return COPY.allowanceRequired;
  return null;
}

export function GeneralImageIntermediateSetup({ checked, disabled, reason, worker, onChange }: Readonly<{
  checked: boolean;
  disabled: boolean;
  reason: string | null;
  worker: GeneralImageWorkerStatus | null;
  onChange: (enabled: boolean) => void;
}>) {
  const id = useId();
  return <section aria-labelledby={`${id}-title`} className="grid gap-2 border-t border-border py-2">
    <h4 id={`${id}-title`} className="text-[12px] font-medium text-primary">{COPY.title}</h4>
    <label className="flex min-h-11 items-start gap-2 text-[12px] text-primary">
      <input className="focus-ring mt-1 min-h-4 min-w-4" type="checkbox" checked={checked}
        disabled={disabled || reason !== null} aria-describedby={`${id}-meaning ${id}-sharing ${id}-limits${worker?.intermediateTask ? ` ${id}-reviewer` : ''}${reason ? ` ${id}-reason` : ''}`}
        onChange={event => onChange(event.target.checked)} />
      <span>{COPY.enable}</span>
    </label>
    <p id={`${id}-meaning`} className="text-[11px] leading-4 text-secondary">{COPY.meaning}</p>
    <p id={`${id}-sharing`} className="text-[11px] leading-4 text-secondary">{COPY.sharing}</p>
    {worker?.intermediateTask ? <p id={`${id}-reviewer`} className="break-words text-[11px] leading-4 text-secondary">{COPY.reviewer(worker.intermediateTask.reviewerModel, generalImageModelMoney(worker.intermediateTask.reviewCeilingMicros))}</p> : null}
    <p id={`${id}-limits`} className="text-[11px] leading-4 text-secondary">{COPY.limits}</p>
    {reason ? <p id={`${id}-reason`} className="text-[11px] leading-4 text-secondary">{reason}</p> : null}
  </section>;
}
