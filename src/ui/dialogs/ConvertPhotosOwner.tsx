import { useEffect, useRef, useState, type ComponentType } from 'react';
import { ArrowRightLeft } from 'lucide-react';

import { Dialog } from '@/ui/primitives/Dialog';
import { WaitRows } from '@/ui/primitives/Waiting';
import { BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';

import { CONVERT_PHOTOS_ENTRY as COPY } from './convertPhotosEntryCopy';

export interface ConvertPhotosSurfaceProps {
  readonly initialFiles?: readonly File[];
  readonly onClose: () => void;
  readonly registerClose: (handler: (() => void) | null) => void;
}

/** Lazy dialog shell: start-up code never imports the converter UI, EXIF parser, or worker pool. */
export function ConvertPhotosOwner({
  initialFiles,
  onClose,
}: {
  readonly initialFiles?: readonly File[];
  readonly onClose: () => void;
}) {
  const closeHandler = useRef<(() => void) | null>(null);
  const initialFocus = useRef<HTMLDivElement>(null);
  const [Surface, setSurface] = useState<ComponentType<ConvertPhotosSurfaceProps> | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    void import('@/ui/dialogs/convertPhotos/ConvertPhotosDialog').then(
      (module) => { if (active) setSurface(() => module.ConvertPhotosDialog); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, []);

  return (
    <Dialog
      open
      initialFocusRef={initialFocus}
      onOpenChange={(open) => {
        if (!open) {
          if (closeHandler.current) closeHandler.current();
          else onClose();
        }
      }}
      title="Convert Photos"
      subtitle={COPY.subtitle}
      icon={ArrowRightLeft}
      tone="tool"
      surfaceWidthClass="w-[min(480px,calc(100vw-24px))] [&:has([data-convert-photos-expanded])]:w-[min(1240px,calc(100vw-24px))]"
      surfaceClassName="[&:has([data-convert-photos-expanded])]:h-[min(860px,92dvh)] [&>div:last-child]:flex [&>div:last-child]:flex-1 [&>div:last-child]:flex-col [&>div:last-child]:overflow-hidden"
    >
      <div ref={initialFocus} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
        {Surface ? (
          <Surface
            initialFiles={initialFiles}
            onClose={onClose}
            registerClose={(handler) => { closeHandler.current = handler; }}
          />
        ) : !failed ? (
          <WaitRows className="p-2" name="Convert Photos" rows={4} status={COPY.loading} />
        ) : (
          <div className="space-y-3 p-2">
            <p role="status" className="text-[13px] leading-5 text-secondary">{COPY.failed}</p>
            <button
              type="button"
              className={BUTTON_SECONDARY_LARGE}
              onClick={() => window.location.reload()}
            >
              {COPY.retry}
            </button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
