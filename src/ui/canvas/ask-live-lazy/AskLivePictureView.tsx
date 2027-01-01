import { useEffect, useRef } from 'react';

import type { AskLivePicture } from '@/lib/automation/askLive/askLiveEvents';

/** A small picture, made when it is first shown. Give it a new `key` for another picture. */
export function AskLivePictureView({ className, edge = 320, label, load }: { /** The most pixels it is drawn with each way. */ readonly edge?: number; readonly className: string; /** Empty when the words beside it say the same. */ readonly label: string; readonly load: AskLivePicture }) {
  const ref = useRef<HTMLCanvasElement>(null), loadRef = useRef(load);
  useEffect(() => {
    let live = true;
    void loadRef.current().then((bitmap) => {
      const canvas = ref.current, scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      if (live && canvas) {
        canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const at = canvas.getContext('2d');
        if (at) { at.imageSmoothingQuality = 'high'; at.drawImage(bitmap, 0, 0, canvas.width, canvas.height); }
      }
      bitmap.close();
    }).catch(() => undefined);
    return () => { live = false; };
  }, [edge]);
  return <canvas aria-hidden={label === '' || undefined} aria-label={label || undefined} className={className} height={1} ref={ref} role={label === '' ? undefined : 'img'} width={1} />;
}
