import { WaitRows } from '@/ui/primitives/Waiting';
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { Proportions } from 'lucide-react';
import { openAnotherSize } from '@/lib/shell/anotherSizeState';
import { useEditorStore } from '@/state/editorStore';
import { Dialog } from '@/ui/primitives/Dialog';
import { IMAGE_SIZE_PACK_ENTRY as COPY } from './imageSizePackCopy';

export interface ImageSizePackSurfaceProps { onClose(): void; registerClose(handler: (() => void) | null): void }

/** The shell owns focus while loading; a cancelled import can never mount a later modal. */
export function ImageSizePackOwner({ onClose }: { onClose(): void }) {
  const closeHandler = useRef<(() => void) | null>(null);
  const initialFocus = useRef<HTMLDivElement>(null);
  const [Surface, setSurface] = useState<ComponentType<ImageSizePackSurfaceProps> | null>(null);
  const [failed, setFailed] = useState(false);
  const photoOpen = useEditorStore(state => state.document !== null && !state.hubOpen);
  useEffect(() => {
    let active = true; setFailed(false);
    void import('@/ui/projects/image-size-pack-lazy/ImageSizePack').then(module => {
      if (active) setSurface(() => module.ImageSizePack);
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);
  return <Dialog open initialFocusRef={initialFocus} onOpenChange={open => { if (!open) { if (closeHandler.current) closeHandler.current(); else onClose(); } }} title={COPY.title} subtitle={COPY.subtitle} icon={Proportions} tone="tool"
    // Setup alone fits a narrow column; once files are chosen the surface takes its full results size, before the
    // Prepare click, so results arriving never move the control under the pointer.
    surfaceWidthClass="w-[min(480px,calc(100vw-24px))] [&:has([data-image-size-pack-expanded])]:w-[min(1240px,calc(100vw-24px))]" surfaceClassName="[&:has([data-image-size-pack-expanded])]:h-[min(900px,92dvh)] [&>div:last-child]:flex [&>div:last-child]:flex-1 [&>div:last-child]:flex-col [&>div:last-child]:overflow-hidden">
    <div ref={initialFocus} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
    {photoOpen ? <p className="flex items-center gap-2 pb-3 text-[12px] leading-4 text-secondary">{COPY.openPhoto}
      <button type="button" className="focus-ring rounded font-medium text-accent hover:underline" onClick={() => { onClose(); openAnotherSize(); }}>{COPY.another}</button>
    </p> : null}
    {Surface ? <Surface onClose={onClose} registerClose={handler => { closeHandler.current = handler; }} /> : !failed ? <WaitRows className="p-2" name={COPY.title} rows={4} status={COPY.loading} /> : <div className="space-y-3 p-2">
      <p role="status" className="text-[13px] leading-5 text-secondary">{COPY.failed}</p>
      <button type="button" className="btn btn-quiet focus-ring mo-press min-h-11 rounded border border-transparent bg-button-fill px-3 font-medium text-primary hover:bg-button-fill-hover" onClick={() => window.location.reload()}>{COPY.retry}</button>
    </div>}
    </div>
  </Dialog>;
}
