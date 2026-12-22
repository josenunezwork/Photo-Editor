import { useRef, useState } from 'react';

import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { Dialog } from '@/ui/primitives';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';

import { LOCAL_IMAGE_REVIEW_COPY as COPY } from './localImageReviewCopy';
import { GeneralImageCompareView } from './GeneralImageCompareView';

export function LocalImageReview({ source, candidate, candidateId = 'candidate', mask = null }: Readonly<{ source: GeneralImagePixels; candidate: GeneralImagePixels; candidateId?: string; mask?: GeneralImagePixels | null }>) {
  const [open, setOpen] = useState(false);
  const [fit, setFit] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  return <><button type="button" className={`${ASK_CONTROL_CLASS}`} onClick={() => setOpen(true)}>{COPY.open}</button>
    <Dialog open={open} onOpenChange={setOpen} initialFocusRef={closeRef} title={COPY.title} description={COPY.description} surfaceWidthClass="w-[min(1100px,calc(100vw-24px))]">
      <div className="flex min-h-7 flex-wrap items-center gap-2 [@media(pointer:coarse)]:min-h-11" role="group" aria-label={COPY.viewSize}><span className="text-[12px] font-medium text-secondary">{COPY.viewSize}</span><button type="button" className={`btn btn-ghost focus-ring mo-press inline-flex h-7 items-center rounded px-3 text-[12px] font-medium [@media(pointer:coarse)]:min-h-11 transition-colors duration-150 ease-pro ${!fit ? 'bg-accent-surface-strong text-primary' : 'bg-transparent text-secondary hover:bg-button-fill hover:text-primary'}`} onClick={() => setFit(false)} aria-pressed={!fit}>{COPY.native}</button><button type="button" className={`btn btn-ghost focus-ring mo-press inline-flex h-7 items-center rounded px-3 text-[12px] font-medium [@media(pointer:coarse)]:min-h-11 transition-colors duration-150 ease-pro ${fit ? 'bg-accent-surface-strong text-primary' : 'bg-transparent text-secondary hover:bg-button-fill hover:text-primary'}`} onClick={() => setFit(true)} aria-pressed={fit}>{COPY.fit}</button><span className="text-[12px] text-secondary">{fit ? COPY.fitHint : COPY.nativeHint}</span></div>
      <div role="region" tabIndex={0} aria-label={COPY.title} className="mt-3 max-h-[calc(100vh-220px)] overflow-auto rounded bg-inset p-2 focus-ring"><GeneralImageCompareView source={source} candidate={candidate} candidateId={candidateId} mask={mask} size="native" fit={fit} /></div>
      <div className="mt-4 flex justify-end"><button ref={closeRef} type="button" className={`${ASK_CONTROL_CLASS}`} onClick={() => setOpen(false)}>{COPY.close}</button></div>
    </Dialog></>;
}
