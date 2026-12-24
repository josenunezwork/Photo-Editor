import { ChevronDown, Plus } from 'lucide-react';

import { opDisplayLabel } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { Contrast } from '@/ui/icons/moreIcons';
import { Dropdown, IconButton } from '@/ui/primitives';

/** The everyday ones; Layer ▸ New Adjustment Layer lists them all. */
const LAYER_ADJUSTMENT_TYPES: readonly AdjustmentOpType[] = [
  'brightness-contrast', 'exposure', 'levels', 'curves', 'vibrance', 'hue-saturation', 'color-balance', 'black-white', 'photo-filter', 'gradient-map',
];
const LAYER_ADJUSTMENT_COPY = {
  label: 'New adjustment layer',
  invite: 'Work above your photo and leave it untouched.',
} as const;
const INVITE_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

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
          <Contrast aria-hidden="true" className="h-4 w-4" />
        </IconButton>
      )}
      triggerDisabled={disabled}
      triggerDisabledLabel={LAYER_ADJUSTMENT_COPY.label}
      triggerTooltip={LAYER_ADJUSTMENT_COPY.label}
    />
  );
}

/** Under a photo's only layer. The slot attribute lets the list leave room for it above the footer. */
export function FirstLayerInvite({ onAddAdjustment, onAddLayer }: { onAddAdjustment: (type: AdjustmentOpType) => void; onAddLayer: () => void }) {
  return (
    <div className="mo-reveal mt-1 shrink-0 rounded bg-panel-raised px-3 py-2.5" data-layer-mask-slot="">
      <p className="text-[12px] leading-4 text-secondary">{LAYER_ADJUSTMENT_COPY.invite}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button className={INVITE_BUTTON_CLASS} onClick={onAddLayer} type="button">
          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          New layer
        </button>
        <Dropdown
          align="start"
          items={adjustmentItems(onAddAdjustment)}
          trigger={(
            <button className={INVITE_BUTTON_CLASS} type="button">
              <Contrast aria-hidden="true" className="h-3.5 w-3.5" />
              Adjustment
              <ChevronDown aria-hidden="true" className="h-3 w-3 text-secondary" />
            </button>
          )}
        />
      </div>
    </div>
  );
}
