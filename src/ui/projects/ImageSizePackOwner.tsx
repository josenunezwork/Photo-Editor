import { useEffect, useRef, useState, type ComponentType } from 'react';
import { Dialog } from '@/ui/primitives/Dialog';
import { IMAGE_SIZE_PACK_ENTRY as COPY } from './imageSizePackCopy';

export interface ImageSizePackSurfaceProps { onClose(): void; registerClose(handler: (() => void) | null): void }

/** The shell owns focus while loading; a cancelled import can never mount a later modal. */
export function ImageSizePackOwner({ onClose }: { onClose(): void }) {
  const closeHandler = useRef<(() => void) | null>(null);
  const initialFocus = useRef<HTMLDivElement>(null);
  const [Surface, setSurface] = useState<ComponentType<ImageSizePackSurfaceProps> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true; setFailed(false);
    void import('@/ui/projects/image-size-pack-lazy/ImageSizePack').then(module => {
      if (active) setSurface(() => module.ImageSizePack);
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);
  return <Dialog open initialFocusRef={initialFocus} onOpenChange={open => { if (!open) { if (closeHandler.current) closeHandler.current(); else onClose(); } }} title={COPY.title}
    surfaceWidthClass="w-[min(1240px,calc(100vw-24px))]" surfaceClassName="flex h-[min(900px,92dvh)] flex-col overflow-hidden [&>div:last-child]:flex [&>div:last-child]:flex-1 [&>div:last-child]:flex-col [&>div:last-child]:overflow-hidden">
    <div ref={initialFocus} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
    {Surface ? <Surface onClose={onClose} registerClose={handler => { closeHandler.current = handler; }} /> : <div className="space-y-3 p-2">
      <p role="status" className="text-sm text-secondary">{failed ? COPY.failed : COPY.loading}</p>
      {failed ? <button type="button" className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={() => window.location.reload()}>{COPY.retry}</button> : null}
      <button type="button" className="focus-ring ml-2 min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={onClose}>{COPY.close}</button>
    </div>}
    </div>
  </Dialog>;
}
