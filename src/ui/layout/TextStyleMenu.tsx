import { Suspense, useRef, useState } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { ChevronDown } from 'lucide-react';

import type { PhotoForTextStyle } from '@/lib/text/textStyleOnPhoto';
import type { TextStylePreset } from '@/lib/text/textStylePresets';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { POPOVER_COLLISION_PADDING } from '@/ui/primitives/menuStyles';

import { retryableSurface } from './LazySurfaceBoundary';

const TextStylePictures = retryableSurface(async () => ({ default: (await import('@/ui/panels/adjust/TextStylePictures')).TextStylePictures }), 'Text Styles', 'inline');

const COPY = { none: 'Style', name: 'Text style', list: 'Text styles' } as const;

/** The ready-made and saved type styles, as pictures of the person's words on their photo. */
export function TextStyleMenu({ active, custom, document, layer, onClose, onPick, words }: {
  active: TextStylePreset | undefined;
  custom: readonly TextStylePreset[];
  document: Document;
  layer: Layer | null;
  /** Called when the popover closes by Escape or pick, to return focus to an inline canvas edit. */
  onClose?: () => void;
  onPick: (preset: TextStylePreset, photo: PhotoForTextStyle) => void;
  words: string;
}) {
  const [open, setOpen] = useState(false);
  const skipRestoreRef = useRef(false);
  return (
    <Popover.Root onOpenChange={(nextOpen) => { if (nextOpen) skipRestoreRef.current = false; setOpen(nextOpen); }} open={open}>
      <Popover.Trigger asChild>
        <button
          aria-label={COPY.name + ': ' + (active?.label ?? 'None')}
          className="btn btn-quiet focus-ring mo-press flex h-7 min-w-0 max-w-[132px] items-center justify-between gap-2 rounded border border-transparent bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
          data-options-list="text-styles"
          onPointerEnter={() => { void TextStylePictures.preload(); }}
          type="button"
        >
          <span className="min-w-0 truncate">{active?.label ?? COPY.none}</span>
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          aria-label={COPY.list}
          className="z-dialog max-h-[var(--radix-popover-content-available-height)] w-[420px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-dialog bg-elevated p-2.5 text-[12px] text-primary [box-shadow:var(--shadow-dialog)]"
          collisionPadding={POPOVER_COLLISION_PADDING}
          data-gimpshop-focus-layer="true"
          onCloseAutoFocus={(event) => {
            const skip = skipRestoreRef.current;
            skipRestoreRef.current = false;
            if (!onClose || skip) return;
            event.preventDefault();
            onClose();
          }}
          onInteractOutside={() => { skipRestoreRef.current = true; }}
          onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true }); }}
          sideOffset={6}
          tabIndex={-1}
        >
          <Suspense fallback={<div className="h-[400px]" />}>
            <TextStylePictures activeId={active?.id ?? ''} columns={3} custom={custom} document={document} layer={layer}
              onLeave={() => { skipRestoreRef.current = true; setOpen(false); }}
              onPick={(preset, photo) => { setOpen(false); onPick(preset, photo); }} words={words} />
          </Suspense>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
