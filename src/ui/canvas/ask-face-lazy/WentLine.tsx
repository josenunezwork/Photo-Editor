import { useEffect, useRef } from 'react';

import { subscribeKeptPhotoSettled, type KeptPhotoId } from '@/state/projectLongStep';
import { BUTTON_PRIMARY } from '@/ui/primitives/buttonStyles';

import { ASK_FACE_COPY as COPY } from './askFaceCopy';

/** Where a kept set went. It leaves by itself as soon as any of its kept photos is taken back, or none of them can be undone any more. */
export function WentLine({ className, kept, onClose, projectId, words }: { readonly className: string; /** The kept photos `words` speaks of, across every press of Keep. */ readonly kept: readonly KeptPhotoId[]; readonly onClose: () => void; /** Empty: it lies in no project. */ readonly projectId: string; readonly words: string }) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    if (!projectId || kept.length === 0) return undefined;
    const remaining = new Set(kept);
    return subscribeKeptPhotoSettled((project, refId, tile, outcome) => {
      if (project !== projectId) return;
      const matches = [...remaining].filter(one => one.id === refId && (tile === undefined || one.tile === tile));
      if (matches.length === 0) return;
      if (outcome === 'undone') { close.current(); return; }
      for (const one of matches) remaining.delete(one);
      if (remaining.size === 0) close.current();
    });
  }, [kept, projectId]);
  return <div className="flex items-center gap-2"><p className={`${className} flex-1`} role="status">{words}</p><button className={BUTTON_PRIMARY} data-ask-face-first="true" onClick={onClose} type="button">{COPY.okay}</button></div>;
}
