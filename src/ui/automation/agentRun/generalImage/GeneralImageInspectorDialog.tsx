import { generalImageInspectionCapture } from '@/lib/automation/generalImage/nativeInspection';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { GeneralImageNativeInspection } from './GeneralImageNativeInspection';
import { useRef, useState } from 'react';
import { Dialog } from '@/ui/primitives/Dialog';
import { GeneralImageCompareView } from './GeneralImageCompareView';
import type { GeneralImageCandidateInspectorProps } from './GeneralImageCandidateInspector';
import { GENERAL_IMAGE_INSPECTOR_COPY as COPY } from './generalImageInspectorCopy';

/** Inspection releases its temporary image URLs when the retained pair closes. */
export function GeneralImageInspectorDialog({ source, candidate, candidateId, candidateLabel, onClose }: Readonly<GeneralImageCandidateInspectorProps & { onClose: () => void }>) {
  const [fit, setFit] = useState(true);
  const focus = useRef<HTMLInputElement>(null);
  const capture = generalImageInspectionCapture(source);
  const native = !fit && capture?.scaledPhoto?.downscaled ? capture : null;
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }} title={COPY.title}
    description={COPY.description} initialFocusRef={focus} surfaceWidthClass="w-[min(1120px,calc(100vw-24px))]">
    <div className="grid min-w-0 gap-2">
      <p className="break-words text-[13px] font-medium text-primary">{candidateLabel}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-secondary">
        <p>{COPY.sourceDimensions(source.width, source.height)}</p>
        <p>{COPY.candidateDimensions(candidate.width, candidate.height)}</p>
      </div>
      <p className="text-[12px] leading-5 text-secondary">{capture?.scaledPhoto?.downscaled ? COPY.nativeDimensions(capture.scaledPhoto.documentWidth, capture.scaledPhoto.documentHeight) : COPY.resolution}</p>
      <Checkbox rowClassName="min-h-11" className="w-fit" inputRef={focus} checked={fit} label={COPY.fit} onChange={event => setFit(event.target.checked)} />
      <div className="max-h-[calc(100vh-300px)] min-w-0 overflow-auto pb-2">
        {native ? <GeneralImageNativeInspection capture={native} candidate={candidate} /> : <GeneralImageCompareView source={source} candidate={candidate} candidateId={candidateId} mask={null} size="native" fit={fit} />}
      </div>
    </div>
  </Dialog>;
}
