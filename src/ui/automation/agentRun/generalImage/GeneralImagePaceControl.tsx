import type { GeneralImagePace } from '@/lib/automation/generalImage/types';
import { Select } from '@/ui/primitives/Select';
import { GENERAL_IMAGE_COPY as SHARED_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_PROGRESS_COPY as COPY, generalImagePaceMeaning } from './generalImageSetupCopy';

export function GeneralImagePaceControl({ id, pace, disabled = false, onPaceChange }: Readonly<{ id: string; pace: GeneralImagePace; disabled?: boolean; onPaceChange: (pace: GeneralImagePace) => void }>) {
  const descriptionId = `${id}-description`;
  return <div className="grid gap-1 sm:grid-cols-[13rem_minmax(0,1fr)] sm:items-end sm:gap-2"><div className="grid gap-1 text-[11px] font-medium text-secondary">{COPY.pace}<Select label={COPY.pace} describedBy={descriptionId} className="min-h-7 [@media(pointer:coarse)]:min-h-11" value={pace} disabled={disabled} onChange={value => onPaceChange(value as GeneralImagePace)} options={[{ value: 'until-accepted', label: SHARED_COPY.paceUntilAccepted }, { value: 'until-complete', label: SHARED_COPY.paceUntilComplete }, { value: 'each-candidate', label: SHARED_COPY.paceEachCandidate }]} /></div><p id={descriptionId} className="text-[11px] leading-4 text-secondary">{generalImagePaceMeaning(pace)}</p></div>;
}
