import type { GeneralImagePace } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_COPY as SHARED_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_PROGRESS_COPY as COPY, generalImagePaceMeaning } from './generalImageSetupCopy';

export function GeneralImagePaceControl({ id, pace, disabled = false, onPaceChange }: Readonly<{ id: string; pace: GeneralImagePace; disabled?: boolean; onPaceChange: (pace: GeneralImagePace) => void }>) {
  const descriptionId = `${id}-description`;
  return <div className="grid gap-1 sm:grid-cols-[13rem_minmax(0,1fr)] sm:items-end sm:gap-2"><label className="grid gap-1 text-[11px] font-medium text-secondary" htmlFor={id}>{COPY.pace}<select id={id} aria-describedby={descriptionId} className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] font-normal text-primary" value={pace} disabled={disabled} onChange={event => onPaceChange(event.target.value as GeneralImagePace)}><option value="until-accepted">{SHARED_COPY.paceUntilAccepted}</option><option value="until-complete">{SHARED_COPY.paceUntilComplete}</option><option value="each-candidate">{SHARED_COPY.paceEachCandidate}</option></select></label><p id={descriptionId} className="text-[11px] leading-4 text-secondary">{generalImagePaceMeaning(pace)}</p></div>;
}
