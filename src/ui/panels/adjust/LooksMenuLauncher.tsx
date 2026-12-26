import { lazy, Suspense, useEffect, useRef, useState } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { MoreHorizontal } from 'lucide-react';

import type { OpPreset } from '@/engine/ops/presets';
import type { LookPresetPreviewRequest } from '@/lib/shell/lookPresetPreview';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DIM_CLASS, MENU_SURFACE_CLASS } from '@/ui/primitives/menuStyles';

import { SAVE_LOOK_COPY } from './saveLookCopy';

const LazyMakeLookFromPhotosDialog = lazy(async () => ({
  default: (await import('./look-from-photos-lazy/MakeLookFromPhotosDialog')).MakeLookFromPhotosDialog,
}));

export const MAKE_LOOK_FROM_PHOTOS_MENU_LABEL = 'Make a Look from Photos…';

interface LooksMenuLauncherProps {
  readonly active: boolean;
  readonly canAddToLayer: boolean;
  readonly canSaveCurrent: boolean;
  readonly documentId: string | null;
  readonly layerId: string | null;
  readonly onOpenSaveLook: () => void;
  readonly onSavedLook: (preset: OpPreset) => void;
  readonly previewLookPreset: ((request: LookPresetPreviewRequest) => boolean) | undefined;
  readonly stopLookPresetPreview: (presetId?: string) => boolean;
}

/** The Looks section's own menu: build a reusable Look from sample photos, or save the active layer's effects. */
export function LooksMenuLauncher({
  active,
  canAddToLayer,
  canSaveCurrent,
  documentId,
  layerId,
  onOpenSaveLook,
  onSavedLook,
  previewLookPreset,
  stopLookPresetPreview,
}: LooksMenuLauncherProps) {
  const [open, setOpen] = useState(false);
  const openedDocumentIdRef = useRef<string | null>(null);

  // Close cleanly if the panel leaves focus or the active photo changes.
  useEffect(() => {
    if (!open) {
      openedDocumentIdRef.current = null;
      return;
    }
    if (!active || documentId !== openedDocumentIdRef.current) {
      setOpen(false);
    }
  }, [active, documentId, open]);

  const openMaker = () => {
    stopLookPresetPreview();
    openedDocumentIdRef.current = documentId;
    setOpen(true);
  };

  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            aria-label="More for Looks"
            className="btn btn-ghost focus-ring mo-press -mr-1.5 inline-grid h-7 w-7 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
            data-looks-menu="true"
            title="More"
            type="button"
          >
            <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            {...MENU_PLACEMENT}
            className={'min-w-[212px] ' + MENU_SURFACE_CLASS}
            data-gimpshop-focus-layer="true"
            sideOffset={4}
          >
            <DropdownMenu.Item className={MENU_ROW_CLASS} onSelect={openMaker}>
              <span className={MENU_ROW_DIM_CLASS}>{MAKE_LOOK_FROM_PHOTOS_MENU_LABEL}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item className={MENU_ROW_CLASS} disabled={!canSaveCurrent} onSelect={onOpenSaveLook}>
              <span className={MENU_ROW_DIM_CLASS}>{SAVE_LOOK_COPY.launch}</span>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {open ? (
        <Suspense fallback={null}>
          <LazyMakeLookFromPhotosDialog
            canAddToLayer={canAddToLayer}
            layerId={layerId}
            onClose={() => setOpen(false)}
            onSavedLook={(preset) => {
              setOpen(false);
              onSavedLook(preset);
            }}
            open={open}
            previewLookPreset={previewLookPreset}
          />
        </Suspense>
      ) : null}
    </>
  );
}
