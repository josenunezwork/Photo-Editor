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

  return <><button type="button" className={ASK_CONTROL_CLASS} onClick={() => setOpen(true)}>{COPY.open}</button>
    <Dialog open={open} onOpenChange={setOpen} initialFocusRef={closeRef} title={COPY.title} description={COPY.description} surfaceWidthClass="w-[min(96vw,1100px)]" surfaceClassName="max-h-[92vh]">
      <div className="flex flex-wrap gap-2"><button type="button" className={ASK_CONTROL_CLASS} onClick={() => setFit(false)} aria-pressed={!fit}>{COPY.native}</button><button type="button" className={ASK_CONTROL_CLASS} onClick={() => setFit(true)} aria-pressed={fit}>{COPY.fit}</button></div>
      <div role="region" tabIndex={0} aria-label={COPY.title} className="mt-3 max-h-[65vh] overflow-auto rounded border border-border p-2 focus-ring"><GeneralImageCompareView source={source} candidate={candidate} candidateId={candidateId} mask={mask} measurement={measurement} size="native" fit={fit} /></div>
      <div className="mt-4 flex justify-end"><button ref={closeRef} type="button" className={ASK_CONTROL_CLASS} onClick={() => setOpen(false)}>{COPY.close}</button></div>
    </Dialog></>;
}
