import { useEffect, useMemo, useState } from 'react';

import {
  CURATED_DESIGN_COLOR_SETS,
  derivePhotoColorSet,
  matchingDesignColorSetId,
  recolorDesignLayers,
  type DesignColorSet,
  type DesignColorSetId,
} from '@/lib/design/designColorSets';
import { isPhotoFrame, photoInFrame } from '@/lib/layer/photoFrame';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { recolorTogether } from '@/ui/panels/color/recolorTogether';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { DesignColorDisc } from './DesignPickerDialog';
import { readPhotoColorSetFromUrl } from './designSamplePhotos';

const HISTORY_LABEL = 'Change design colors';

/** Shared live design color-set state for both the canvas strip and the Color panel. */
function useDesignColorSets(): {
  readonly activeId: DesignColorSetId | null;
  readonly activeName: string;
  readonly applySet: (set: DesignColorSet) => void;
  readonly sets: readonly DesignColorSet[];
} {
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const thumbnails = useEditorStore((state) => state.layerThumbnails);
  const [photoSet, setPhotoSet] = useState<DesignColorSet | null>(null);

  const primaryPhoto = useMemo(() => {
    if (!document) return null;
    for (const layer of document.layers) {
      if (!isPhotoFrame(layer)) continue;
      const inside = photoInFrame(document.layers, layer);
      if (inside) return inside;
    }
    return document.layers.find((layer) => layer.visible && layer.type === 'raster' && !layer.text && !layer.vector) ?? null;
  }, [document]);

  const photoThumb = primaryPhoto ? thumbnails[primaryPhoto.id]?.layer ?? null : null;
  const readPicture = actions?.photoLayouts?.readPicture;

  useEffect(() => {
    let live = true;
    if (!primaryPhoto) {
      setPhotoSet(null);
      return undefined;
    }
    const read = async () => {
      const url = photoThumb ?? (readPicture ? await readPicture(primaryPhoto, 128) : null);
      if (!live) return;
      if (!url) {
        setPhotoSet(derivePhotoColorSet([]));
        return;
      }
      const derived = await readPhotoColorSetFromUrl(url);
      if (live) setPhotoSet(derived);
    };
    void read().catch(() => {
      if (live) setPhotoSet(derivePhotoColorSet([]));
    });
    return () => { live = false; };
  }, [photoThumb, primaryPhoto, readPicture]);

  const sets = useMemo<readonly DesignColorSet[]>(
    () => (primaryPhoto ? [...CURATED_DESIGN_COLOR_SETS, photoSet ?? derivePhotoColorSet([])] : CURATED_DESIGN_COLOR_SETS),
    [photoSet, primaryPhoto],
  );
  const activeId = useMemo(() => matchingDesignColorSetId(document, sets), [document, sets]);
  const activeName = sets.find((set) => set.id === activeId)?.name ?? 'Custom';

  const applySet = (set: DesignColorSet) => {
    const open = useEditorStore.getState().document;
    if (open && actions?.hasInlineTextDraft?.(open.id) && actions.finishInlineText && !actions.finishInlineText()) {
      return;
    }
    flushPendingRasterCommit();
    const liveDoc = useEditorStore.getState().document;
    if (!liveDoc) return;
    const changed = recolorDesignLayers(liveDoc, set.palette);
    if (changed.size === 0) return;
    if (!recolorTogether(HISTORY_LABEL, liveDoc, changed)) {
      actions?.showToast('Could not change the design colors. They are unchanged.', 'error');
    }
  };

  return { activeId, activeName, applySet, sets };
}

/**
 * Live whole-palette switcher on the canvas bar for an open design.
 * Swaps all unlocked semantic design layers in one Undo step; `From Photo` appears when the design holds a photo.
 */
export function DesignColorStrip() {
  const { activeId, applySet, sets } = useDesignColorSets();

  return (
    <div aria-label="Design colors" className="mr-0.5 flex items-center gap-1 border-r border-hairline pl-0.5 pr-1.5" data-design-color-strip="" role="group">
      {sets.map((set) => {
        const active = set.id === activeId;
        return (
          <Tooltip content={`Colors: ${set.name}`} key={set.id} side="top">
            <button
              aria-label={`Colors: ${set.name}`}
              aria-pressed={active}
              className={'focus-ring mo-press grid h-7 w-7 place-items-center rounded transition-colors duration-[var(--mo-hover)] ease-pro '
                + (active ? 'bg-control-fill-hover ring-1 ring-inset ring-accent' : 'hover:bg-control-fill')}
              data-design-strip-set={set.id}
              onClick={() => applySet(set)}
              type="button"
            >
              <DesignColorDisc palette={set.palette} size={16} />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

/**
 * Color-panel section for an open design so whole-set swapping stays reachable in Pro mode,
 * with a selection active, with a brush tool, or when the bottom Next Steps strip is collapsed.
 */
export function DesignColorSection() {
  const { activeId, activeName, applySet, sets } = useDesignColorSets();
  const gridCols = sets.length === 6 ? 'grid-cols-6' : 'grid-cols-5';

  return (
    <section aria-label="Design colors" className="space-y-1.5 pt-1" data-design-color-section="">
      <div className="flex items-baseline justify-between gap-2">
        <span className={DIALOG_SECTION_LABEL_CLASS}>Design colors</span>
        <span className="truncate text-[11px] text-secondary">{activeName}</span>
      </div>
      <div aria-label="Design color sets" className={`grid ${gridCols} gap-1.5`} role="group">
        {sets.map((set) => {
          const active = set.id === activeId;
          return (
            <Tooltip content={set.name} key={set.id} side="top">
              <button
                aria-label={`Design colors: ${set.name}`}
                aria-pressed={active}
                className={'flex h-8 items-center justify-center rounded-floating ' + choiceCard(active)}
                data-design-panel-set={set.id}
                onClick={() => applySet(set)}
                type="button"
              >
                <DesignColorDisc palette={set.palette} size={18} />
              </button>
            </Tooltip>
          );
        })}
      </div>
    </section>
  );
}
