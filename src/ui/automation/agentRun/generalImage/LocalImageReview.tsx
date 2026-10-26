import { useRef, useState } from 'react';

import type { GeneralImageMeasurement, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { Dialog } from '@/ui/primitives';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';

import { LOCAL_IMAGE_REVIEW_COPY as COPY } from './localImageReviewCopy';
import { GeneralImageCompareView } from './GeneralImageCompareView';

export function LocalImageReview({ source, candidate, candidateId = 'candidate', mask = null, measurement = { changedPixels: 0, totalPixels: source.width * source.height, meanAbsoluteDelta: 0, maxOutsideMaskDelta: null, opaquePixels: 0 } }: Readonly<{ source: GeneralImagePixels; candidate: GeneralImagePixels; candidateId?: string; mask?: GeneralImagePixels | null; measurement?: GeneralImageMeasurement }>) {
  const [open, setOpen] = useState(false);
  const [fit, setFit] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  return <><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => setOpen(true)}>{COPY.open}</button>
    <Dialog open={open} onOpenChange={setOpen} initialFocusRef={closeRef} title={COPY.title} description={COPY.description} surfaceWidthClass="w-[min(96vw,1100px)]" surfaceClassName="max-h-[92vh]">
      <div className="flex min-h-11 flex-wrap items-center gap-2" role="group" aria-label={COPY.viewSize}><span className="text-[11px] font-medium text-secondary">{COPY.viewSize}</span><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => setFit(false)} aria-pressed={!fit}>{COPY.native}</button><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => setFit(true)} aria-pressed={fit}>{COPY.fit}</button><span className="text-[11px] text-secondary">{fit ? COPY.fitHint : COPY.nativeHint}</span></div>
      <div role="region" tabIndex={0} aria-label={COPY.title} className="mt-3 max-h-[65vh] overflow-auto rounded border border-border p-2 focus-ring"><GeneralImageCompareView source={source} candidate={candidate} candidateId={candidateId} mask={mask} measurement={measurement} size="native" fit={fit} /></div>
      <div className="mt-4 flex justify-end"><button ref={closeRef} type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => setOpen(false)}>{COPY.close}</button></div>
    </Dialog></>;
}
