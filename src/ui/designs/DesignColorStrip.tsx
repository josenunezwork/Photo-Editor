import { useEffect, useMemo, useState } from 'react';
import { CURATED_DESIGN_COLOR_SETS, derivePhotoColorSet, matchingDesignColorSetId, recolorDesignLayers, type DesignColorSet, type DesignPalette } from '@/lib/design/designColorSets';
import { isPhotoFrame, photoInFrame } from '@/lib/layer/photoFrame';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { documentPhotoThumbnail } from '@/ui/canvas/hooks/documentColors';
import { recolorTogether } from '@/ui/panels/color/recolorTogether';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { readPhotoColorSet } from './designSamplePhotos';

/** Three-tone split swatch representing a design color set (paper ground, ink, accent). */
export function DesignColorDisc({ palette, size = 18 }: { readonly palette: DesignPalette; readonly size?: number }) {
  return (
    <span aria-hidden="true" className="relative block shrink-0 overflow-hidden rounded-full ring-1 ring-inset ring-border" style={{ width: size, height: size, background: palette.ground }}>
      <span className="absolute inset-y-0 right-0 w-1/2" style={{ background: palette.ink }} />
      <span className="absolute bottom-0 right-0 h-1/2 w-1/2" style={{ background: palette.accent }} />
    </span>
  );
}

function DesignColorPicker({ variant }: { readonly variant: 'strip' | 'panel' }) {
  const actions = useCanvasActions(), document = useEditorStore((s) => s.document), thumbnails = useEditorStore((s) => s.layerThumbnails);
  const [photoSet, setPhotoSet] = useState<DesignColorSet | null>(null);
  const primaryPhoto = useMemo(() => {
    if (!document) return null;
    for (const l of document.layers) if (isPhotoFrame(l)) { const inside = photoInFrame(document.layers, l); if (inside?.visible) return inside; }
    return document.layers.find((l) => l.visible && l.type === 'raster' && !l.text && !l.vector) ?? null;
  }, [document]);
  const primaryThumb = primaryPhoto ? thumbnails[primaryPhoto.id]?.layer ?? null : null;
  const fallbackThumb = documentPhotoThumbnail(document, thumbnails);
  const readPicture = actions?.photoLayouts?.readPicture;

  useEffect(() => {
    let live = true;
    if (!primaryPhoto) { setPhotoSet(null); return undefined; }
    void (async () => {
      const url = primaryThumb ?? (readPicture ? await readPicture(primaryPhoto, 128) : fallbackThumb);
      if (live) setPhotoSet(url ? await readPhotoColorSet(url) : derivePhotoColorSet([]));
    })().catch(() => { if (live) setPhotoSet(derivePhotoColorSet([])); });
    return () => { live = false; };
  }, [fallbackThumb, primaryPhoto, primaryThumb, readPicture]);

  const sets = useMemo<readonly DesignColorSet[]>(() => (primaryPhoto ? [...CURATED_DESIGN_COLOR_SETS, photoSet ?? derivePhotoColorSet([])] : CURATED_DESIGN_COLOR_SETS), [photoSet, primaryPhoto]);
  const activeId = useMemo(() => matchingDesignColorSetId(document, sets), [document, sets]);
  const applySet = (set: DesignColorSet) => {
    const open = useEditorStore.getState().document;
    if (open && actions?.hasInlineTextDraft?.(open.id) && actions.finishInlineText && !actions.finishInlineText()) return;
    flushPendingRasterCommit();
    const liveDoc = useEditorStore.getState().document, changed = liveDoc ? recolorDesignLayers(liveDoc, set.palette) : null;
    if (liveDoc && changed && changed.size > 0 && !recolorTogether('Change design colors', liveDoc, changed)) actions?.showToast('Could not change the design colors. They are unchanged.', 'error');
  };
  const strip = variant === 'strip';
  const buttons = sets.map((set) => {
    const active = set.id === activeId, label = strip ? `Colors: ${set.name}` : `Design colors: ${set.name}`;
    return (
      <Tooltip content={strip ? label : set.name} key={set.id} side="top">
        <button aria-label={label} aria-pressed={active} className={strip ? 'focus-ring mo-press grid h-7 w-7 place-items-center rounded transition-colors duration-[var(--mo-hover)] ease-pro ' + (active ? 'bg-control-fill-hover ring-1 ring-inset ring-accent' : 'hover:bg-control-fill') : 'flex h-8 items-center justify-center rounded-floating ' + choiceCard(active)} data-design-panel-set={strip ? undefined : set.id} data-design-strip-set={strip ? set.id : undefined} onClick={() => applySet(set)} type="button">
          <DesignColorDisc palette={set.palette} size={strip ? 16 : 18} />
        </button>
      </Tooltip>
    );
  });
  return strip
    ? <div aria-label="Design colors" className="mr-0.5 flex items-center gap-1 border-r border-hairline pl-0.5 pr-1.5" data-design-color-strip="" role="group">{buttons}</div>
    : <section aria-label="Design colors" className="space-y-1.5 pt-1" data-design-color-section=""><div className="flex items-baseline justify-between gap-2"><span className={DIALOG_SECTION_LABEL_CLASS}>Design colors</span><span className="truncate text-[11px] text-secondary">{sets.find((s) => s.id === activeId)?.name ?? 'Custom'}</span></div><div aria-label="Design color sets" className={`grid ${sets.length === 6 ? 'grid-cols-6' : 'grid-cols-5'} gap-1.5`} role="group">{buttons}</div></section>;
}

/** Live whole-palette switcher on the canvas bar and in the Color panel; swaps unlocked design layers in one Undo step. */
export const DesignColorStrip = () => <DesignColorPicker variant="strip" />;
export const DesignColorSection = () => <DesignColorPicker variant="panel" />;
