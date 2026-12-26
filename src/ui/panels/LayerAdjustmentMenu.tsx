import { useState } from 'react';
import { ChevronDown, ImagePlus, Scissors } from 'lucide-react';

import { opDisplayLabel } from '@/engine/ops/registry';
import { BACKGROUND_REPLACEMENT_COPY } from '@/lib/selection/backgroundReplacementCopy';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { NewAdjustment, NewLayer } from '@/ui/icons/glyphs/layer';
import { Dropdown, IconButton } from '@/ui/primitives';
import { BUSY_REFUSED_CLASS, busyRefusal } from '@/ui/primitives/busyRefusal';

/** The everyday ones; Layer ▸ New Adjustment Layer lists them all. */
const LAYER_ADJUSTMENT_TYPES: readonly AdjustmentOpType[] = [
  'brightness-contrast', 'exposure', 'levels', 'curves', 'vibrance', 'hue-saturation', 'color-balance', 'black-white', 'photo-filter', 'gradient-map',
];
const LAYER_ADJUSTMENT_COPY = {
  label: 'New adjustment layer',
  invite: 'Work above your photo, never on it.',
  addPhoto: 'Add photo…',
  cutOut: 'Cut out subject',
  cuttingOut: 'Cutting out…',
} as const;
const INVITE_BUTTON_CLASS = 'btn focus-ring mo-press inline-flex min-h-7 items-center gap-1.5 rounded px-2.5 text-[12px] font-medium transition-colors duration-150 ease-pro [@media(pointer:coarse)]:min-h-11 ';
/** One box, on the usual next step; the other choice is ink alone. */
const INVITE_MAIN_CLASS = INVITE_BUTTON_CLASS + 'btn-quiet bg-button-fill text-primary hover:bg-button-fill-hover';
const INVITE_QUIET_CLASS = INVITE_BUTTON_CLASS + 'btn-ghost text-secondary hover:bg-button-fill hover:text-primary';

const adjustmentItems = (onAdd: (type: AdjustmentOpType) => void) => LAYER_ADJUSTMENT_TYPES.map((type) => ({
  label: opDisplayLabel(type),
  // The Adjust panel opens on the new adjustment and takes the keyboard.
  managesFocusOnClose: true,
  onSelect: () => { onAdd(type); },
}));

export function NewAdjustmentLayerButton({ disabled, onAdd }: { disabled: boolean; onAdd: (type: AdjustmentOpType) => void }) {
  return (
    <Dropdown
      align="start"
      items={adjustmentItems(onAdd)}
      side="top"
      trigger={(
        <IconButton disabled={disabled} label={LAYER_ADJUSTMENT_COPY.label} size="sm">
          <NewAdjustment aria-hidden="true" className="h-4 w-4" />
        </IconButton>
      )}
      triggerDisabled={disabled}
      triggerDisabledLabel={LAYER_ADJUSTMENT_COPY.label}
      triggerTooltip={LAYER_ADJUSTMENT_COPY.label}
    />
  );
}

/** Under a photo's only layer. The slot attribute lets the list leave room for it above the footer. */
export function FirstLayerInvite({ onAddAdjustment, onAddLayer, onPlacePhoto }: {
  onAddAdjustment: (type: AdjustmentOpType) => void;
  onAddLayer: () => void;
  onPlacePhoto?: () => void;
}) {
  return (
    <div className="mo-reveal shrink-0 px-2 pb-2 pt-1.5" data-layer-mask-slot="">
      <p className="text-[12px] leading-4 text-secondary">{LAYER_ADJUSTMENT_COPY.invite}</p>
      <div className="mt-2 flex flex-wrap gap-1">
        <button className={INVITE_MAIN_CLASS} onClick={onAddLayer} type="button">
          <NewLayer aria-hidden="true" className="h-4 w-4" />
          New layer
        </button>
        {onPlacePhoto ? (
          <button className={INVITE_QUIET_CLASS} onClick={onPlacePhoto} type="button">
            <ImagePlus aria-hidden="true" className="h-4 w-4" />
            {LAYER_ADJUSTMENT_COPY.addPhoto}
          </button>
        ) : null}
        <Dropdown
          align="start"
          items={adjustmentItems(onAddAdjustment)}
          trigger={(
            <button className={INVITE_QUIET_CLASS} type="button">
              <NewAdjustment aria-hidden="true" className="h-4 w-4" />
              Adjustment
              <ChevronDown aria-hidden="true" className="h-3 w-3 text-secondary" />
            </button>
          )}
        />
      </div>
    </div>
  );
}

/** Offered under a placed raster layer with no mask yet: masks its subject in one History step. */
export function CutOutLayerButton({ actions, documentId, layerId, onDone }: {
  actions: CanvasActions | null;
  documentId: string;
  layerId: string;
  onDone: (layerId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const unavailable = busy || !actions?.openLocalSegmentationSelection;
  return (
    <button
      aria-busy={busy || undefined}
      className={INVITE_MAIN_CLASS + 'self-start ' + BUSY_REFUSED_CLASS}
      {...busyRefusal(unavailable, () => {
        if (!actions?.openLocalSegmentationSelection) return;
        setBusy(true);
        void Promise.resolve(actions.openLocalSegmentationSelection('subject', 'replace', false, (source, selection) => {
          const state = useEditorStore.getState();
          const layer = findLayerById(source.layers, layerId);
          if (state.document !== source || source.id !== documentId || source.activeLayerId !== layerId || !layer || !selection.bounds || !state.resourceBridge) return false;
          if (!state.replaceLayerBackground(source, state.resourceBridge, selection, null, { layer, document: source, copiesBelow: [] }, BACKGROUND_REPLACEMENT_COPY.maskHistory)) return false;
          onDone(layer.id);
          return true;
        })).catch(() => undefined).finally(() => setBusy(false));
      })}
      type="button"
    >
      <Scissors aria-hidden="true" className="h-3.5 w-3.5" />
      {busy ? LAYER_ADJUSTMENT_COPY.cuttingOut : LAYER_ADJUSTMENT_COPY.cutOut}
    </button>
  );
}
