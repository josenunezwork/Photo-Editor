import { useEffect, useRef, useState } from 'react';

import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { Dialog } from '@/ui/primitives';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';

import { LOCAL_IMAGE_REVIEW_COPY as COPY } from './localImageReviewCopy';

function localPngUrl(pixels: GeneralImagePixels): string | null {
  const data = decodeGeneralImagePixels(pixels);
  if (data === null) return null;
  return URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(encodeRgba8Png({ data, width: pixels.width, height: pixels.height }))], { type: 'image/png' }));
}

export function LocalImageReview({ source, candidate }: Readonly<{ source: GeneralImagePixels; candidate: GeneralImagePixels }>) {
  const [open, setOpen] = useState(false);
  const [fit, setFit] = useState(false);
  const [urls, setUrls] = useState<Readonly<{ source: string; candidate: string }> | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const sourceUrl = localPngUrl(source); const candidateUrl = localPngUrl(candidate);
    if (sourceUrl === null || candidateUrl === null) {
      if (sourceUrl !== null) URL.revokeObjectURL(sourceUrl);
      if (candidateUrl !== null) URL.revokeObjectURL(candidateUrl);
      return undefined;
    }
    setUrls({ source: sourceUrl, candidate: candidateUrl });
    return () => { URL.revokeObjectURL(sourceUrl); URL.revokeObjectURL(candidateUrl); setUrls(null); };
  }, [candidate, open, source]);

  return <><button type="button" className={ASK_CONTROL_CLASS} onClick={() => setOpen(true)}>{COPY.open}</button>
    <Dialog open={open} onOpenChange={setOpen} initialFocusRef={closeRef} title={COPY.title} description={COPY.description} surfaceWidthClass="w-[min(96vw,1100px)]" surfaceClassName="max-h-[92vh]">
      <div className="flex flex-wrap gap-2"><button type="button" className={ASK_CONTROL_CLASS} onClick={() => setFit(false)} aria-pressed={!fit}>{COPY.native}</button><button type="button" className={ASK_CONTROL_CLASS} onClick={() => setFit(true)} aria-pressed={fit}>{COPY.fit}</button></div>
      <div role="region" tabIndex={0} aria-label={COPY.title} className="mt-3 max-h-[65vh] overflow-auto rounded border border-border p-2 focus-ring">{urls ? <div className="grid gap-4"><figure className="grid gap-1"><figcaption className="text-[12px] text-primary">{COPY.source}</figcaption><img alt={COPY.source} src={urls.source} className={fit ? 'h-auto max-w-full' : 'h-auto max-w-none'} /></figure><figure className="grid gap-1"><figcaption className="text-[12px] text-primary">{COPY.candidate}</figcaption><img alt={COPY.candidate} src={urls.candidate} className={fit ? 'h-auto max-w-full' : 'h-auto max-w-none'} /></figure></div> : null}</div>
      <div className="mt-4 flex justify-end"><button ref={closeRef} type="button" className={ASK_CONTROL_CLASS} onClick={() => setOpen(false)}>{COPY.close}</button></div>
    </Dialog></>;
}
