import { useEffect, useRef, useState } from 'react';

import type { AskLivePicture } from '@/lib/automation/askLive/askLiveEvents';

import { ASK_FACE_COPY as COPY } from './askFaceCopy';

/** Twice what it is drawn at. */
const HIGH = 224;

/** What the work has in hand, small. The picture before it stays until the next one can be drawn, and there is no empty place before the first. */
export function AskFaceOnTheWay({ picture }: { readonly picture: AskLivePicture }) {
  const ref = useRef<HTMLCanvasElement>(null), [isThere, setThere] = useState(false);
  useEffect(() => {
    let isWanted = true;
    void picture().then((bitmap) => {
      const canvas = ref.current, scale = Math.min(1, HIGH / bitmap.height);
      if (isWanted && canvas) {
        canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const at = canvas.getContext('2d');
        if (at) { at.imageSmoothingQuality = 'high'; at.drawImage(bitmap, 0, 0, canvas.width, canvas.height); }
        setThere(true);
      }
      bitmap.close();
    }).catch(() => undefined);
    return () => { isWanted = false; };
  }, [picture]);
  return (
    <figure className={isThere ? 'flex shrink-0 flex-col gap-1' : 'hidden'} data-ask-on-the-way={isThere || undefined}>
      <canvas aria-label={COPY.onTheWay} className="max-h-28 max-w-40 rounded" height={1} ref={ref} role="img" width={1} />
      <figcaption aria-hidden="true" className="text-center text-[11px] leading-[14px] text-secondary">{COPY.notFinished}</figcaption>
    </figure>
  );
}
